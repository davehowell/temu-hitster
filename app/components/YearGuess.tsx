"use client";
// Exact year (FEATURE_EXACT_YEAR): pick the year within the chosen gap, and
// show how close a guess was at the reveal. Shared by classic, solo and River.
import { useState } from "react";
import { yearBonus, yearBounds } from "@/lib/game/exactYear";
import type { Card, GameState } from "@/lib/game/types";

// The picker's range for a gap: its neighbours, or a sensible open end.
export function yearRange(timeline: Card[], gap: number): { min: number; max: number } {
  const thisYear = new Date().getFullYear();
  const { lo, hi } = yearBounds(timeline, gap);
  const min = lo ?? Math.max(1900, Math.min(1950, (hi ?? thisYear) - 30));
  const max = hi ?? Math.max(thisYear, lo ?? thisYear);
  return { min, max: Math.max(min, max) };
}

// Where the picker starts for a gap: the middle of its range.
export function defaultYear(timeline: Card[], gap: number): number {
  const { min, max } = yearRange(timeline, gap);
  return Math.round((min + max) / 2);
}

// Holds the year for the chosen gap. `pick(gap)` moves to a gap and resets
// the year to that gap's middle, so a year from another gap never lingers.
// Optional mode starts with no year until the player opens the picker.
export function useYearGuess(game: GameState, timeline: Card[]) {
  const required = game.exactYear === "scored";
  const [gap, setGap] = useState<number | null>(null);
  const [open, setOpen] = useState(required);
  const [year, setYear] = useState<number | null>(null);
  return {
    gap,
    year: game.exactYear && open ? year : null,
    open,
    required,
    pick(i: number) {
      setGap(i);
      setYear(defaultYear(timeline, i));
    },
    setOpen,
    setYear,
  };
}

export function YearPicker({
  timeline,
  gap,
  year,
  onYear,
  open,
  onOpen,
  required,
}: {
  timeline: Card[];
  gap: number;
  year: number | null;
  onYear: (y: number) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  required: boolean;
}) {
  if (!open) {
    return (
      <button onClick={() => onOpen(true)} className="w-full text-center text-sm text-accent underline">
        Guess the exact year too?
      </button>
    );
  }
  const { min, max } = yearRange(timeline, gap);
  const value = Math.min(max, Math.max(min, year ?? defaultYear(timeline, gap)));
  const { lo, hi } = yearBounds(timeline, gap);
  const hint =
    min === max
      ? "only one year fits"
      : lo !== null && hi !== null
        ? `${lo}–${hi}`
        : hi !== null
          ? `${hi} or earlier`
          : `${lo} or later`;
  const nudge = "h-10 w-10 shrink-0 rounded-full bg-white/10 text-xl font-bold disabled:opacity-30";
  return (
    <div className="space-y-1 rounded-lg bg-white/5 p-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">
          Exact year{required ? "" : " (just for fun)"}
        </span>
        <span className="text-xs text-white/50">{hint}</span>
      </div>
      <div className="flex items-center gap-3">
        <button
          aria-label="One year earlier"
          className={nudge}
          disabled={value <= min}
          onClick={() => onYear(value - 1)}
        >
          −
        </button>
        <div className="flex-1 space-y-1">
          <div className="text-center text-3xl font-black tabular-nums">{value}</div>
          {min < max && (
            <input
              type="range"
              aria-label="Year"
              min={min}
              max={max}
              step={1}
              value={value}
              onChange={(e) => onYear(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          )}
        </div>
        <button
          aria-label="One year later"
          className={nudge}
          disabled={value >= max}
          onClick={() => onYear(value + 1)}
        >
          +
        </button>
      </div>
      {!required && (
        <button onClick={() => onOpen(false)} className="text-xs text-white/40 underline">
          no year
        </button>
      )}
    </div>
  );
}

// "You said 1984 — spot on! +3". Nothing when no year was given.
// `correct` = the gap was right (a bonus needs it); `scored` = it counts.
export function yearResultText(
  guess: number | null | undefined,
  actual: number,
  { scored, correct, who = "You" }: { scored: boolean; correct: boolean; who?: string },
): string | null {
  if (typeof guess !== "number") return null;
  const bonus = yearBonus(guess, actual);
  const said = `${who} said ${guess}`;
  if (!bonus) return `${said}.`;
  const exact = bonus === 3;
  if (!scored) return exact ? `${said} — spot on!` : `${said} — one year off.`;
  // (An exact year always fits a right gap, so only "one off" can miss it.)
  if (!correct) return `${said} — one year off, but the wrong spot, so no bonus.`;
  return exact ? `${said} — spot on! +3` : `${said} — one year off, +1`;
}

export function YearResult(props: {
  guess: number | null | undefined;
  actual: number;
  scored: boolean;
  correct: boolean;
  who?: string;
}) {
  const text = yearResultText(props.guess, props.actual, props);
  if (!text) return null;
  const hit = yearBonus(props.guess, props.actual) > 0;
  return <div className={`text-sm ${hit ? "text-accent" : "text-white/60"}`}>{text}</div>;
}
