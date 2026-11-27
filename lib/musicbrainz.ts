// MusicBrainz lookup of a recording's original release year by ISRC.
// MusicBrainz treats a remaster as the same *recording*, so a 2011 remaster's
// ISRC maps to a recording whose first-release-date is the original (e.g.
// Bohemian Rhapsody → 1975). Public API, CORS-enabled, no key; please keep to
// about one request per second (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting).

const ENDPOINT = "https://musicbrainz.org/ws/2/recording";
const BATCH = 25; // ISRCs per search request (OR-ed)
const MIN_YEAR = 1900;

interface MbRecording {
  "first-release-date"?: string;
  isrcs?: string[];
}
interface MbSearch {
  count?: number;
  recordings?: MbRecording[];
}

// Earliest first-release year per requested ISRC, from one search response.
export function parseRecordingYears(
  json: MbSearch,
  wanted: Set<string>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of json.recordings ?? []) {
    const year = parseInt((r["first-release-date"] ?? "").slice(0, 4), 10);
    if (!Number.isFinite(year) || year < MIN_YEAR) continue;
    for (const isrc of r.isrcs ?? []) {
      const key = isrc.toUpperCase();
      if (!wanted.has(key)) continue;
      const prev = out.get(key);
      if (prev === undefined || year < prev) out.set(key, year);
    }
  }
  return out;
}

export interface LookupOptions {
  onProgress?: (done: number, total: number) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  gapMs?: number; // spacing between requests
  budgetMs?: number; // give up (keeping what we have) after this long
}

export interface LookupResult {
  years: Map<string, number>;
  // False when MusicBrainz couldn't be reached at all, so callers can tell
  // "no match" apart from "didn't get to ask".
  reachable: boolean;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function lookupFirstReleaseYears(
  isrcs: string[],
  opts: LookupOptions = {},
): Promise<LookupResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const gap = opts.gapMs ?? 1100;
  const deadline = Date.now() + (opts.budgetMs ?? 60_000);

  const unique = [...new Set(isrcs.map((i) => i.toUpperCase()).filter((i) => /^[A-Z0-9]{12}$/.test(i)))];
  const years = new Map<string, number>();
  let answered = 0;
  for (let i = 0; i < unique.length; i += BATCH) {
    if (Date.now() > deadline) break;
    if (i > 0) await sleep(gap);
    const batch = unique.slice(i, i + BATCH);
    const wanted = new Set(batch);
    const query = batch.map((x) => `isrc:${x}`).join(" OR ");
    const url = `${ENDPOINT}?query=${encodeURIComponent(query)}&fmt=json&limit=100`;
    const json = await fetchWithRetry(doFetch, url, sleep);
    if (json) {
      answered++;
      for (const [k, v] of parseRecordingYears(json, wanted)) years.set(k, v);
    }
    opts.onProgress?.(Math.min(i + BATCH, unique.length), unique.length);
  }
  return { years, reachable: answered > 0 || unique.length === 0 };
}

// MusicBrainz answers 503 (and sometimes 200 with {"error": "...busy..."})
// when it's overloaded; back off and retry a couple of times.
async function fetchWithRetry(
  doFetch: typeof fetch,
  url: string,
  sleep: (ms: number) => Promise<void>,
): Promise<MbSearch | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(2000 * attempt);
    try {
      const res = await doFetch(url, { headers: { Accept: "application/json" } });
      if (res.status === 503 || res.status === 429) continue;
      if (!res.ok) return null;
      const json = (await res.json()) as MbSearch & { error?: string };
      if (json.error) continue;
      return json;
    } catch {
      /* network blip — retry */
    }
  }
  return null;
}
