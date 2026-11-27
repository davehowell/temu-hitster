import { supabase } from "@/lib/supabase/client";
import type { GameState } from "./types";

// Ambiguous letters/numbers removed so codes are easy to read aloud.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateCode(len = 4): string {
  let s = "";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}

export async function createGame(state: GameState): Promise<void> {
  const { error } = await supabase.from("games").insert({ code: state.code, state });
  if (error) throw new Error(`Could not create room: ${error.message}`);
}

export async function loadGame(code: string): Promise<GameState | null> {
  const { data, error } = await supabase
    .from("games")
    .select("state")
    .eq("code", code)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.state as GameState) ?? null;
}

export async function saveGame(state: GameState): Promise<void> {
  const { error } = await supabase
    .from("games")
    .update({ state })
    .eq("code", state.code);
  if (error) throw new Error(`Could not sync game: ${error.message}`);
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
  // Write if the row is still at `version`; false if someone got there first.
  write(next: GameState, version: V): Promise<boolean>;
}

export async function casUpdate<V>(
  io: CasIO<V>,
  fn: (current: GameState) => GameState | null, // null = nothing to change
  attempts = 8,
  // Exponential backoff with full jitter, so a crowd joining at once spreads out.
  pause: (attempt: number) => Promise<void> = (a) =>
    new Promise((r) => setTimeout(r, Math.random() * Math.min(1500, 60 * 2 ** a))),
): Promise<GameState | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const row = await io.read();
    if (!row) return null;
    const next = fn(row.state);
    if (!next) return row.state;
    if (await io.write(next, row.version)) return next;
    if (attempt + 1 < attempts) await pause(attempt);
  }
  throw new Error("The room is busy right now — please try again.");
}

export function updateGame(
  code: string,
  fn: (current: GameState) => GameState | null,
): Promise<GameState | null> {
  return casUpdate<string>(
    {
      async read() {
        const { data, error } = await supabase
          .from("games")
          .select("state, updated_at")
          .eq("code", code)
          .maybeSingle();
        if (error) throw new Error(error.message);
        return data ? { state: data.state as GameState, version: data.updated_at as string } : null;
      },
      async write(next, version) {
        const { data, error } = await supabase
          .from("games")
          .update({ state: next })
          .eq("code", code)
          .eq("updated_at", version)
          .select("code");
        if (error) throw new Error(`Could not sync game: ${error.message}`);
        return (data?.length ?? 0) > 0;
      },
    },
    fn,
  );
}

// Subscribe to row changes for a room. Returns an unsubscribe fn.
export function subscribeGame(
  code: string,
  onChange: (state: GameState) => void,
): () => void {
  const channel = supabase
    .channel(`game:${code}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "games", filter: `code=eq.${code}` },
      (payload) => {
        const next = (payload.new as { state?: GameState })?.state;
        if (next) onChange(next);
      },
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
