import { describe, expect, it } from "vitest";
import {
  adjustYear,
  commitAndNext,
  computeReveal,
  lockPlacement,
  startGame,
  submitChallenge,
} from "./actions";
import { playerById } from "./logic";
import { WINNING_CARD_COUNT } from "@/lib/config";
import { card, deckOf, lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

// Two starters (1970, 1990) are dealt first; then the mystery card (1980).
const deck = [card("s1", 1970), card("s2", 1990), card("m", 1980), card("x", 2000)];
const map = deckOf(deck);

function twoPlayerGame(): { g: GameState; active: string; other: string } {
  const g = startGame(lobby(["a", "b"], deck), map);
  const active = g.round!.activePlayerId;
  const other = g.turnOrder.find((id) => id !== active)!;
  return { g, active, other };
}

// Gap on `playerId`'s timeline where `year` fits.
function rightGap(g: GameState, playerId: string, year: number): number {
  const tl = playerById(g, playerId)!.timeline;
  const i = tl.findIndex((c) => c.year > year);
  return i === -1 ? tl.length : i;
}
function wrongGap(g: GameState, playerId: string, year: number): number {
  const tl = playerById(g, playerId)!.timeline;
  // One starter card each: the gap on the "other side" of it is wrong.
  return tl[0].year > year ? 1 : 0;
}

describe("startGame", () => {
  it("deals one starter card each and opens the first round", () => {
    const { g } = twoPlayerGame();
    expect(g.status).toBe("playing");
    expect(g.players.every((p) => p.timeline.length === 1)).toBe(true);
    expect(g.drawIndex).toBe(3); // two starters + the first mystery card
    expect(g.round?.token).toBe("m");
    expect(g.round?.phase).toBe("listening");
    expect(g.round?.activePlayerId).toBe(g.turnOrder[0]);
    expect([...g.turnOrder].sort()).toEqual(["a", "b"]);
  });

  it("does not mutate its input", () => {
    const l = lobby(["a", "b"], deck);
    startGame(l, map);
    expect(l.status).toBe("lobby");
    expect(l.players[0].timeline).toHaveLength(0);
  });
});

describe("lockPlacement", () => {
  it("only the active player can lock, and it moves to challenging", () => {
    const { g, active, other } = twoPlayerGame();
    expect(lockPlacement(g, other, 0, null).round?.phase).toBe("listening");
    const locked = lockPlacement(g, active, 1, { title: "t", artist: "a" });
    expect(locked.round?.phase).toBe("challenging");
    expect(locked.round?.proposedIndex).toBe(1);
    expect(locked.round?.bettingTitleArtist).toBe(true);
  });

  it("can't re-lock once locked (e.g. a double tap)", () => {
    const { g, active } = twoPlayerGame();
    const once = lockPlacement(g, active, 1, null);
    expect(lockPlacement(once, active, 0, null).round?.proposedIndex).toBe(1);
  });
});

describe("submitChallenge", () => {
  it("costs a token, once per player, never the active player", () => {
    const { g, active, other } = twoPlayerGame();
    const locked = lockPlacement(g, active, 0, null);
    const c1 = submitChallenge(locked, other, 0);
    expect(playerById(c1, other)!.tokens).toBe(1);
    expect(c1.round?.challenges).toHaveLength(1);
    expect(submitChallenge(c1, other, 1).round?.challenges).toHaveLength(1);
    expect(submitChallenge(locked, active, 0).round?.challenges).toHaveLength(0);
  });

  it("is refused before the active player locks", () => {
    const { g, other } = twoPlayerGame();
    expect(submitChallenge(g, other, 0).round?.challenges).toHaveLength(0);
  });
});

describe("reveal and commit", () => {
  it("keeps the card when the active player is right", () => {
    const { g, active } = twoPlayerGame();
    const r = computeReveal(lockPlacement(g, active, rightGap(g, active, 1980), null), map);
    expect(r.round?.reveal?.correct).toBe(true);
    expect(r.round?.reveal?.keptBy).toBe(active);
    const next = commitAndNext(r);
    expect(playerById(next, active)!.timeline.map((c) => c.year)).toContain(1980);
    expect(next.round?.token).toBe("x");
    expect(next.round?.activePlayerId).not.toBe(active);
  });

  it("lets a correct challenger steal a wrong placement", () => {
    const { g, active, other } = twoPlayerGame();
    const locked = lockPlacement(g, active, wrongGap(g, active, 1980), null);
    const challenged = submitChallenge(locked, other, rightGap(g, other, 1980));
    const r = computeReveal(challenged, map);
    expect(r.round?.reveal?.correct).toBe(false);
    expect(r.round?.reveal?.stolen).toBe(true);
    expect(r.round?.reveal?.keptBy).toBe(other);
    const next = commitAndNext(r);
    expect(playerById(next, other)!.timeline).toHaveLength(2);
    expect(playerById(next, active)!.timeline).toHaveLength(1);
  });

  it("discards the card when everyone is wrong", () => {
    const { g, active } = twoPlayerGame();
    const r = computeReveal(lockPlacement(g, active, wrongGap(g, active, 1980), null), map);
    expect(r.round?.reveal?.keptBy).toBeNull();
    const next = commitAndNext(r);
    expect(next.players.every((p) => p.timeline.length === 1)).toBe(true);
  });

  it("recomputes the outcome after a year override", () => {
    const { g, active } = twoPlayerGame();
    const gap = wrongGap(g, active, 1980);
    const r = computeReveal(lockPlacement(g, active, gap, null), map);
    expect(r.round?.reveal?.correct).toBe(false);
    // Pick a year that makes the chosen gap correct.
    const starter = playerById(g, active)!.timeline[0].year;
    const fixed = adjustYear(r, gap === 0 ? starter - 1 : starter + 1);
    expect(fixed.round?.reveal?.correct).toBe(true);
    expect(fixed.round?.reveal?.keptBy).toBe(active);
  });

  it("awards a token for naming the song", () => {
    const { g, active } = twoPlayerGame();
    const before = playerById(g, active)!.tokens;
    const bet = { title: "Song m", artist: "Artist m" };
    const r = computeReveal(lockPlacement(g, active, 0, bet), map);
    expect(r.round?.reveal?.titleArtistCorrect).toBe(true);
    expect(playerById(commitAndNext(r), active)!.tokens).toBe(before + 1);
  });

  it("ends the game when the deck runs out, leader wins", () => {
    const small = [card("s1", 1970), card("s2", 1990), card("m", 1980)];
    const g = startGame(lobby(["a", "b"], small), deckOf(small));
    const active = g.round!.activePlayerId;
    const r = computeReveal(lockPlacement(g, active, rightGap(g, active, 1980), null), deckOf(small));
    const next = commitAndNext(r);
    expect(next.status).toBe("finished");
    expect(next.winnerId).toBe(active);
  });

  it("declares a winner at the winning card count", () => {
    const { g, active } = twoPlayerGame();
    const almost = structuredClone(g);
    const p = playerById(almost, active)!;
    p.timeline = Array.from({ length: WINNING_CARD_COUNT - 1 }, (_, i) =>
      card(`w${i}`, 1900 + i),
    );
    const r = computeReveal(lockPlacement(almost, active, p.timeline.length, null), map);
    const next = commitAndNext(r);
    expect(next.status).toBe("finished");
    expect(next.winnerId).toBe(active);
  });
});

describe("game length (target)", () => {
  it("classic ends when a player reaches the game's target", () => {
    const cards = [card("s1", 1970), card("s2", 1980), card("m1", 1990), card("m2", 2000), card("m3", 2010)];
    const deck = deckOf(cards);
    let g = startGame({ ...lobby(["a", "b"], cards), target: 2 }, deck);
    const active = g.round!.activePlayerId;
    g = computeReveal(lockPlacement(g, active, 1, null), deck); // 1990 after the starter
    g = commitAndNext(g, g.round!.token);
    expect(g.status).toBe("finished");
    expect(g.winnerId).toBe(active);
  });
});

