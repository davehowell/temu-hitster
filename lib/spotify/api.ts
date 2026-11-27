// Spotify Web API client + the raw fetchers the deck builders use. Deck
// assembly (filtering, diversity, ordering) lives in ./deck.ts.
import { getAccessToken } from "./auth";
import { SpotifyApiError } from "./errors";
import type { SpotifyImage, SpotifyTrack } from "./candidate";

const API = "https://api.spotify.com/v1";

export async function api<T>(path: string, attempt = 0): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 429) {
    const retry = Number(res.headers.get("Retry-After") ?? "1");
    // Bail instead of hanging forever when Spotify is hard rate-limiting.
    if (attempt >= 2 || retry > 8) {
      throw new SpotifyApiError(429, path, "", `Spotify rate-limited (${path})`);
    }
    await new Promise((r) => setTimeout(r, (retry + 0.5) * 1000));
    return api<T>(path, attempt + 1);
  }
  if (!res.ok) {
    let detail = "";
    try {
      detail = await res.text();
    } catch {
      /* ignore */
    }
    throw new SpotifyApiError(res.status, path, detail);
  }
  return (await res.json()) as T;
}

// Batch-fetch artist genres (up to 50 ids per call) to spot sleep/lo-fi artists.
export async function fetchArtistGenres(ids: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      const data = await api<{ artists: { id: string; genres: string[] }[] }>(
        `/artists?ids=${chunk.join(",")}`,
      );
      for (const a of data.artists ?? []) map.set(a.id, a.genres ?? []);
    } catch {
      /* a failed genre lookup just means those artists aren't genre-filtered */
    }
  }
  return map;
}

export interface SpotifyProfile {
  id: string;
  display_name: string | null;
  product: string; // "premium" | "free" | ...
  country?: string; // market code, needed for artist top-tracks
  images: SpotifyImage[];
}

export async function getProfile(): Promise<SpotifyProfile> {
  return api<SpotifyProfile>("/me");
}

export async function topTracks(range: string): Promise<SpotifyTrack[]> {
  const data = await api<{ items: SpotifyTrack[] }>(
    `/me/top/tracks?time_range=${range}&limit=50`,
  );
  return data.items ?? [];
}

// The host's actively-saved library — the best source of "real music they chose".
export async function savedTracks(pages = 2): Promise<SpotifyTrack[]> {
  const out: SpotifyTrack[] = [];
  for (let p = 0; p < pages; p++) {
    const data = await api<{ items: { track: SpotifyTrack }[] }>(
      `/me/tracks?limit=50&offset=${p * 50}`,
    );
    if (!data.items?.length) break;
    out.push(...data.items.map((it) => it.track));
  }
  return out;
}

// The last 50 plays. Spotify caps this hard — there's no "full history" endpoint.
export async function recentlyPlayed(): Promise<SpotifyTrack[]> {
  const data = await api<{ items: { track: SpotifyTrack }[] }>(
    "/me/player/recently-played?limit=50",
  );
  return (data.items ?? []).map((it) => it.track);
}

export async function topArtistIds(range: string, limit: number): Promise<string[]> {
  const data = await api<{ items: { id: string }[] }>(
    `/me/top/artists?time_range=${range}&limit=${limit}`,
  );
  return data.items.map((a) => a.id);
}

// An artist's biggest hits in a single call — hugely cheaper than digging
// album-by-album (which rate-limited and hung the deck build).
export async function artistTopTracks(
  artistId: string,
  market: string,
): Promise<SpotifyTrack[]> {
  const data = await api<{ tracks: SpotifyTrack[] }>(
    `/artists/${artistId}/top-tracks?market=${market}`,
  );
  return data.tracks ?? [];
}

// --- Playlists ---

export interface PlaylistSummary {
  id: string;
  name: string;
  ownerId: string;
  collaborative: boolean;
  total: number | null;
  image?: string;
}

interface SpotifyPlaylist {
  id: string;
  name: string;
  owner?: { id: string };
  collaborative?: boolean;
  images?: SpotifyImage[] | null;
  // Renamed "tracks" → "items" for Development Mode apps (Feb 2026).
  items?: { total?: number };
  tracks?: { total?: number };
}

// The host's playlists (owned, followed, collaborative), up to `max`.
export async function myPlaylists(max = 200): Promise<PlaylistSummary[]> {
  const out: PlaylistSummary[] = [];
  for (let offset = 0; offset < max; offset += 50) {
    const data = await api<{ items: (SpotifyPlaylist | null)[]; next: string | null }>(
      `/me/playlists?limit=50&offset=${offset}`,
    );
    for (const p of data.items ?? []) {
      if (!p?.id) continue;
      out.push({
        id: p.id,
        name: p.name,
        ownerId: p.owner?.id ?? "",
        collaborative: !!p.collaborative,
        total: p.items?.total ?? p.tracks?.total ?? null,
        image: p.images?.[p.images.length - 1]?.url ?? p.images?.[0]?.url,
      });
    }
    if (!data.next) break;
  }
  return out;
}

// One page entry of a playlist. The track is under `item` for Development
// Mode apps since Feb 2026, `track` before that.
interface PlaylistEntry {
  item?: SpotifyTrack | null;
  track?: SpotifyTrack | null;
  is_local?: boolean;
}

export function entryTrack(e: PlaylistEntry | null | undefined): SpotifyTrack | null {
  if (!e || e.is_local) return null;
  return e.item ?? e.track ?? null;
}

// All tracks of a playlist (up to `max`). Uses /items (new) and falls back to
// /tracks (grandfathered apps). Spotify only returns the contents of
// playlists the user owns or collaborates on.
export async function playlistTracks(
  id: string,
  max = 1000,
  onPage?: (fetched: number, total: number | null) => void,
): Promise<SpotifyTrack[]> {
  const out: SpotifyTrack[] = [];
  let path: "items" | "tracks" = "items";
  for (let offset = 0; offset < max; offset += 50) {
    let data: { items?: PlaylistEntry[]; total?: number; next?: string | null };
    try {
      data = await api(`/playlists/${encodeURIComponent(id)}/${path}?limit=50&offset=${offset}`);
    } catch (e) {
      if (path === "items" && offset === 0 && e instanceof SpotifyApiError && e.status === 404) {
        path = "tracks";
        offset -= 50;
        continue;
      }
      throw e;
    }
    for (const entry of data.items ?? []) {
      const t = entryTrack(entry);
      if (t) out.push(t);
    }
    onPage?.(Math.min(offset + 50, data.total ?? offset + 50), data.total ?? null);
    if (!data.next) break;
  }
  return out;
}

// Pull a playlist id out of a share link, URI, or bare id.
export function parsePlaylistId(input: string): string | null {
  const s = input.trim();
  const m =
    s.match(
      /open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(?:user\/[^/]+\/)?playlist\/([A-Za-z0-9]{22})(?=$|[/?#])/i,
    ) ??
    s.match(/^spotify:(?:user:[^:]+:)?playlist:([A-Za-z0-9]{22})$/i) ??
    s.match(/^([A-Za-z0-9]{22})$/);
  return m?.[1] ?? null;
}

