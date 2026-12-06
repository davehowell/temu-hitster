import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import type { GameState } from "./types";
import { canonical } from "./hostSync";

// Ambiguous letters/numbers removed so codes are easy to read aloud.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateCode(len = 4): string {
  let s = "";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}

// Turn a Supabase error into something a host can act on. The common cases
// are a deployment without Supabase env, and a free-tier project that has
// been paused for inactivity (requests then fail at the network level).
function explain(prefix: string, message: string): Error {
  if (!supabaseConfigured) {
    return new Error(
      `${prefix}: the game server isn't configured for this deployment (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are empty).`,
    );
  }
  if (/failed to fetch|fetch failed|networkerror|load failed/i.test(message)) {
    return new Error(
      `${prefix}: couldn't reach the game server — the Supabase project may be paused (restore it in the Supabase dashboard), or you're offline.`,
    );
  }
  return new Error(`${prefix}: ${message}`);
}

export async function createGame(state: GameState): Promise<void> {
  const { error } = await supabase.from("games").insert({ code: state.code, state });
  if (error) throw explain("Could not create room", error.message);
}

// The row with its version (`updated_at`, bumped by a trigger on every write).
export interface GameRow {
  state: GameState;
  version: string;
}

export async function loadGameRow(code: string): Promise<GameRow | null> {
  const { data, error } = await supabase
    .from("games")
    .select("state, updated_at")
    .eq("code", code)
    .maybeSingle();
  if (error) throw explain("Could not load the game", error.message);
  return data ? { state: data.state as GameState, version: data.updated_at as string } : null;
}

// Just the version: a cheap "has anything changed?" check for polling.
export async function loadGameVersion(code: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("games")
    .select("updated_at")
    .eq("code", code)
    .maybeSingle();
  if (error) throw explain("Could not load the game", error.message);
  return (data?.updated_at as string | undefined) ?? null;
}

export async function loadGame(code: string): Promise<GameState | null> {
  const { data, error } = await supabase
    .from("games")
    .select("state")
    .eq("code", code)
    .maybeSingle();
  if (error) throw explain("Could not load the game", error.message);
  return (data?.state as GameState) ?? null;
}

export async function saveGame(state: GameState): Promise<void> {
  const { error } = await supabase
    .from("games")
    .update({ state })
    .eq("code", state.code);
  if (error) throw explain("Could not sync game", error.message);
}

// --- Compare-and-swap updates ---
// Whole-row writes are last-write-wins, so two phones joining at the same
// moment (or a join landing during Start) could silently drop a player.
// updateGame re-reads the row, applies `fn`, and writes only if nobody else
// wrote in between (updated_at unchanged — the trigger bumps it on every
// write); otherwise it re-reads and tries again. (updated_at is now() at
// microsecond precision; two writes landing in the same microsecond could
// still collide. A version column would close that, at the cost of a
// schema migration.)

export interface CasIO<V> {
  read(): Promise<{ state: GameState; version: V } | null>;
  // Write if the row is still at `version`: the new version, or null if
  // someone got there first.
  write(next: GameState, version: V): Promise<V | null>;
}

// The row as it stands after the update (or as it was read, if `fn` had
// nothing to change), with its version — so the caller can show it at once.
export async function casUpdate<V>(
  io: CasIO<V>,
  fn: (current: GameState) => GameState | null, // null = nothing to change
  attempts = 8,
  // Exponential backoff with full jitter, so a crowd joining at once spreads out.
  pause: (attempt: number) => Promise<void> = (a) =>
    new Promise((r) => setTimeout(r, Math.random() * Math.min(1500, 60 * 2 ** a))),
): Promise<{ state: GameState; version: V } | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const row = await io.read();
    if (!row) return null;
    const next = fn(row.state);
    if (!next) return row;
    const version = await io.write(next, row.version);
    if (version !== null) return { state: next, version };
    if (attempt + 1 < attempts) await pause(attempt);
  }
  throw new Error("The room is busy right now — please try again.");
}

function roomCasIO(code: string): CasIO<string> {
  return {
    read: () => loadGameRow(code),
    async write(next, version) {
      const { data, error } = await supabase
        .from("games")
        .update({ state: next })
        .eq("code", code)
        .eq("updated_at", version)
        .select("updated_at");
      if (error) throw explain("Could not sync game", error.message);
      return (data?.[0]?.updated_at as string | undefined) ?? null;
    },
  };
}

export function updateGameRow(
  code: string,
  fn: (current: GameState) => GameState | null,
): Promise<GameRow | null> {
  return casUpdate(roomCasIO(code), fn);
}

export async function updateGame(
  code: string,
  fn: (current: GameState) => GameState | null,
): Promise<GameState | null> {
  return (await updateGameRow(code, fn))?.state ?? null;
}

// updateGame for game moves: applies `fn` to the freshest row and reports
// whether it changed anything. `applied: false` means the move was a no-op on
// the latest state — typically a tap from a screen that hadn't caught up yet
// (the round it showed is already over) — so the caller can say so instead of
// pretending it worked.
export interface Applied<V = string> {
  row: { state: GameState; version: V } | null; // after the move (or as it stands)
  applied: boolean;
}

export async function applyWith<V>(
  io: CasIO<V>,
  fn: (current: GameState) => GameState | null,
  attempts?: number,
  pause?: (attempt: number) => Promise<void>,
): Promise<Applied<V>> {
  let applied = false;
  const row = await casUpdate(
    io,
    (g) => {
      const next = fn(g);
      applied = next !== null && canonical(next) !== canonical(g);
      return applied ? next : null;
    },
    attempts,
    pause,
  );
  // A conflict, then the room vanished on the retry: nothing was applied.
  return { row, applied: row !== null && applied };
}

export function applyToGame(
  code: string,
  fn: (current: GameState) => GameState | null,
): Promise<Applied> {
  return applyWith(roomCasIO(code), fn);
}

// Subscribe to row changes for a room (with each change's version). Returns
// an unsubscribe fn.
export function subscribeGame(
  code: string,
  onChange: (state: GameState, version?: string) => void,
): () => void {
  const channel = supabase
    .channel(`game:${code}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "games", filter: `code=eq.${code}` },
      (payload) => {
        const row = payload.new as { state?: GameState; updated_at?: string };
        if (row?.state) onChange(row.state, row.updated_at);
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
