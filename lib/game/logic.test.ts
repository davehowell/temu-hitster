import { describe, expect, it } from "vitest";
import {
  addHostPlayer,
  insertSorted,
  isPlacementCorrect,
  nextTurnPointer,
  normalizeText,
  titleArtistMatches,
  turnMode,
} from "./logic";
import { card, deckOf, lobby } from "./fixtures.test-util";
import { commitAndNext, lockPlacement, startGame, submitChallenge, computeReveal } from "./actions";

describe("isPlacementCorrect", () => {
  const tl = [card("a", 1980), card("b", 1990), card("c", 2000)];

  it("accepts a year between its neighbours", () => {
    expect(isPlacementCorrect(tl, 1, 1985)).toBe(true);
    expect(isPlacementCorrect(tl, 2, 1995)).toBe(true);
  });

  it("accepts the open ends", () => {
    expect(isPlacementCorrect(tl, 0, 1950)).toBe(true);
    expect(isPlacementCorrect(tl, 3, 2020)).toBe(true);
  });

  it("allows equal years on either boundary", () => {
    expect(isPlacementCorrect(tl, 1, 1990)).toBe(true);
    expect(isPlacementCorrect(tl, 2, 1990)).toBe(true);
  });

  it("rejects a year outside its neighbours", () => {
    expect(isPlacementCorrect(tl, 0, 1985)).toBe(false);
    expect(isPlacementCorrect(tl, 3, 1999)).toBe(false);
  });

  it("accepts anything on an empty timeline", () => {
    expect(isPlacementCorrect([], 0, 1234)).toBe(true);
  });
});

describe("insertSorted", () => {
  it("keeps the timeline ascending and does not mutate the input", () => {
    const tl = [card("a", 1980), card("c", 2000)];
    const out = insertSorted(tl, card("b", 1990));
    expect(out.map((c) => c.year)).toEqual([1980, 1990, 2000]);
    expect(tl).toHaveLength(2);
  });
});

describe("titleArtistMatches", () => {
  const c = card("x", 1975, {
    title: "Bohemian Rhapsody - Remastered 2011",
    artists: "Queen",
  });

  it("matches loosely on case and punctuation", () => {
    expect(titleArtistMatches(c, "bohemian rhapsody", "queen")).toBe(true);
  });

  it("requires both a title and an artist", () => {
    expect(titleArtistMatches(c, "bohemian rhapsody", "")).toBe(false);
    expect(titleArtistMatches(c, "", "queen")).toBe(false);
  });

  it("rejects a wrong artist", () => {
    expect(titleArtistMatches(c, "bohemian rhapsody", "abba")).toBe(false);
  });

  it("drops bracketed qualifiers when normalising", () => {
    expect(normalizeText("Song (Remastered 2009) [Live]")).toBe("song");
  });
});

describe("nextTurnPointer", () => {
  it("skips disconnected players", () => {
    const g = lobby(["a", "b", "c"], []);
    g.turnOrder = ["a", "b", "c"];
    g.turnPointer = 0;
    g.players[1].connected = false;
    expect(nextTurnPointer(g)).toBe(2);
  });
});

describe("turnMode", () => {
  const deck = [card("s1", 1970), card("s2", 1990), card("m", 1980), card("x", 2000)];

  function started() {
    return startGame(lobby(["a", "b"], deck), deckOf(deck));
  }

  it("lets the active player place, and nobody else act yet", () => {
    const g = started();
    const active = g.round!.activePlayerId;
    const other = g.turnOrder.find((id) => id !== active)!;
    expect(turnMode(g, active)).toBe("place");
    expect(turnMode(g, other)).toBeNull();
  });

  it("opens a challenge for others once the active player locks", () => {
    const g0 = started();
    const active = g0.round!.activePlayerId;
    const other = g0.turnOrder.find((id) => id !== active)!;
    const g = lockPlacement(g0, active, 0, null);
    expect(turnMode(g, active)).toBeNull();
    expect(turnMode(g, other)).toBe("challenge");
  });

  it("closes the challenge after challenging, with no tokens, or after reveal", () => {
    const g0 = started();
    const active = g0.round!.activePlayerId;
    const other = g0.turnOrder.find((id) => id !== active)!;
    const locked = lockPlacement(g0, active, 0, null);

    expect(turnMode(submitChallenge(locked, other, 0), other)).toBeNull();

    const broke = structuredClone(locked);
    broke.players.find((p) => p.id === other)!.tokens = 0;
    expect(turnMode(broke, other)).toBeNull();

    expect(turnMode(computeReveal(locked, deckOf(deck)), other)).toBeNull();
  });

  it("returns null for someone not in the game", () => {
    expect(turnMode(started(), "stranger")).toBeNull();
  });
});

describe("addHostPlayer", () => {
  it("seats the host once, as a normal player flagged isHost", () => {
    const g = lobby(["a"], []);
    const seated = addHostPlayer(g, "  Dave ");
    expect(seated.players.map((p) => [p.id, p.name, p.isHost])).toEqual([
      ["a", "A", false],
      ["host", "Dave", true],
    ]);
    expect(g.players).toHaveLength(1); // input untouched
    expect(addHostPlayer(seated, "Again")).toBe(seated); // idempotent
  });

  it("falls back to a default name", () => {
    expect(addHostPlayer(lobby([], []), " ").players[0].name).toBe("Host");
  });

  it("adds no fields an older client wouldn't know", () => {
    const seated = addHostPlayer(lobby(["a"], []), "Dave");
    expect(Object.keys(seated.players[1]).sort()).toEqual(Object.keys(seated.players[0]).sort());
    expect(Object.keys(seated).sort()).toEqual(Object.keys(lobby(["a"], [])).sort());
  });

  it("puts the host in the turn order with a starter card", () => {
    const deck = [card("s1", 1970), card("s2", 1990), card("m", 1980)];
    const g = startGame(addHostPlayer(lobby(["a"], deck), "Dave"), deckOf(deck));
    expect([...g.turnOrder].sort()).toEqual(["a", "host"]);
    expect(g.players.find((p) => p.id === "host")!.timeline).toHaveLength(1);
  });

  it("lets a lone host play a full round with nobody to challenge", () => {
    const deck = [card("s1", 1970), card("m", 1980), card("x", 2000)];
    const g = startGame(addHostPlayer(lobby([], deck), "Dave"), deckOf(deck));
    expect(turnMode(g, "host")).toBe("place");
    const r = computeReveal(lockPlacement(g, "host", 1, null), deckOf(deck));
    expect(r.round?.reveal?.keptBy).toBe("host");
    const next = commitAndNext(r);
    expect(next.round?.activePlayerId).toBe("host");
    expect(next.round?.token).toBe("x");
  });
});
