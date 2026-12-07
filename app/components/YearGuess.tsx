"use client";
// Exact year (FEATURE_EXACT_YEAR): pick the year within the chosen gap, and
// show how close a guess was at the reveal. Shared by classic, solo and River.
import { useState } from "react";
import { EXACT_BONUS, yearBonus, yearBounds } from "@/lib/game/exactYear";
import type { Card, GameState } from "@/lib/game/types";

// The picker's range for a gap: its neighbours; an open end reaches 1900 or
// this year.
export function yearRange(timeline: Card[], gap: number): { min: number; max: number } {
  const thisYear = new Date().getFullYear();
  const { lo, hi } = yearBounds(timeline, gap);
  const min = lo ?? Math.min(1900, hi ?? thisYear);
  const max = hi ?? Math.max(thisYear, lo ?? thisYear);
  return { min, max: Math.max(min, max) };
}

// Where the picker starts for a gap: the middle of a closed gap, or a few
// years past the neighbour of an open-ended one.
export function defaultYear(timeline: Card[], gap: number): number {
  const { min, max } = yearRange(timeline, gap);
  const { lo, hi } = yearBounds(timeline, gap);
  if (lo === null && hi !== null) return Math.max(min, hi - 5);
  if (hi === null && lo !== null) return Math.min(max, lo + 5);
  return Math.round((min + max) / 2);
}

// Optional mode: remember (for this tab) whether the player likes to guess,
// so they don't reopen the picker every song.
const OPEN_KEY = "hitster.exactYear.open";
function rememberedOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

// Holds the year for the chosen gap. `pick(gap)` moves to a gap and resets
// the year to that gap's start, so a year from another gap never lingers
// (tapping the chosen gap again keeps it). Optional mode starts with no
// year until the player opens the picker.
export function useYearGuess(game: GameState, timeline: Card[]) {
  const required = game.exactYear === "scored";
  const [gap, setGap] = useState<number | null>(null);
  const [open, setOpenState] = useState(() => required || rememberedOpen());
  const [year, setYear] = useState<number | null>(null);
  return {
    gap,
    year: game.exactYear && open ? year : null,
    open,
    required,
    pick(i: number) {
      if (i === gap) return;
      setGap(i);
      setYear(defaultYear(timeline, i));
    },
    setOpen(o: boolean) {
      setOpenState(o);
      try {
        sessionStorage.setItem(OPEN_KEY, o ? "1" : "0");
      } catch {
        /* storage blocked: just not remembered */
      }
    },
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
          : lo !== null
            ? `${lo} or later`
            : `${min}–${max}`;
  const nudge = "h-10 w-10 shrink-0 rounded-full bg-white/10 text-xl font-bold disabled:opacity-30";
  return (
    <div className="space-y-1 rounded-lg bg-white/5 p-3">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold">
          Exact year{" "}
          <span className="font-normal text-white/50">
            {required ? "· +3, or +1 if one year off" : "(just for fun)"}
          </span>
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
  const exact = bonus === EXACT_BONUS;
  if (!scored) return exact ? `${said} — spot on!` : `${said} — one year off.`;
  // (An exact year always fits a right gap, so only "one off" can miss it.)
  if (!correct) return `${said} — one year off, but the wrong spot, so no bonus.`;
  return exact ? `${said} — spot on! +${bonus}` : `${said} — one year off, +${bonus}`;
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
  const hit = yearBonus(props.guess, props.actual) > 0 && (!props.scored || props.correct);
  return <div className={`text-sm ${hit ? "text-accent" : "text-white/60"}`}>{text}</div>;
}
