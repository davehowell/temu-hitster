import { describe, expect, it } from "vitest";
import { endGame, removePlayer, skipTurn } from "./roster";
import { computeReveal, lockPlacement, startGame, submitChallenge } from "./actions";
import { nextRiver, revealRiver, startRiver, submitRiverAnswer } from "./river";
import { card, deckOf, lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

const cards = [
  card("s1", 1970),
  card("s2", 1980),
  card("s3", 1960),
  card("m1", 1990),
  card("m2", 2000),
  card("m3", 2010),
  card("m4", 1950),
];
const deck = deckOf(cards);

// A classic game with a fixed turn order a → b → c.
function classic(): GameState {
  const g = startGame(lobby(["a", "b", "c"], cards), deck);
  g.turnOrder = ["a", "b", "c"];
  g.turnPointer = 0;
  g.round!.activePlayerId = "a";
  return g;
}

describe("removePlayer — lobby", () => {
  it("drops them, and ignores strangers", () => {
    const g = lobby(["a", "b"], cards);
    expect(removePlayer(g, "a")!.players.map((p) => p.id)).toEqual(["b"]);
    expect(removePlayer(g, "zed")).toBeNull();
  });
});

describe("removePlayer — classic", () => {
  it("someone else's turn: their challenge goes, the turn carries on", () => {
    let g = lockPlacement(classic(), "a", 0, null);
    g = submitChallenge(g, "b", 0);
    const n = removePlayer(g, "b")!;
    expect(n.players.map((p) => p.id)).toEqual(["a", "c"]);
    expect(n.turnOrder).toEqual(["a", "c"]);
    expect(n.round!.challenges).toEqual([]);
    expect(n.round!.activePlayerId).toBe("a");
    expect(n.round!.token).toBe(g.round!.token);
  });

  it("keeps the pointer on the active player when someone earlier leaves", () => {
    const g = classic();
    g.turnPointer = 2;
    g.round!.activePlayerId = "c";
    const n = removePlayer(g, "a")!;
    expect(n.turnOrder[n.turnPointer]).toBe("c");
  });

  it("their own turn, not revealed: challengers are refunded, the next player gets a new card", () => {
    let g = lockPlacement(classic(), "a", 0, null);
    g = submitChallenge(g, "c", 0);
    const tokensBefore = g.players.find((p) => p.id === "c")!.tokens;
    const n = removePlayer(g, "a")!;
    expect(n.players.find((p) => p.id === "c")!.tokens).toBe(tokensBefore + 1);
    expect(n.round!.activePlayerId).toBe("b");
    expect(n.round!.token).not.toBe(g.round!.token); // never the same card
    expect(n.round!.phase).toBe("listening");
  });

  it("their own turn, revealed: a steal still stands", () => {
    let g = lockPlacement(classic(), "a", 0, null); // a puts m1 (1990) first: wrong
    g = submitChallenge(g, "b", 1); // b puts it after their starter: right
    g = computeReveal(g, deck);
    expect(g.round!.reveal!.keptBy).toBe("b");
    const n = removePlayer(g, "a")!;
    expect(n.players.find((p) => p.id === "b")!.timeline.map((c) => c.token)).toContain("m1");
    expect(n.round!.activePlayerId).toBe("b"); // b came after a
  });

  it("a card they'd just stolen (not banked) is discarded", () => {
    let g = lockPlacement(classic(), "a", 0, null);
    g = submitChallenge(g, "b", 1);
    g = computeReveal(g, deck);
    const n = removePlayer(g, "b")!;
    expect(n.round!.reveal!.keptBy).toBeNull();
  });

  it("the last player leaving ends the game with no winner", () => {
    let g = startGame(lobby(["a"], cards), deck);
    g = removePlayer(g, "a")!;
    expect(g.status).toBe("finished");
    expect(g.winnerId).toBeNull();
  });
});

describe("removePlayer — river", () => {
  it("drops their answer and score; the round carries on", () => {
    let g = startRiver(lobby(["a", "b"], cards), deck)!;
    const token = g.river!.round!.token;
    g = submitRiverAnswer(g, "b", token, 0)!;
    const n = removePlayer(g, "b")!;
    expect(n.river!.round!.answers).toEqual({});
    expect(n.river!.scores).toEqual({ a: 0 });
    expect(n.river!.round!.token).toBe(token);
  });
});

describe("skipTurn", () => {
  it("discards the card and deals the next player a new one", () => {
    const g = classic();
    const n = skipTurn(g, g.round!.token)!;
    expect(n.round!.activePlayerId).toBe("b");
    expect(n.round!.token).not.toBe(g.round!.token);
  });

  it("only before they've placed, only for the current round, once", () => {
    const g = classic();
    expect(skipTurn(lockPlacement(g, "a", 0, null), g.round!.token)).toBeNull();
    expect(skipTurn(g, "old")).toBeNull();
    const once = skipTurn(g, g.round!.token)!;
    expect(skipTurn(once, g.round!.token)).toBeNull(); // a double tap
  });
});

describe("endGame", () => {
  it("classic: banks a revealed card, then the leader wins", () => {
    let g = lockPlacement(classic(), "a", 1, null); // m1 1990 after a's 1970: right
    g = computeReveal(g, deck);
    const n = endGame(g)!;
    expect(n.status).toBe("finished");
    expect(n.winnerId).toBe("a"); // 2 cards vs 1
  });

  it("river: banks a revealed round's points before naming the leader", () => {
    let g = startRiver(lobby(["a", "b"], cards), deck)!;
    const t = g.river!.round!.token;
    g = submitRiverAnswer(g, "b", t, 1)!; // m1 1990 after s1 1970: right
    g = revealRiver(g, deck, t)!;
    const n = endGame(g)!;
    expect(n.river!.scores).toEqual({ a: 0, b: 1 });
    expect(n.winnerId).toBe("b");
  });

  it("does nothing outside a running game", () => {
    expect(endGame(lobby(["a"], cards))).toBeNull();
    const done = endGame(classic())!;
    expect(endGame(done)).toBeNull();
    void nextRiver;
  });
});
