import { beforeEach, describe, expect, it } from "vitest";
import { SOLO_CODE, clearSolo, readSolo, soloIO, soloStats, writeSolo } from "./localGame";
import { computeReveal, commitAndNext, lockPlacement, startGame } from "./actions";
import { makePlayer } from "./logic";
import { card, deckOf } from "./fixtures.test-util";
import type { Card, GameState } from "./types";
import { WINNING_CARD_COUNT } from "@/lib/config";

// Minimal in-memory localStorage for the node test environment.
beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;
});

function soloLobby(deck: Card[]): GameState {
  return {
    code: SOLO_CODE,
    status: "lobby",
    hostId: "me",
    players: [makePlayer("me", "You", true, 0, 2)],
    deckTokens: deck.map((c) => c.token),
    drawIndex: 0,
    turnOrder: [],
    turnPointer: 0,
    round: null,
    winnerId: null,
    createdAt: 0,
  };
}

// Place on the right gap (or the wrong one) for the current mystery card.
function playTurn(g: GameState, deck: Map<string, Card>, right: boolean): GameState {
  const year = deck.get(g.round!.token)!.year;
  const tl = g.players[0].timeline;
  let gap = tl.findIndex((c) => c.year > year);
  if (gap === -1) gap = tl.length;
  if (!right) gap = gap === 0 ? tl.length : 0;
  // Solo: lock and reveal in one step, as the host page does.
  const revealed = computeReveal(lockPlacement(g, "me", gap, null), deck);
  return commitAndNext(revealed);
}

describe("solo storage", () => {
  it("round-trips a game", async () => {
    const deck = [card("a", 1970), card("b", 1980)];
    const g = startGame(soloLobby(deck), deckOf(deck));
    writeSolo(g);
    expect(readSolo()).toEqual(g);
    expect(await soloIO.load(SOLO_CODE)).toEqual(g);
    expect(await soloIO.load("ABCD")).toBeNull();
  });

  it("reports nothing saved, and refuses bad or old-format saves", () => {
    expect(readSolo()).toBeNull();
    localStorage.setItem("hitster.solo.v1", "{not json");
    expect(readSolo()).toBe("invalid");
    localStorage.setItem("hitster.solo.v1", JSON.stringify({ v: 0, state: {} }));
    expect(readSolo()).toBe("invalid");
    localStorage.setItem("hitster.solo.v1", JSON.stringify({ v: 1, state: { code: "SOLO" } }));
    expect(readSolo()).toBe("invalid");
    clearSolo();
    expect(readSolo()).toBeNull();
  });
});

describe("a solo game", () => {
  it("plays to the winning count and reports turns and misses", () => {
    // Starter 1900, then strictly increasing years so "right" is easy to hit,
    // with enough cards to make a few mistakes on the way.
    const cards = Array.from({ length: 30 }, (_, i) => card(`c${i}`, 1900 + i));
    const deck = deckOf(cards);
    let g = startGame(soloLobby(cards), deck);
    expect(g.round?.activePlayerId).toBe("me");

    const pattern = [true, false, true, true, false]; // repeat until won
    let i = 0;
    while (g.status === "playing") {
      g = playTurn(g, deck, pattern[i % pattern.length]);
      i++;
    }
    expect(g.status).toBe("finished");
    expect(g.winnerId).toBe("me");
    expect(g.players[0].timeline).toHaveLength(WINNING_CARD_COUNT);
    const stats = soloStats(g);
    expect(stats.turns).toBe(i);
    expect(stats.hits).toBe(WINNING_CARD_COUNT - 1);
    expect(stats.misses).toBe(i - (WINNING_CARD_COUNT - 1));
  });

  it("ends when the deck runs out", () => {
    const cards = [card("s", 1950), card("m1", 1960), card("m2", 1970)];
    const deck = deckOf(cards);
    let g = startGame(soloLobby(cards), deck);
    g = playTurn(g, deck, true);
    g = playTurn(g, deck, false);
    expect(g.status).toBe("finished");
    expect(soloStats(g)).toEqual({ turns: 2, hits: 1, misses: 1 });
  });
});
