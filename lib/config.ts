// Central place to read public env. Everything here is client-safe
// (PKCE needs no secret; the Supabase anon key is meant to be public).

export const SPOTIFY_CLIENT_ID = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? "";
export const SPOTIFY_REDIRECT_URI =
  process.env.NEXT_PUBLIC_SPOTIFY_REDIRECT_URI ?? "http://127.0.0.1:3000/callback";

// Sub-path the app is served under ("" at the domain root, "/temu-hitster" on
// GitHub Pages). Next prefixes <Link>/router paths itself; use withBase() for
// raw URLs (img src, manifest, absolute links shared via QR).
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");
export function withBase(path: string): string {
  return `${BASE_PATH}${path}`;
}

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

// --- Feature flags (build-time; "1" = on). Each must be a literal
// process.env.NEXT_PUBLIC_* read so Next inlines it into the client bundle.
// Build the deck from one of the host's own playlists.
export const FEATURE_PLAYLIST_DECK = process.env.NEXT_PUBLIC_FEATURE_PLAYLIST_DECK === "1";
// Host can also join the game as a player.
export const FEATURE_HOST_PLAYS = process.env.NEXT_PUBLIC_FEATURE_HOST_PLAYS === "1";
// Solo mode: the host plays alone; the game stays on this device.
export const FEATURE_SOLO = process.env.NEXT_PUBLIC_FEATURE_SOLO === "1";
// Use original release years: drop remixes/live versions, look up the first
// release year of remasters/compilations (MusicBrainz), merge duplicates.
export const FEATURE_ORIGINAL_YEAR = process.env.NEXT_PUBLIC_FEATURE_ORIGINAL_YEAR === "1";
// River mode: one shared timeline; everyone answers every song, then it reveals.
export const FEATURE_RIVER = process.env.NEXT_PUBLIC_FEATURE_RIVER === "1";
// Game length: the host picks "first to N" (default WINNING_CARD_COUNT).
export const FEATURE_GAME_LENGTH = process.env.NEXT_PUBLIC_FEATURE_GAME_LENGTH === "1";
// Room controls: players can leave; the host can remove or skip a player and
// end the game for everyone; who's online is shown.
export const FEATURE_ROOM_CONTROLS = process.env.NEXT_PUBLIC_FEATURE_ROOM_CONTROLS === "1";
// Exact year: after picking a gap, players can (or must) also name the year;
// when required, an exact year scores +3 and one year off +1.
export const FEATURE_EXACT_YEAR = process.env.NEXT_PUBLIC_FEATURE_EXACT_YEAR === "1";

// Extra scopes the playlist deck needs (only requested when it's on).
export const PLAYLIST_SCOPES = ["playlist-read-private", "playlist-read-collaborative"];

// Scopes: top-read for the deck, streaming + playback for full-track playback,
// read-email/private are required by the Web Playback SDK to identify the user.
export const SPOTIFY_SCOPES = [
  "user-top-read",
  "user-read-recently-played",
  "user-library-read",
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-modify-playback-state",
  "user-read-playback-state",
  ...(FEATURE_PLAYLIST_DECK ? PLAYLIST_SCOPES : []),
].join(" ");

export const WINNING_CARD_COUNT = 10;
// The choices offered with FEATURE_GAME_LENGTH.
export const GAME_LENGTHS = [5, 7, 10, 15];
export const STARTING_TOKENS = 2;
