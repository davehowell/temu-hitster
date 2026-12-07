import { describe, expect, it } from "vitest";
import { validYearGuess, yearBonus, yearBounds } from "./exactYear";
import {
  adjustYear,
  commitAndNext,
  computeReveal,
  lockPlacement,
  startGame,
  submitChallenge,
} from "./actions";
import {
  adjustRiverYear,
  nextRiver,
  revealRiver,
  riverLeaders,
  riverRoundPoints,
  riverShownScore,
  startRiver,
  submitRiverAnswer,
} from "./river";
import { endGame, removePlayer } from "./roster";
import { card, deckOf, lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

const tl = [card("x", 1980), card("y", 1990)];

describe("helpers", () => {
  it("bounds a gap by its neighbours", () => {
    expect(yearBounds(tl, 0)).toEqual({ lo: null, hi: 1980 });
    expect(yearBounds(tl, 1)).toEqual({ lo: 1980, hi: 1990 });
    expect(yearBounds(tl, 2)).toEqual({ lo: 1990, hi: null });
  });

  it("a guess must fit its gap (edges included) and be a whole year", () => {
    expect(validYearGuess(tl, 1, 1980)).toBe(true);
    expect(validYearGuess(tl, 1, 1990)).toBe(true);
    expect(validYearGuess(tl, 1, 1991)).toBe(false);
    expect(validYearGuess(tl, 0, 1955)).toBe(true);
    expect(validYearGuess(tl, 1, 1984.5)).toBe(false);
    expect(validYearGuess(tl, 1, "1984")).toBe(false);
    expect(validYearGuess(tl, 1, null)).toBe(false);
    expect(validYearGuess(tl, 5, 1995)).toBe(false); // no such gap
  });

  it("scores exact +3, one off +1, else 0", () => {
    expect(yearBonus(1984, 1984)).toBe(3);
    expect(yearBonus(1983, 1984)).toBe(1);
    expect(yearBonus(1985, 1984)).toBe(1);
    expect(yearBonus(1986, 1984)).toBe(0);
    expect(yearBonus(undefined, 1984)).toBe(0);
  });
});

// Classic: a holds 1970, b holds 1980; the first mystery song is 1990.
const cards = [card("s1", 1970), card("s2", 1980), card("m1", 1990), card("m2", 2000), card("m3", 1960)];
const deck = deckOf(cards);

function classic(exactYear?: GameState["exactYear"], target?: number): GameState {
  const g = startGame({ ...lobby(["a", "b"], cards), exactYear, target }, deck);
  g.turnOrder = ["a", "b"];
  g.turnPointer = 0;
  g.round!.activePlayerId = "a";
  return g;
}
const pts = (g: GameState, id: string) => g.players.find((p) => p.id === id)!.yearPoints ?? 0;
// a places m1 (1990) after their 1970 (right) naming `year`, reveal, commit.
const play = (g: GameState, year: number | null, index = 1) =>
  commitAndNext(computeReveal(lockPlacement(g, "a", index, null, year), deck));

describe("classic", () => {
  it("keeps a year that fits the gap, and drops one that doesn't", () => {
    expect(lockPlacement(classic("scored"), "a", 1, null, 1990).round!.guessYear).toBe(1990);
    const bad = lockPlacement(classic("scored"), "a", 1, null, 1960);
    expect(bad.round!.guessYear).toBeUndefined();
    expect(bad.round!.phase).toBe("challenging"); // the placement still stands
  });

  it("ignores a year when exact year is off", () => {
    expect(lockPlacement(classic(), "a", 1, null, 1990).round!.guessYear).toBeUndefined();
  });

  it("scored: exact +3, one off +1, on a right placement", () => {
    expect(pts(play(classic("scored"), 1990), "a")).toBe(3);
    expect(pts(play(classic("scored"), 1989), "a")).toBe(1);
    expect(pts(play(classic("scored"), 1985), "a")).toBe(0);
  });

  it("optional: shown, never scored", () => {
    expect(pts(play(classic("optional"), 1990), "a")).toBe(0);
  });

  it("nothing for a wrong placement, even if a challenger steals", () => {
    // a puts 1990 before 1970 (wrong; the year 1969 fits that gap); b steals.
    let g = lockPlacement(classic("scored"), "a", 0, null, 1969);
    g = submitChallenge(g, "b", 1);
    g = commitAndNext(computeReveal(g, deck));
    expect(pts(g, "a")).toBe(0);
    expect(g.players.find((p) => p.id === "b")!.timeline).toHaveLength(2);
  });

  it("a host year fix re-scores before it's banked", () => {
    let g = computeReveal(lockPlacement(classic("scored"), "a", 1, null, 1991), deck);
    g = adjustYear(g, 1991); // the album year was a reissue
    expect(pts(commitAndNext(g), "a")).toBe(3);
  });

  it("the winning card still banks its bonus", () => {
    const g = play(classic("scored", 2), 1990);
    expect(g.status).toBe("finished");
    expect(pts(g, "a")).toBe(3);
  });

  it("ending level on cards, year points decide", () => {
    let g = classic("scored");
    g.players.find((p) => p.id === "b")!.yearPoints = 4;
    g = endGame(g)!;
    expect(g.winnerId).toBe("b");
  });

  it("running out of songs, year points decide too", () => {
    const short = [card("s1", 1970), card("s2", 1980), card("m1", 1990)];
    let g = startGame({ ...lobby(["a", "b"], short), exactYear: "scored" }, deckOf(short));
    g.turnOrder = ["a", "b"];
    g.turnPointer = 0;
    g.round!.activePlayerId = "a";
    // a misses (no card), but b already has year points from earlier.
    g.players.find((p) => p.id === "b")!.yearPoints = 1;
    g = commitAndNext(computeReveal(lockPlacement(g, "a", 0, null, null), deckOf(short)));
    expect(g.status).toBe("finished");
    expect(g.winnerId).toBe("b");
  });
});

// River: starter 1980; songs 1990, then 1970.
const rcards = [card("s", 1980), card("r1", 1990), card("r2", 1970), card("r3", 2000)];
const rdeck = deckOf(rcards);

function river(exactYear?: GameState["exactYear"], target = 10, ids = ["a", "b", "c"]): GameState {
  return startRiver({ ...lobby(ids, rcards), exactYear, target }, rdeck)!;
}
function answered(g: GameState, answers: Record<string, [number, number | null]>): GameState {
  const token = g.river!.round!.token;
  for (const [id, [i, y]] of Object.entries(answers)) g = submitRiverAnswer(g, id, token, i, y)!;
  return revealRiver(g, rdeck, token)!;
}

describe("river", () => {
  it("records a fitting year with the answer, drops one that doesn't", () => {
    const g = river("scored");
    const t = g.river!.round!.token;
    expect(submitRiverAnswer(g, "a", t, 1, 1990)!.river!.round!.years).toEqual({ a: 1990 });
    const bad = submitRiverAnswer(g, "a", t, 1, 1975)!;
    expect(bad.river!.round!.answers).toEqual({ a: 1 });
    expect(bad.river!.round!.years).toBeUndefined();
    expect(submitRiverAnswer(river(), "a", t, 1, 1990)!.river!.round!.years).toBeUndefined();
  });

  it("scored: right gap 1, plus 3 exact or 1 one-off; wrong gap 0", () => {
    // r1 is 1990. c put it before the 1980 starter: wrong, so no bonus.
    const g = answered(river("scored"), { a: [1, 1990], b: [1, 1989], c: [0, 1979] });
    expect(riverRoundPoints(g)).toEqual({ a: 4, b: 2, c: 0 });
    expect(riverShownScore(g, "a")).toBe(4);
  });

  it("optional: a point per right answer, as before", () => {
    const g = answered(river("optional"), { a: [1, 1990], b: [1, 1989] });
    expect(riverRoundPoints(g)).toEqual({ a: 1, b: 1, c: 0 });
  });

  it("a host year fix re-scores", () => {
    let g = answered(river("scored"), { a: [1, 1991] });
    expect(riverRoundPoints(g).a).toBe(2);
    g = adjustRiverYear(g, g.river!.round!.token, 1991)!;
    expect(riverRoundPoints(g).a).toBe(4);
  });

  it("banks points toward the target; the higher total wins a shared finish", () => {
    let g = answered(river("scored", 2), { a: [1, 1990], b: [1, 1985] });
    g = nextRiver(g, g.river!.round!.token)!;
    expect(g.status).toBe("finished");
    expect(g.river!.scores).toEqual({ a: 4, b: 1, c: 0 });
    expect(riverLeaders(g).map((p) => p.id)).toEqual(["a"]);
    expect(g.winnerId).toBe("a");
  });

  it("ending the game banks the bonus too", () => {
    const g = endGame(answered(river("scored"), { b: [1, 1990] }))!;
    expect(g.river!.scores.b).toBe(4);
    expect(g.winnerId).toBe("b");
  });

  it("a player who leaves takes their year with them", () => {
    let g = river("scored");
    g = submitRiverAnswer(g, "b", g.river!.round!.token, 1, 1990)!;
    g = removePlayer(g, "b")!;
    expect(g.river!.round!.years).toEqual({});
  });
});
