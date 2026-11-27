// MusicBrainz lookup of a recording's original release year by ISRC.
// MusicBrainz treats a remaster as the same *recording*, so a 2011 remaster's
// ISRC maps to a recording whose first-release-date is the original (e.g.
// Bohemian Rhapsody → 1975). Public API, CORS-enabled, no key; please keep to
// about one request per second (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting).

const ENDPOINT = "https://musicbrainz.org/ws/2/recording";
const BATCH = 25; // ISRCs per search request (OR-ed)
const PAGE = 100; // MusicBrainz search maximum
const MAX_PAGES = 3; // per batch; 25 ISRCs rarely match more than ~100 recordings
const MIN_YEAR = 1900;

interface MbRecording {
  "first-release-date"?: string;
  isrcs?: string[];
}
interface MbSearch {
  count?: number;
  offset?: number;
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
  timeoutMs?: number; // per request
}

export interface LookupResult {
  years: Map<string, number>;
  // ISRCs whose batch MusicBrainz actually answered. A miss only means
  // "MusicBrainz doesn't know it" for these; the rest weren't checked.
  answered: Set<string>;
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
  const timeoutMs = opts.timeoutMs ?? 10_000;

  const unique = [
    ...new Set(isrcs.map((i) => i.toUpperCase()).filter((i) => /^[A-Z0-9]{12}$/.test(i))),
  ];
  const years = new Map<string, number>();
  const answered = new Set<string>();
  let requests = 0;
  const get = async (url: string): Promise<MbSearch | null> => {
    if (requests++ > 0) await sleep(gap);
    return fetchWithRetry(doFetch, url, sleep, deadline, timeoutMs);
  };

  for (let i = 0; i < unique.length; i += BATCH) {
    if (Date.now() > deadline) break;
    const batch = unique.slice(i, i + BATCH);
    const wanted = new Set(batch);
    const query = encodeURIComponent(batch.map((x) => `isrc:${x}`).join(" OR "));
    let complete = true;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await get(`${ENDPOINT}?query=${query}&fmt=json&limit=${PAGE}&offset=${page * PAGE}`);
      if (!json) {
        complete = false;
        break;
      }
      for (const [k, v] of parseRecordingYears(json, wanted)) {
        const prev = years.get(k);
        if (prev === undefined || v < prev) years.set(k, v);
      }
      const seen = page * PAGE + (json.recordings?.length ?? 0);
      if (seen >= (json.count ?? 0) || !json.recordings?.length) break;
      if (page === MAX_PAGES - 1 || Date.now() > deadline) complete = false;
    }
    // Only a fully read batch can say "not found" for its ISRCs.
    if (complete) for (const x of batch) answered.add(x);
    opts.onProgress?.(Math.min(i + BATCH, unique.length), unique.length);
  }
  return { years, answered };
}

// MusicBrainz answers 503 (and sometimes 200 with {"error": "...busy..."})
// when it's overloaded; back off (honouring Retry-After) and retry a couple
// of times, within the overall budget.
async function fetchWithRetry(
  doFetch: typeof fetch,
  url: string,
  sleep: (ms: number) => Promise<void>,
  deadline: number,
  timeoutMs: number,
): Promise<MbSearch | null> {
  let wait = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      if (Date.now() + wait > deadline) return null;
      await sleep(wait);
    }
    wait = 2000 * (attempt + 1);
    try {
      const res = await doFetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 503 || res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) wait = Math.min(retryAfter, 10) * 1000;
        continue;
      }
      if (!res.ok) return null;
      const json = (await res.json()) as MbSearch & { error?: string };
      if (json.error) continue;
      return json;
    } catch {
      /* network blip or timeout — retry */
    }
  }
  return null;
}
