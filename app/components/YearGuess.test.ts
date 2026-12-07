import { describe, expect, it } from "vitest";
import { defaultYear, yearRange, yearResultText } from "./YearGuess";
import { card } from "@/lib/game/fixtures.test-util";

const tl = [card("x", 1980), card("y", 1990)];

describe("year picker range", () => {
  it("spans the gap, or a sensible open end", () => {
    expect(yearRange(tl, 1)).toEqual({ min: 1980, max: 1990 });
    expect(yearRange(tl, 0)).toEqual({ min: 1900, max: 1980 });
    expect(yearRange([card("o", 1885)], 0)).toEqual({ min: 1885, max: 1885 }); // never past the gap
    expect(yearRange(tl, 2).min).toBe(1990);
    expect(yearRange(tl, 2).max).toBeGreaterThanOrEqual(new Date().getFullYear());
  });

  it("starts mid-gap, or a few years past an open end's neighbour", () => {
    expect(defaultYear(tl, 1)).toBe(1985);
    expect(defaultYear(tl, 0)).toBe(1975);
    expect(defaultYear(tl, 2)).toBe(1995);
  });

  it("a gap between two same-year cards has exactly one year", () => {
    const same = [card("a", 1984), card("b", 1984)];
    expect(yearRange(same, 1)).toEqual({ min: 1984, max: 1984 });
    expect(defaultYear(same, 1)).toBe(1984);
  });
});

describe("year result", () => {
  it("says how close, and the bonus only when it counts", () => {
    const r = (guess: number | undefined, scored: boolean, correct: boolean, who?: string) =>
      yearResultText(guess, 1984, { scored, correct, who });
    expect(r(1984, true, true)).toBe("You said 1984 — spot on! +3");
    expect(r(1985, true, true, "Ana")).toBe("Ana said 1985 — one year off, +1");
    expect(r(1985, true, false)).toBe("You said 1985 — one year off, but the wrong spot, so no bonus.");
    expect(r(1983, false, true)).toBe("You said 1983 — one year off.");
    expect(r(1984, false, true)).toBe("You said 1984 — spot on!");
    expect(r(1990, true, true)).toBe("You said 1990.");
    expect(r(undefined, true, true)).toBeNull();
  });
});
