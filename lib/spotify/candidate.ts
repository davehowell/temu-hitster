// Pure mapping from Spotify track objects to deck candidates. No network here,
// so it can be unit-tested and shared by every deck source.
import type { Card } from "@/lib/game/types";

// --- minimal shapes of the bits we use ---
export interface SpotifyImage {
  url: string;
}
export interface SpotifyAlbum {
  id: string;
  name: string;
  release_date: string;
  album_type: string;
  images: SpotifyImage[];
}
export interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  artists: { name: string; id: string }[];
  album: SpotifyAlbum;
  is_playable?: boolean;
  is_local?: boolean;
  type?: string;
  external_ids?: { isrc?: string };
}

// A card plus the ids behind it, so later stages can genre-filter, keep the
// deck diverse (no single album or artist flooding it) and look up years.
export interface Candidate {
  card: Card;
  artistIds: string[];
  albumId: string;
  albumName: string;
  albumType: string;
  isrc?: string;
}

// Keep sleep/study/lo-fi content out of the deck — it has no "release year"
// anyone could guess and it's a mood-killer. We match two signals:
// telltale text in the title/artist/album, and Spotify genres on the artist.
export const BLOCKED_PHRASES = [
  "rain sound", "rainstorm", "rainfall", "thunderstorm", "heavy rain",
  "white noise", "pink noise", "brown noise", "static noise",
  "nature sound", "ocean sound", "ocean wave", "forest sound", "bird sound",
  "for sleep", "for sleeping", "deep sleep", "sleep sound", "sleep music",
  "sleepy time", "baby sleep", "fall asleep", "bedtime",
  "study music", "study beats", "focus music", "focus beats",
  "lofi", "lo-fi", "lo fi", "chillhop",
  "meditation", "meditate", "mindfulness", "guided relaxation",
  "relaxation", "calming sound", "soothing sound", "spa music", "massage music",
  "asmr", "binaural", "isochronic",
  "fireplace", "crackling fire", "campfire sound",
  "8 hour", "10 hour", "12 hour", "hours of",
  "womb sound", "fan sound", "hair dryer", "vacuum sound", "insomnia",
];
export const BLOCKED_GENRES = [
  "sleep", "white noise", "lo-fi", "lofi", "chillhop", "meditation",
  "binaural", "environmental", "asmr", "study beats", "healing", "nature noise",
];

export function textIsBlocked(title: string, artists: string, album: string): boolean {
  const hay = `${title} ${artists} ${album}`.toLowerCase();
  return BLOCKED_PHRASES.some((p) => hay.includes(p));
}

export function genreIsBlocked(genres: string[]): boolean {
  return genres.some((g) => BLOCKED_GENRES.some((b) => g.toLowerCase().includes(b)));
}

export function yearOf(releaseDate: string): number {
  return parseInt(releaseDate.slice(0, 4), 10);
}

export function toCandidate(
  track: SpotifyTrack,
  image: string | undefined,
  year: number,
): Candidate {
  return {
    card: {
      token: crypto.randomUUID(),
      trackId: track.id,
      uri: track.uri,
      title: track.name,
      artists: track.artists.map((a) => a.name).join(", "),
      year,
      image,
    },
    artistIds: track.artists.map((a) => a.id).filter(Boolean),
    albumId: track.album?.id ?? "",
    albumName: track.album?.name ?? "",
    albumType: track.album?.album_type ?? "",
    isrc: track.external_ids?.isrc || undefined,
  };
}

// Map a track to a candidate, or null when it can't (or shouldn't) be a card.
// `keepCompilations` lets a later stage judge compilations itself (e.g. by
// looking up the original year) instead of dropping them here.
export interface MapOptions {
  keepCompilations?: boolean; // default false: compilations are dropped
  textFilter?: boolean; // default true: drop sleep/noise/lo-fi by text
}

export function trackToCandidate(
  t: SpotifyTrack | null | undefined,
  opts: MapOptions = {},
): Candidate | null {
  if (!t?.id || !t.album?.release_date) return null;
  if (t.is_local || (t.type && t.type !== "track")) return null;
  // Compilations/greatest-hits report the reissue year, not the song's. Skip
  // them — the track usually survives via its original album (earliest-year dedup).
  if (!opts.keepCompilations && t.album.album_type === "compilation") return null;
  if (
    (opts.textFilter ?? true) &&
    textIsBlocked(t.name, t.artists.map((a) => a.name).join(" "), t.album.name)
  ) {
    return null;
  }
  return toCandidate(
    t,
    t.album.images?.[2]?.url ?? t.album.images?.[0]?.url,
    yearOf(t.album.release_date),
  );
}

export function toCandidates(
  tracks: (SpotifyTrack | null | undefined)[],
  opts: MapOptions = {},
): Candidate[] {
  return tracks
    .map((t) => trackToCandidate(t, opts))
    .filter((c): c is Candidate => c !== null);
}

// Merge candidates for the same track id, keeping the earliest year seen
// (closest to the original release). Preserves first-seen order.
export function dedupeEarliest(candidates: Candidate[]): Candidate[] {
  const byTrackId = new Map<string, Candidate>();
  for (const c of candidates) {
    const existing = byTrackId.get(c.card.trackId);
    if (!existing || c.card.year < existing.card.year) {
      byTrackId.set(c.card.trackId, c);
    }
  }
  return [...byTrackId.values()];
}

// Fisher–Yates, in place. `random` is injectable for tests.
export function shuffleInPlace<T>(items: T[], random: () => number = Math.random): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// Diversity caps: no single album or artist should flood the deck, so songs
// from the same record don't keep turning up back-to-back.
export function applyDiversityCaps(
  candidates: Candidate[],
  maxPerAlbum: number,
  maxPerArtist: number,
): Candidate[] {
  const perAlbum = new Map<string, number>();
  const perArtist = new Map<string, number>();
  const out: Candidate[] = [];
  for (const c of candidates) {
    const a = c.albumId;
    const ar = c.artistIds[0] ?? "";
    if (a && (perAlbum.get(a) ?? 0) >= maxPerAlbum) continue;
    if (ar && (perArtist.get(ar) ?? 0) >= maxPerArtist) continue;
    perAlbum.set(a, (perAlbum.get(a) ?? 0) + 1);
    perArtist.set(ar, (perArtist.get(ar) ?? 0) + 1);
    out.push(c);
  }
  return out;
}
