// Deck assembly. Sources (listening history today) gather candidates; every
// source then goes through finishDeck, which is the single place later
// stages (filters, year fixes) plug into.
import type { Card } from "@/lib/game/types";
import { FEATURE_ORIGINAL_YEAR } from "@/lib/config";
import { lookupFirstReleaseYears } from "@/lib/musicbrainz";
import {
  artistTopTracks,
  fetchArtistGenres,
  playlistTracks,
  recentlyPlayed,
  savedTracks,
  searchArtistTracks,
  topArtists,
  topTracks,
  type ArtistRef,
} from "./api";
import { isUnavailable, type SpotifyApiError } from "./errors";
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
  // With originalYear: drop remixes/live/acoustic versions (default true).
  // A hand-picked playlist keeps them — the host chose those recordings.
  dropAlt?: boolean;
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
    const dropAlt = opts.dropAlt ?? true;
    candidates = mergeVersions(dropAlt ? candidates.filter((c) => classify(c) !== "alt") : candidates);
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
        : `${corrected} ${corrected === 1 ? "year" : "years"} corrected to the original release` +
          (unchecked > 0 ? ` (${unchecked} couldn't be checked)` : "");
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
    originalYear?: boolean;
  } = {},
  onProgress?: (p: DeckProgress) => void,
): Promise<Card[]> {
  const originalYear = opts.originalYear ?? FEATURE_ORIGINAL_YEAR;
  const artistCount = opts.artists ?? 20;
  const market = opts.market || "US";

  // Earliest year per track id wins (closest to the original release).
  let pool: Candidate[] = [];
  const add = (tracks: SpotifyTrack[]) => {
    pool = dedupeEarliest([
      ...pool,
      ...toCandidates(tracks, { keepCompilations: originalYear }),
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
  const artistsById = new Map<string, ArtistRef>();
  for (const range of ["long_term", "medium_term"]) {
    try {
      for (const a of await topArtists(range, artistCount)) {
        if (!artistsById.has(a.id)) artistsById.set(a.id, a);
      }
    } catch {
      /* skip a failed range */
    }
  }
  const artists = [...artistsById.values()].slice(0, artistCount);
  // Artist top-tracks was removed for new Development Mode apps; once it says
  // so, use search for the rest instead of failing every artist. A 403 is
  // decisive; a lone 404 could be one odd artist, so wait for two in a row.
  let topTracksAvailable = true;
  let consecutiveMissing = 0;
  for (let i = 0; i < artists.length; i++) {
    onProgress?.({
      stage: `Pulling top artists' hits (${i + 1}/${artists.length})`,
      count: pool.length,
    });
    try {
      if (topTracksAvailable) {
        try {
          add(await artistTopTracks(artists[i].id, market));
          consecutiveMissing = 0;
          continue;
        } catch (e) {
          if (!isUnavailable(e)) throw e;
          consecutiveMissing += 1;
          if ((e as SpotifyApiError).status === 403 || consecutiveMissing >= 2) {
            topTracksAvailable = false;
            console.log("[hitster] artist top-tracks unavailable — using search instead");
          }
        }
      }
      add(await searchArtistTracks(artists[i]));
    } catch {
      // One flaky/rate-limited artist shouldn't sink the whole deck.
    }
  }

  return finishDeck(
    pool,
    { maxPerAlbum: opts.maxPerAlbum, maxPerArtist: opts.maxPerArtist, originalYear },
    onProgress,
  );
}

export interface PlaylistDeckResult {
  deck: Card[];
  total: number; // entries in the playlist (incl. local files/podcasts we skip)
}

// Build the deck from one playlist the host owns or collaborates on. The
// host picked these songs, so no genre/text filter and no diversity caps;
// unusable entries (local files, podcasts, compilations) are still skipped.
export async function buildDeckFromPlaylist(
  playlistId: string,
  onProgress?: (p: DeckProgress) => void,
  opts: { originalYear?: boolean } = {},
): Promise<PlaylistDeckResult> {
  const originalYear = opts.originalYear ?? FEATURE_ORIGINAL_YEAR;
  onProgress?.({ stage: "Reading the playlist", count: 0 });
  let reported: number | null = null; // the playlist's own entry count
  const tracks = await playlistTracks(playlistId, 1000, (fetched, total) => {
    reported = total;
    onProgress?.({ stage: "Reading the playlist", count: fetched });
  });
  // With original-year on, keep compilation tracks so that stage can judge
  // them (look up the real year) instead of dropping them here.
  const pool = dedupeEarliest(
    toCandidates(tracks, { textFilter: false, keepCompilations: originalYear }),
  );
  const deck = await finishDeck(
    pool,
    { genreFilter: false, caps: false, originalYear, dropAlt: false },
    onProgress,
  );
  return { deck, total: reported ?? tracks.length };
}
