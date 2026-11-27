import { supabase, supabaseConfigured } from "@/lib/supabase/client";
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
