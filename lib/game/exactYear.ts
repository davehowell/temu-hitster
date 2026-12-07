// Exact year (FEATURE_EXACT_YEAR): after picking a gap, a player can also
// name the song's exact year. "optional" is just for fun (shown at the
// reveal); "scored" makes it required and worth a bonus when the gap was
// right: +3 for the exact year, +1 for one year off.
// - River: the bonus adds to the round's point, toward the target.
// - Classic and solo: it goes to the player's year points; cards still win,
//   and year points break ties.
// Bonuses are always derived from the revealed card's year, so a host year
// fix re-scores on its own.
import type { Card, GameState, Player } from "./types";
import { isPlacementCorrect } from "./logic";

export const EXACT_BONUS = 3;
export const CLOSE_BONUS = 1; // one year off

export function exactYearOn(g: Pick<GameState, "exactYear">): boolean {
  return g.exactYear === "optional" || g.exactYear === "scored";
}

export function exactYearScored(g: Pick<GameState, "exactYear">): boolean {
  return g.exactYear === "scored";
}

export function yearPoints(p: Pick<Player, "yearPoints"> | undefined): number {
  return p?.yearPoints ?? 0;
}

// The years a guess for gap `index` may take: between its neighbours
// (inclusive; equal years are allowed either side). null = open-ended.
export function yearBounds(
  timeline: Card[],
  index: number,
): { lo: number | null; hi: number | null } {
  return {
    lo: index > 0 ? (timeline[index - 1]?.year ?? null) : null,
    hi: index < timeline.length ? (timeline[index]?.year ?? null) : null,
  };
}

// A guess has to fit the gap it was made for, so it can never contradict the
// placement. No clock here (transitions stay pure): the picker limits the
// range to real years.
export function validYearGuess(timeline: Card[], index: number, year: unknown): year is number {
  return (
    typeof year === "number" &&
    Number.isInteger(year) &&
    year >= 1000 &&
    year <= 9999 &&
    Number.isInteger(index) &&
    index >= 0 &&
    index <= timeline.length &&
    isPlacementCorrect(timeline, index, year)
  );
}

// Bonus for a guess, given the (possibly host-corrected) release year.
export function yearBonus(guess: number | null | undefined, actual: number): number {
  if (typeof guess !== "number") return 0;
  const off = Math.abs(guess - actual);
  return off === 0 ? EXACT_BONUS : off === 1 ? CLOSE_BONUS : 0;
}
