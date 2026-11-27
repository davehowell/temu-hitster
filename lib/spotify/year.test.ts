import { describe, expect, it } from "vitest";
import { applyOriginalYears, classify, mergeVersions, songKey, versionParts } from "./year";
import type { Candidate } from "./candidate";

function cand(
  title: string,
  year: number,
  extra: { album?: string; albumType?: string; artist?: string; isrc?: string; id?: string } = {},
): Candidate {
  return {
    card: {
      token: extra.id ?? title,
      trackId: extra.id ?? title,
      uri: "spotify:track:x",
      title,
      artists: "A",
      year,
    },
    artistIds: [extra.artist ?? "artist1"],
    albumId: "alb",
    albumName: extra.album ?? "Some Album",
    albumType: extra.albumType ?? "album",
    isrc: extra.isrc,
  };
}

describe("versionParts", () => {
  it("returns the dash suffix and bracketed parts", () => {
    expect(versionParts("Song - Remastered 2011")).toEqual(["Remastered 2011"]);
    expect(versionParts("Song (Live) [Bonus Track]")).toEqual(["Live", "Bonus Track"]);
    expect(versionParts("Plain Song")).toEqual([]);
  });
});

describe("classify", () => {
  it.each([
    ["Song - Live at Wembley", "alt"],
    ["Song (Live)", "alt"],
    ["Song - Radio Remix", "alt"],
    ["Song (Extended Mix)", "alt"],
    ["Song (Acoustic Version)", "alt"],
    ["Song - Demo", "alt"],
    ["Song (Taylor's Version)", "alt"],
    ["Strobe - Original Mix", "ok"],
    ["Song (Album Version)", "ok"],
    ["Song (Deluxe Edition)", "ok"],
    ["Song - Remastered 2011", "suspect"],
    ["Song - 2009 Mix", "suspect"],
    ["Song (Mono)", "suspect"],
    ["Song - 2015 Remaster", "suspect"],
    ["Live Forever", "ok"],
    ["Mix Tape Love Song", "ok"],
    ["Song (feat. Someone)", "ok"],
    ["(Don't Fear) The Reaper", "ok"],
  ] as const)("%s → %s", (title, kind) => {
    expect(classify(cand(title, 2000))).toBe(kind);
  });

  it("looks at the album too", () => {
    expect(classify(cand("Song", 1971, { album: "Live at Leeds" }))).toBe("alt");
    expect(classify(cand("Song", 2021, { album: "Nevermind (30th Anniversary Super Deluxe)" }))).toBe("suspect");
    expect(classify(cand("Song", 2001, { album: "The Very Best of Someone" }))).toBe("suspect");
    expect(classify(cand("Song", 2001, { albumType: "compilation" }))).toBe("suspect");
    expect(classify(cand("Song", 1991, { album: "Live Through This" }))).toBe("ok");
  });
});

describe("songKey / mergeVersions", () => {
  it("treats remaster and edition suffixes as the same song", () => {
    expect(songKey(cand("Come Together - Remastered 2009", 2009))).toBe(
      songKey(cand("Come Together", 1969)),
    );
    expect(songKey(cand("Song (Deluxe Edition)", 2009))).toBe(songKey(cand("Song", 1999)));
  });

  it("keeps meaningful parentheticals and separates artists", () => {
    expect(songKey(cand("Song (feat. X)", 2000))).not.toBe(songKey(cand("Song", 2000)));
    expect(songKey(cand("Song", 2000, { artist: "a" }))).not.toBe(songKey(cand("Song", 2000, { artist: "b" })));
  });

  it("keeps titles in other scripts distinct", () => {
    expect(songKey(cand("夜に駆ける", 2019))).not.toBe(songKey(cand("群青", 2020)));
    expect(songKey(cand("Кукла колдуна", 1998))).not.toBe(songKey(cand("Лесник", 1996)));
    expect(songKey(cand("Café", 2000))).toBe(songKey(cand("Cafe", 2000)));
  });

  it("never merges titles that normalise to nothing", () => {
    expect(songKey(cand("???", 2000, { id: "a" }))).not.toBe(songKey(cand("!!!", 2000, { id: "b" })));
  });

  it("strips version segments from the right only", () => {
    expect(songKey(cand("Act I - Scene 2 - Remastered 2011", 2011))).toBe(songKey(cand("Act I - Scene 2", 1975)));
    expect(songKey(cand("Act I - Scene 2", 1975))).not.toBe(songKey(cand("Act I - Scene 3", 1975)));
  });

  it("keeps the earliest version of each song, in first-seen order", () => {
    const out = mergeVersions([
      cand("Come Together - Remastered 2009", 2009, { id: "remaster" }),
      cand("Something", 1969, { id: "something" }),
      cand("Come Together", 1969, { id: "original" }),
    ]);
    expect(out.map((c) => c.card.trackId)).toEqual(["something", "original"]);
  });

  it("prefers the non-reissue on a tie", () => {
    const out = mergeVersions([
      cand("Song - Remastered", 1990, { id: "r" }),
      cand("Song", 1990, { id: "o" }),
    ]);
    expect(out.map((c) => c.card.trackId)).toEqual(["o"]);
  });
});

describe("applyOriginalYears", () => {
  const years = new Map([["GBUM71029604", 1975]]);

  const asked = (...isrcs: string[]) => new Set(isrcs);

  it("corrects to an earlier found year", () => {
    const c = cand("Bohemian Rhapsody - Remastered 2011", 2011, { isrc: "GBUM71029604" });
    const { kept, corrected } = applyOriginalYears([c], years, asked("GBUM71029604"));
    expect(kept[0].card.year).toBe(1975);
    expect(corrected).toBe(1);
    expect(c.card.year).toBe(2011); // input untouched
  });

  it("never moves a year later", () => {
    const c = cand("Song", 1970, { isrc: "GBUM71029604" });
    expect(applyOriginalYears([c], years, asked("GBUM71029604")).kept[0].card.year).toBe(1970);
  });

  it("drops unconfirmed re-releases only when their ISRC was actually checked", () => {
    const suspect = cand("Song - Remastered", 2011, { isrc: "USXXX0000001" });
    const ok = cand("Other", 1999, { isrc: "USXXX0000002" });
    expect(applyOriginalYears([suspect, ok], years, asked("USXXX0000001", "USXXX0000002"))).toMatchObject({ dropped: 1 });
    expect(applyOriginalYears([suspect, ok], years, asked()).kept).toHaveLength(2);
  });
});
