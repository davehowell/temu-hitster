import { describe, expect, it } from "vitest";
import {
  adjustRiverYear,
  answeredCount,
  isRiver,
  nextRiver,
  readyToReveal,
  revealRiver,
  riverLeaders,
  riverResults,
  startRiver,
  submitRiverAnswer,
  waitingOn,
} from "./river";
import { addHostPlayer } from "./logic";
import { WINNING_CARD_COUNT } from "@/lib/config";
import { card, deckOf, lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

// Starter 1980, then mystery songs in draw order.
const cards = [card("s", 1980), card("m1", 1990), card("m2", 1970), card("m3", 2000)];
const deck = deckOf(cards);

function started(ids = ["a", "b"]): GameState {
  return startRiver(lobby(ids, cards), deck)!;
}


describe("startRiver", () => {
  it("deals one shared starter card and the first mystery song", () => {
    const g = started();
    expect(isRiver(g)).toBe(true);
    expect(g.status).toBe("playing");
    expect(g.round).toBeNull();
    expect(g.river!.timeline.map((c) => c.token)).toEqual(["s"]);
    expect(g.river!.round).toEqual({ token: "m1", answers: {}, reveal: null });
    expect(g.river!.scores).toEqual({ a: 0, b: 0 });
    expect(g.players.every((p) => p.timeline.length === 0)).toBe(true);
    expect(g.drawIndex).toBe(2);
  });

  it("includes a seated host as a player", () => {
    const g = startRiver(addHostPlayer(lobby(["a"], cards), "Dave"), deck)!;
    expect(Object.keys(g.river!.scores).sort()).toEqual(["a", "host"]);
  });

  it("is a no-op once the game has started", () => {
    expect(startRiver(started(), deck)).toBeNull();
  });

  it("ends at once when the deck only holds the starter", () => {
    const g = startRiver(lobby(["a"], [cards[0]]), deck)!;
    expect(g.status).toBe("finished");
  });
});

describe("submitRiverAnswer", () => {
  it("records one answer per player and leaves the input untouched", () => {
    const g = started();
    const next = submitRiverAnswer(g, "a", "m1", 1)!;
    expect(next.river!.round!.answers).toEqual({ a: 1 });
    expect(g.river!.round!.answers).toEqual({});
    expect(answeredCount(next)).toBe(1);
    expect(waitingOn(next, null).map((p) => p.id)).toEqual(["b"]);
    expect(readyToReveal(next, null)).toBe(false);
  });

  it("ignores a second answer, a stale token, a bad gap and strangers", () => {
    const g = submitRiverAnswer(started(), "a", "m1", 0)!;
    expect(submitRiverAnswer(g, "a", "m1", 1)).toBeNull();
    expect(submitRiverAnswer(g, "b", "old", 1)).toBeNull();
    expect(submitRiverAnswer(g, "b", "m1", 2)).toBeNull(); // timeline has 1 card: gaps 0..1
    expect(submitRiverAnswer(g, "b", "m1", -1)).toBeNull();
    expect(submitRiverAnswer(g, "zed", "m1", 0)).toBeNull();
  });

  it("is closed once the round is revealed", () => {
    const g = revealRiver(started(), deck, "m1")!;
    expect(submitRiverAnswer(g, "a", "m1", 1)).toBeNull();
  });

  it("keeps concurrent answers when applied one after another (CAS retry)", () => {
    // Both phones read the same row; the second write retries on the fresh row.
    const base = started();
    const first = submitRiverAnswer(base, "a", "m1", 1)!;
    const retried = submitRiverAnswer(first, "b", "m1", 0)!;
    expect(retried.river!.round!.answers).toEqual({ a: 1, b: 0 });
    expect(readyToReveal(retried, null)).toBe(true);
  });
});

describe("revealRiver", () => {
  it("marks each player right or wrong; no answer counts as wrong", () => {
    let g = started(["a", "b", "c"]);
    g = submitRiverAnswer(g, "a", "m1", 1)!; // after 1980: right for 1990
    g = submitRiverAnswer(g, "b", "m1", 0)!; // before 1980: wrong
    expect(riverResults(g)).toEqual({}); // nothing until the reveal
    const r = revealRiver(g, deck, "m1")!;
    expect(r.river!.round!.reveal!.card.year).toBe(1990);
    expect(riverResults(r)).toEqual({ a: true, b: false, c: false });
    expect(r.river!.scores).toEqual({ a: 0, b: 0, c: 0 }); // scored on next
  });

  it("happens once, and only for the current song", () => {
    const g = revealRiver(started(), deck, "m1")!;
    expect(revealRiver(g, deck, "m1")).toBeNull();
    expect(revealRiver(started(), deck, "m2")).toBeNull();
  });

  it("throws when the deck is out of sync", () => {
    expect(() => revealRiver(started(), new Map(), "m1")).toThrow(/out of sync/);
  });
});

describe("adjustRiverYear", () => {
  it("recomputes results from the corrected year", () => {
    let g = started();
    g = submitRiverAnswer(g, "a", "m1", 1)!;
    g = submitRiverAnswer(g, "b", "m1", 0)!;
    g = revealRiver(g, deck, "m1")!;
    const fixed = adjustRiverYear(g, "m1", 1975)!;
    expect(fixed.river!.round!.reveal!.card.year).toBe(1975);
    expect(riverResults(fixed)).toEqual({ a: false, b: true });
    expect(deck.get("m1")!.year).toBe(1990); // deck copy untouched
  });

  it("is a no-op before the reveal or for the same year", () => {
    const g = started();
    expect(adjustRiverYear(g, "m1", 1975)).toBeNull();
    const r = revealRiver(g, deck, "m1")!;
    expect(adjustRiverYear(r, "m1", 1990)).toBeNull();
  });
});

describe("nextRiver", () => {
  it("scores, adds the card to the shared timeline and deals the next song", () => {
    let g = started();
    g = submitRiverAnswer(g, "a", "m1", 1)!;
    g = submitRiverAnswer(g, "b", "m1", 0)!;
    g = revealRiver(g, deck, "m1")!;
    const n = nextRiver(g, "m1")!;
    expect(n.river!.timeline.map((c) => c.year)).toEqual([1980, 1990]);
    expect(n.river!.scores).toEqual({ a: 1, b: 0 });
    expect(n.river!.round).toEqual({ token: "m2", answers: {}, reveal: null });
    expect(n.status).toBe("playing");
  });

  it("needs a reveal, and a double tap only advances once", () => {
    const g = started();
    expect(nextRiver(g, "m1")).toBeNull();
    const n = nextRiver(revealRiver(g, deck, "m1")!, "m1")!;
    expect(nextRiver(n, "m1")).toBeNull(); // second tap carries the old token
  });

  it("ends when the deck runs out; ties share the lead", () => {
    let g = started();
    for (const t of ["m1", "m2", "m3"]) {
      g = revealRiver(g, deck, t)!;
      g = nextRiver(g, t)!;
    }
    expect(g.status).toBe("finished");
    expect(g.river!.round).toBeNull();
    expect(g.river!.timeline.map((c) => c.year)).toEqual([1970, 1980, 1990, 2000]);
    expect(riverLeaders(g).map((p) => p.id)).toEqual(["a", "b"]);
    expect(g.winnerId).toBe("a");
  });

  it("ends when someone reaches the target", () => {
    let g = started();
    g = submitRiverAnswer(g, "b", "m1", 1)!;
    g = revealRiver(g, deck, "m1")!;
    g.river!.scores.b = WINNING_CARD_COUNT - 1;
    const n = nextRiver(g, "m1")!;
    expect(n.status).toBe("finished");
    expect(n.winnerId).toBe("b");
    expect(riverLeaders(n).map((p) => p.id)).toEqual(["b"]);
  });
});

describe("waiting on connected players only", () => {
  it("waits for everyone until presence is known", () => {
    const g = submitRiverAnswer(started(["a", "b"]), "a", "m1", 1)!;
    expect(waitingOn(g, null).map((p) => p.id)).toEqual(["b"]);
    expect(readyToReveal(g, null)).toBe(false);
  });

  it("doesn't wait for a player whose phone dropped off, and does again once back", () => {
    const g = submitRiverAnswer(started(["a", "b"]), "a", "m1", 1)!;
    expect(readyToReveal(g, new Set(["a"]))).toBe(true); // b offline
    expect(readyToReveal(g, new Set(["a", "b"]))).toBe(false); // b reconnected
  });

  it("an early reveal doesn't lock anyone out of the next round", () => {
    let g = submitRiverAnswer(started(["a", "b"]), "a", "m1", 1)!;
    g = revealRiver(g, deck, "m1")!; // host revealed before b answered
    g = nextRiver(g, "m1")!;
    const aFirst = submitRiverAnswer(g, "a", "m2", 0)!;
    expect(readyToReveal(aFirst, new Set(["a", "b"]))).toBe(false); // b still awaited
  });

  it("needs at least one answer, and never re-reveals", () => {
    const g = started(["a"]);
    expect(readyToReveal(g, new Set())).toBe(false);
    const r = revealRiver(submitRiverAnswer(g, "a", "m1", 1)!, deck, "m1")!;
    expect(readyToReveal(r, null)).toBe(false);
  });
});

describe("adjustRiverYear input checks", () => {
  it("ignores a non-integer year", () => {
    const r = revealRiver(started(), deck, "m1")!;
    expect(adjustRiverYear(r, "m1", Number.NaN)).toBeNull();
    expect(adjustRiverYear(r, "m1", 1975.5)).toBeNull();
  });
});

describe("a shorter game (target)", () => {
  it("ends at the game's target instead of the default", () => {
    let g = startRiver({ ...lobby(["a", "b"], cards), target: 2 }, deck)!;
    for (const t of ["m1", "m2"]) {
      g = submitRiverAnswer(g, "a", t, t === "m1" ? 1 : 0)!; // 1990 after 1980; 1970 first
      g = revealRiver(g, deck, t)!;
      g = nextRiver(g, t)!;
    }
    expect(g.river!.scores.a).toBe(2);
    expect(g.status).toBe("finished");
    expect(g.winnerId).toBe("a");
  });
});

