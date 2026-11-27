import { describe, expect, it, vi } from "vitest";
import type { Candidate } from "./candidate";
import { finishDeck } from "./deck";

describe("finishDeck with original years", () => {
  function cand(id: string, title: string, year: number, extra: Partial<Candidate> = {}): Candidate {
    return {
      card: { token: id, trackId: id, uri: `spotify:track:${id}`, title, artists: "A", year },
      artistIds: [`artist-${id}`],
      albumId: `alb-${id}`,
      albumName: "Album",
      albumType: "album",
      isrc: `ISRC${id.padStart(8, "0")}`.slice(0, 12).toUpperCase(),
      ...extra,
    };
  }

  it("drops alt versions, corrects years, and drops unconfirmed reissues", async () => {
    const remaster = cand("r", "Bohemian Rhapsody - Remastered 2011", 2011);
    const unconfirmed = cand("u", "Other Song - Remastered", 2015);
    const live = cand("l", "Song (Live)", 2005);
    const plain = cand("p", "Plain", 1999);
    const lookupYears = vi.fn(async () => ({
      years: new Map([[remaster.isrc!, 1975]]),
      answered: new Set([remaster.isrc!, unconfirmed.isrc!, plain.isrc!]),
    }));
    const deck = await finishDeck([remaster, unconfirmed, live, plain], {
      originalYear: true,
      genreFilter: false,
      lookupYears,
    });
    const byId = Object.fromEntries(deck.map((c) => [c.trackId, c.year]));
    expect(byId).toEqual({ r: 1975, p: 1999 });
  });

  it("is a no-op when the option is off", async () => {
    const live = cand("l", "Song (Live)", 2005);
    const lookupYears = vi.fn();
    const deck = await finishDeck([live], { originalYear: false, genreFilter: false, lookupYears });
    expect(deck).toHaveLength(1);
    expect(lookupYears).not.toHaveBeenCalled();
  });
});

describe("finishDeck dropAlt", () => {
  it("keeps live/remix versions when dropAlt is false (hand-picked playlists)", async () => {
    const live: Candidate = {
      card: { token: "l", trackId: "l", uri: "spotify:track:l", title: "Song (Live)", artists: "A", year: 2005 },
      artistIds: ["a"], albumId: "al", albumName: "Album", albumType: "album", isrc: "ISRC0000000L",
    };
    const lookupYears = vi.fn(async () => ({ years: new Map<string, number>(), answered: new Set<string>() }));
    const deck = await finishDeck([live], { originalYear: true, dropAlt: false, genreFilter: false, lookupYears });
    expect(deck).toHaveLength(1);
  });
});
