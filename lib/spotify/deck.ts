// Deck assembly. Sources (listening history today) gather candidates; every
// source then goes through finishDeck, which is the single place later
// stages (filters, year fixes) plug into.
import type { Card } from "@/lib/game/types";
import { FEATURE_ORIGINAL_YEAR } from "@/lib/config";
import { lookupFirstReleaseYears } from "@/lib/musicbrainz";
import {
  artistTopTracks,
  fetchArtistGenres,
  recentlyPlayed,
  savedTracks,
  topArtistIds,
  topTracks,
} from "./api";
import {
  applyDiversityCaps,
  dedupeEarliest,
  genreIsBlocked,
  shuffleInPlace,
  toCandidates,
  type Candidate,
  type SpotifyTrack,
} from "./candidate";
import { applyOriginalYears, classify, mergeVersions } from "./year";

export interface DeckProgress {
  stage: string;
  count: number;
  detail?: string; // extra note for the host, e.g. "12 years corrected"
}

export interface FinishOptions {
  genreFilter?: boolean; // drop sleep/lo-fi artists by Spotify genre (default true)
  caps?: boolean; // apply per-album/per-artist diversity caps (default true)
  maxPerAlbum?: number;
  maxPerArtist?: number;
  // Original-year handling (default: NEXT_PUBLIC_FEATURE_ORIGINAL_YEAR).
  originalYear?: boolean;
  lookupYears?: typeof lookupFirstReleaseYears; // injectable for tests
}

// Shared tail of every deck build: genre filter → shuffle → diversity caps.
export async function finishDeck(
  input: Candidate[],
  opts: FinishOptions = {},
  onProgress?: (p: DeckProgress) => void,
): Promise<Card[]> {
  let candidates = input.filter((c) => Number.isFinite(c.card.year));
  const originalYear = opts.originalYear ?? FEATURE_ORIGINAL_YEAR;
  if (originalYear) {
    // Remixes, live and acoustic versions etc. are different recordings with
    // their own (later) years — leave them out. Then collapse re-releases of
    // the same song to its earliest version.
    const before = candidates.length;
    candidates = mergeVersions(candidates.filter((c) => classify(c) !== "alt"));
    console.log(`[hitster] original-year: ${before} → ${candidates.length} after dropping alt versions + merging`);
  }
  console.log(`[hitster] candidates before genre filter: ${candidates.length}`);

  if (opts.genreFilter ?? true) {
    // Genre filter: drop tracks whose primary artist is a sleep/lo-fi/noise act.
    onProgress?.({ stage: "Filtering out sleep & lo-fi", count: candidates.length });
    // Only the primary artist is checked, so only look those up.
    const uniqueArtistIds = [
      ...new Set(candidates.map((c) => c.artistIds[0]).filter(Boolean)),
    ];
    const genresById = await fetchArtistGenres(uniqueArtistIds);
    candidates = candidates.filter((c) => {
      const primary = c.artistIds[0];
      return !primary || !genreIsBlocked(genresById.get(primary) ?? []);
    });
    console.log(`[hitster] deck after genre filter: ${candidates.length}`);
  }

  // Shuffle FIRST, so the diversity caps below keep a random subset of each
  // album/artist rather than always the earliest ones.
  shuffleInPlace(candidates);

  if (opts.caps ?? true) {
    candidates = applyDiversityCaps(
      candidates,
      opts.maxPerAlbum ?? 2,
      opts.maxPerArtist ?? 8,
    );
    console.log(`[hitster] deck after diversity caps: ${candidates.length}`);
  }

  let readyDetail: string | undefined;
  if (originalYear) {
    // After the caps, so we only look up what will actually be dealt
    // (MusicBrainz asks for about one request a second).
    const isrcs = candidates.flatMap((c) => (c.isrc ? [c.isrc] : []));
    const lookup = opts.lookupYears ?? lookupFirstReleaseYears;
    const { years, answered } = await lookup(isrcs, {
      onProgress: (done, total) =>
        onProgress?.({
          stage: `Checking original release years (${done}/${total})`,
          count: candidates.length,
        }),
    });
    const { kept, corrected, dropped } = applyOriginalYears(candidates, years, answered);
    candidates = kept;
    const unchecked = new Set(isrcs.map((x) => x.toUpperCase()).filter((x) => !answered.has(x))).size;
    console.log(
      `[hitster] original-year: ${corrected} corrected, ${dropped} unconfirmed re-releases dropped, ${unchecked} not checked`,
    );
    readyDetail =
      answered.size === 0 && isrcs.length > 0
        ? "Couldn't reach MusicBrainz — using Spotify's years"
        : `${corrected} ${corrected === 1 ? "year" : "years"} corrected to the original release`;
  }

  const deck = candidates.map((c) => c.card);
  onProgress?.({ stage: "Deck ready", count: deck.length, detail: readyDetail });
  return deck;
}

// Build a card pool from the host's listening history. Top tracks give the
// familiar hits; top artists' back-catalogue widens the year spread so the
// timeline game actually has some tension.
export async function buildDeck(
  opts: {
    artists?: number;
    market?: string;
    maxPerAlbum?: number;
    maxPerArtist?: number;
  } = {},
  onProgress?: (p: DeckProgress) => void,
): Promise<Card[]> {
  const artistCount = opts.artists ?? 20;
  const market = opts.market || "US";

  // Earliest year per track id wins (closest to the original release).
  let pool: Candidate[] = [];
  const add = (tracks: SpotifyTrack[]) => {
    pool = dedupeEarliest([
      ...pool,
      ...toCandidates(tracks, { keepCompilations: FEATURE_ORIGINAL_YEAR }),
    ]);
  };

  onProgress?.({ stage: "Reading your top tracks", count: 0 });
  for (const range of ["long_term", "medium_term", "short_term"]) {
    try {
      add(await topTracks(range));
    } catch {
      /* one range failing shouldn't sink the deck */
    }
    onProgress?.({ stage: "Reading your top tracks", count: pool.length });
  }

  onProgress?.({ stage: "Reading your saved songs", count: pool.length });
  try {
    add(await savedTracks(4));
  } catch {
    /* library may be empty or unauthorised */
  }

  onProgress?.({ stage: "Reading recently played", count: pool.length });
  try {
    add(await recentlyPlayed());
  } catch {
    /* recently-played may be unavailable */
  }
  console.log(`[hitster] after top + saved + recent tracks: ${pool.length}`);

  // Distinct artists across two time ranges — more artists = more catalogue.
  const artistIdSet = new Set<string>();
  for (const range of ["long_term", "medium_term"]) {
    try {
      for (const id of await topArtistIds(range, artistCount)) artistIdSet.add(id);
    } catch {
      /* skip a failed range */
    }
  }
  const artistIds = [...artistIdSet].slice(0, artistCount);
  for (let i = 0; i < artistIds.length; i++) {
    onProgress?.({
      stage: `Pulling top artists' hits (${i + 1}/${artistIds.length})`,
      count: pool.length,
    });
    try {
      add(await artistTopTracks(artistIds[i], market));
    } catch {
      // One flaky/rate-limited artist shouldn't sink the whole deck.
    }
  }

  return finishDeck(
    pool,
    { maxPerAlbum: opts.maxPerAlbum, maxPerArtist: opts.maxPerArtist },
    onProgress,
  );
}
