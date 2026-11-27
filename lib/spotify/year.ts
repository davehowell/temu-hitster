// Spotting re-releases and alternate versions from Spotify metadata, so the
// deck's years are the songs' original years. Pure functions; the network
// lookup lives in lib/musicbrainz.ts.
import type { Candidate } from "./candidate";

// The "version" parts of a title: whatever follows " - ", and anything in
// (...) or [...]. Markers are only looked for here, so a song simply *called*
// "Live Forever" isn't mistaken for a live recording.
export function versionParts(title: string): string[] {
  const parts: string[] = [];
  const dash = title.indexOf(" - ");
  if (dash !== -1) parts.push(title.slice(dash + 3));
  for (const m of title.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)) parts.push(m[1] ?? m[2] ?? "");
  return parts;
}

// A different recording than the original: dropped from the deck.
const ALT_RECORDING =
  /\b(re-?mix(ed)?|mix|live|acoustic|demo|instrumental|karaoke|re-?recorded|unplugged|session|rehearsal|taylor'?s version)\b/i;
// Live albums ("Live at Leeds", "MTV Unplugged", "… (Live)").
const LIVE_ALBUM = /\blive (at|in|from|on)\b|\bunplugged\b|\(live\b/i;

// "2009 Mix", "Stereo Mix": a remaster of the same recording, not a remix.
const REMASTER_MIX = /\b(\d{4}|mono|stereo)( remastered)? mix\b/i;

// Same recording, re-released later: kept only if the year can be confirmed.
const REISSUE =
  /\b(remaster(ed)?|anniversary|deluxe|expanded|reissue|re-?issue|mono|stereo|bonus track|edition|version)\b/i;
// Compilation-style album names.
const COMPILATION_ALBUM =
  /\b(greatest hits|best of|the essential|essentials|the very best|collection|anthology|hits of|number ones|#1s|gold)\b/i;

export type VersionKind = "alt" | "suspect" | "ok";

export function classify(c: Pick<Candidate, "card" | "albumName" | "albumType">): VersionKind {
  const parts = versionParts(c.card.title);
  if (parts.some((p) => ALT_RECORDING.test(p.replace(REMASTER_MIX, "")))) return "alt";
  if (LIVE_ALBUM.test(c.albumName)) return "alt";
  if (parts.some((p) => REISSUE.test(p) || REMASTER_MIX.test(p))) return "suspect";
  if (REISSUE.test(c.albumName) || COMPILATION_ALBUM.test(c.albumName)) return "suspect";
  if (c.albumType === "compilation") return "suspect";
  return "ok";
}

// Version suffixes that don't change which song it is.
const VERSION_SUFFIX =
  /\b(remaster(ed)?|anniversary|deluxe|expanded|edition|reissue|mono|stereo|single version|album version|radio edit|single edit|\d{4} mix)\b/i;

// Identity of a *song* across its releases: title without version suffixes,
// normalised, plus the primary artist. Other parentheticals (e.g. "feat. X",
// "(Don't Fear) The Reaper") are part of the title and stay.
export function songKey(c: Pick<Candidate, "card" | "artistIds">): string {
  let title = c.card.title;
  const dash = title.indexOf(" - ");
  if (dash !== -1 && VERSION_SUFFIX.test(title.slice(dash + 3))) title = title.slice(0, dash);
  title = title.replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (m, a, b) =>
    VERSION_SUFFIX.test(a ?? b ?? "") ? "" : m,
  );
  const norm = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${norm}|${c.artistIds[0] ?? ""}`;
}

// One candidate per song: the earliest year wins; on a tie, prefer one that
// isn't a suspected re-release. Keeps first-seen order.
export function mergeVersions(cands: Candidate[]): Candidate[] {
  const best = new Map<string, Candidate>();
  for (const c of cands) {
    const key = songKey(c);
    const prev = best.get(key);
    if (
      !prev ||
      c.card.year < prev.card.year ||
      (c.card.year === prev.card.year && classify(prev) === "suspect" && classify(c) === "ok")
    ) {
      best.set(key, c);
    }
  }
  const keep = new Set(best.values());
  return cands.filter((c) => keep.has(c));
}

// Apply looked-up original years. Returns the kept candidates (years
// corrected in place on copies) and how many were changed.
//  - A found year earlier than Spotify's replaces it.
//  - "suspect" candidates (reissues, compilations) need a match to stay —
//    unless the lookup couldn't run at all, in which case nothing is dropped.
export function applyOriginalYears(
  cands: Candidate[],
  years: Map<string, number>,
  lookupRan: boolean,
): { kept: Candidate[]; corrected: number; dropped: number } {
  const kept: Candidate[] = [];
  let corrected = 0;
  let dropped = 0;
  for (const c of cands) {
    const found = c.isrc ? years.get(c.isrc.toUpperCase()) : undefined;
    if (found === undefined && lookupRan && classify(c) === "suspect") {
      dropped++;
      continue;
    }
    if (found !== undefined && found < c.card.year) {
      kept.push({ ...c, card: { ...c.card, year: found } });
      corrected++;
    } else {
      kept.push(c);
    }
  }
  return { kept, corrected, dropped };
}
