import { describe, expect, it } from "vitest";
import {
  applyDiversityCaps,
  dedupeEarliest,
  genreIsBlocked,
  shuffleInPlace,
  toCandidates,
  trackToCandidate,
  type Candidate,
  type SpotifyTrack,
} from "./candidate";

function track(over: Partial<SpotifyTrack> & { albumType?: string; date?: string } = {}): SpotifyTrack {
  const { albumType = "album", date = "1975-10-31", ...rest } = over;
  return {
    id: "t1",
    uri: "spotify:track:t1",
    name: "Bohemian Rhapsody",
    artists: [{ id: "queen", name: "Queen" }],
    album: {
      id: "alb1",
      name: "A Night at the Opera",
      release_date: date,
      album_type: albumType,
      images: [{ url: "big" }, { url: "mid" }, { url: "small" }],
    },
    external_ids: { isrc: "GBUM71029604" },
    ...rest,
  };
}

describe("trackToCandidate", () => {
  it("maps a normal album track", () => {
    const c = trackToCandidate(track())!;
    expect(c.card.year).toBe(1975);
    expect(c.card.image).toBe("small");
    expect(c.card.artists).toBe("Queen");
    expect(c.isrc).toBe("GBUM71029604");
    expect(c.albumName).toBe("A Night at the Opera");
    expect(c.artistIds).toEqual(["queen"]);
  });

  it("accepts a year-only release date", () => {
    expect(trackToCandidate(track({ date: "1969" }))!.card.year).toBe(1969);
  });

  it("drops compilations unless asked to keep them", () => {
    expect(trackToCandidate(track({ albumType: "compilation" }))).toBeNull();
    expect(
      trackToCandidate(track({ albumType: "compilation" }), { keepCompilations: true }),
    ).not.toBeNull();
  });

  it("drops sleep / noise content by text", () => {
    expect(trackToCandidate(track({ name: "Heavy Rain for Sleep" }))).toBeNull();
  });

  it("drops missing, local and non-track items", () => {
    expect(trackToCandidate(null)).toBeNull();
    expect(trackToCandidate(track({ is_local: true }))).toBeNull();
    expect(trackToCandidate(track({ type: "episode" }))).toBeNull();
  });
});

describe("genreIsBlocked", () => {
  it("matches substrings case-insensitively", () => {
    expect(genreIsBlocked(["Lo-Fi Beats"])).toBe(true);
    expect(genreIsBlocked(["rock", "glam rock"])).toBe(false);
  });
});

describe("applyDiversityCaps", () => {
  const cand = (album: string, artist: string): Candidate => ({
    ...trackToCandidate(track())!,
    albumId: album,
    artistIds: [artist],
  });

  it("caps per album and per primary artist", () => {
    const input = [
      cand("A", "x"), cand("A", "x"), cand("A", "x"),
      cand("B", "x"), cand("C", "y"),
    ];
    const out = applyDiversityCaps(input, 2, 3);
    expect(out.filter((c) => c.albumId === "A")).toHaveLength(2);
    expect(out.filter((c) => c.artistIds[0] === "x")).toHaveLength(3);
    expect(out).toHaveLength(4);
  });
});

describe("shuffleInPlace", () => {
  it("is a permutation", () => {
    const xs = [1, 2, 3, 4, 5];
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    expect([...shuffleInPlace([...xs], rnd)].sort()).toEqual(xs);
  });
});

describe("toCandidates / dedupeEarliest", () => {
  it("can skip the text filter for curated sources", () => {
    const sleepy = track({ name: "Rain Sounds for Sleep" });
    expect(toCandidates([sleepy])).toHaveLength(0);
    expect(toCandidates([sleepy], { textFilter: false })).toHaveLength(1);
  });

  it("keeps the earliest year per track id, in first-seen order", () => {
    const a = trackToCandidate(track({ id: "a", date: "2011" }))!;
    const b = trackToCandidate(track({ id: "b", date: "1990" }))!;
    const aOld = trackToCandidate(track({ id: "a", date: "1975" }))!;
    const out = dedupeEarliest([a, b, aOld]);
    expect(out.map((c) => [c.card.trackId, c.card.year])).toEqual([
      ["a", 1975],
      ["b", 1990],
    ]);
  });
});
