// Spotify Web API client + the raw fetchers the deck builders use. Deck
// assembly (filtering, diversity, ordering) lives in ./deck.ts.
import { getAccessToken } from "./auth";
import { SpotifyApiError } from "./errors";
import {
  trackToCandidate,
  type Candidate,
  type SpotifyImage,
  type SpotifyTrack,
} from "./candidate";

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

function candidates(tracks: (SpotifyTrack | null | undefined)[]): Candidate[] {
  return tracks
    .map((t) => trackToCandidate(t))
    .filter((c): c is Candidate => c !== null);
}

export async function topTracks(range: string): Promise<Candidate[]> {
  const data = await api<{ items: SpotifyTrack[] }>(
    `/me/top/tracks?time_range=${range}&limit=50`,
  );
  return candidates(data.items);
}

// The host's actively-saved library — the best source of "real music they chose".
export async function savedTracks(pages = 2): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (let p = 0; p < pages; p++) {
    const data = await api<{ items: { track: SpotifyTrack }[] }>(
      `/me/tracks?limit=50&offset=${p * 50}`,
    );
    if (!data.items?.length) break;
    out.push(...candidates(data.items.map((it) => it.track)));
  }
  return out;
}

// The last 50 plays. Spotify caps this hard — there's no "full history" endpoint.
export async function recentlyPlayed(): Promise<Candidate[]> {
  const data = await api<{ items: { track: SpotifyTrack }[] }>(
    "/me/player/recently-played?limit=50",
  );
  return candidates((data.items ?? []).map((it) => it.track));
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
): Promise<Candidate[]> {
  const data = await api<{ tracks: SpotifyTrack[] }>(
    `/artists/${artistId}/top-tracks?market=${market}`,
  );
  return candidates(data.tracks ?? []);
}
