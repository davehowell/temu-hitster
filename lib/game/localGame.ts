// Solo games live only on this device (no Supabase needed). Stored versioned,
// so a future format change can refuse an old save instead of crashing on it.
import type { GameIO } from "./hostSync";
import type { GameState } from "./types";

// Room codes never contain "O" (see CODE_ALPHABET in rooms.ts), so this can't
// collide with a real room.
export const SOLO_CODE = "SOLO";
const KEY = "hitster.solo.v1";
const VERSION = 1;

export function isGameState(x: unknown): x is GameState {
  if (!x || typeof x !== "object") return false;
  const g = x as Partial<GameState>;
  return (
    typeof g.code === "string" &&
    (g.status === "lobby" || g.status === "playing" || g.status === "finished") &&
    typeof g.hostId === "string" &&
    Array.isArray(g.players) &&
    g.players.every((p) => p && typeof p.id === "string" && Array.isArray(p.timeline)) &&
    Array.isArray(g.deckTokens) &&
    typeof g.drawIndex === "number" &&
    Array.isArray(g.turnOrder) &&
    typeof g.turnPointer === "number" &&
    "round" in g
  );
}

// null = nothing saved; "invalid" = something saved we can't use.
export function readSolo(): GameState | null | "invalid" {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as { v?: number; state?: unknown };
    if (saved?.v !== VERSION || !isGameState(saved.state)) return "invalid";
    return saved.state;
  } catch {
    return "invalid";
  }
}

export function writeSolo(state: GameState): void {
  localStorage.setItem(KEY, JSON.stringify({ v: VERSION, state }));
}

export function clearSolo(): void {
  localStorage.removeItem(KEY);
}

// GameIO for useHostGame: nothing else writes a solo game, so no echoes.
export const soloIO: GameIO = {
  async load(code) {
    const s = readSolo();
    return s && s !== "invalid" && s.code === code ? s : null;
  },
  async save(state) {
    writeSolo(state);
  },
  subscribe() {
    return () => {};
  },
};

// Solo end-of-game numbers, from existing state: one starter card was dealt,
// every later draw was a turn, every kept card beyond the starter a hit.
export function soloStats(state: GameState): { turns: number; hits: number; misses: number } {
  const me = state.players[0];
  const turns = Math.max(0, state.drawIndex - 1);
  const hits = Math.max(0, (me?.timeline.length ?? 1) - 1);
  return { turns, hits, misses: Math.max(0, turns - hits) };
}
