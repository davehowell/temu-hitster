import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotifyTrack } from "./candidate";
import { SpotifyApiError } from "./errors";

vi.mock("./api", () => ({
  topTracks: vi.fn(),
  savedTracks: vi.fn(),
  recentlyPlayed: vi.fn(),
  topArtists: vi.fn(),
  artistTopTracks: vi.fn(),
  searchArtistTracks: vi.fn(),
  fetchArtistGenres: vi.fn(),
}));

import * as api from "./api";
import { buildDeck } from "./deck";

const m = vi.mocked(api);

function t(id: string, artistId: string, year: number): SpotifyTrack {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    artists: [{ id: artistId, name: `Artist ${artistId}` }],
    album: {
      id: `alb-${id}`,
      name: `Album ${id}`,
      release_date: `${year}-01-01`,
      album_type: "album",
      images: [],
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  m.topTracks.mockResolvedValue([t("top1", "x", 1999)]);
  m.savedTracks.mockResolvedValue([]);
  m.recentlyPlayed.mockResolvedValue([]);
  m.topArtists.mockResolvedValue([
    { id: "a1", name: "One" },
    { id: "a2", name: "Two" },
  ]);
  m.fetchArtistGenres.mockResolvedValue(new Map());
});

describe("buildDeck on a Development Mode app", () => {
  it("falls back to search once artist top-tracks is unavailable", async () => {
    m.artistTopTracks.mockRejectedValue(
      new SpotifyApiError(403, "/artists/a1/top-tracks?market=US", ""),
    );
    m.searchArtistTracks.mockImplementation(async (a) => [t(`s-${a.id}`, a.id, 1985)]);

    const deck = await buildDeck();

    expect(m.artistTopTracks).toHaveBeenCalledTimes(1); // not once per artist
    expect(m.searchArtistTracks).toHaveBeenCalledTimes(2);
    expect(deck.map((c) => c.trackId).sort()).toEqual(["s-a1", "s-a2", "top1"]);
  });

  it("keeps using top-tracks when it works", async () => {
    m.artistTopTracks.mockImplementation(async (id) => [t(`tt-${id}`, id, 1977)]);

    const deck = await buildDeck();

    expect(m.searchArtistTracks).not.toHaveBeenCalled();
    expect(deck.map((c) => c.trackId).sort()).toEqual(["top1", "tt-a1", "tt-a2"]);
  });

  it("treats a lone 404 as one odd artist, not a removed endpoint", async () => {
    m.topArtists.mockResolvedValue([
      { id: "a1", name: "One" },
      { id: "a2", name: "Two" },
      { id: "a3", name: "Three" },
    ]);
    m.artistTopTracks
      .mockRejectedValueOnce(new SpotifyApiError(404, "/artists/a1/top-tracks", ""))
      .mockResolvedValueOnce([t("tt-a2", "a2", 1977)])
      .mockResolvedValueOnce([t("tt-a3", "a3", 1978)]);
    m.searchArtistTracks.mockImplementation(async (a) => [t(`s-${a.id}`, a.id, 1985)]);

    const deck = await buildDeck();

    expect(m.artistTopTracks).toHaveBeenCalledTimes(3);
    expect(m.searchArtistTracks).toHaveBeenCalledTimes(1); // just for a1
    expect(deck.map((c) => c.trackId).sort()).toEqual(["s-a1", "top1", "tt-a2", "tt-a3"]);
  });

  it("doesn't switch to search on a transient failure", async () => {
    m.artistTopTracks
      .mockRejectedValueOnce(new SpotifyApiError(500, "/artists/a1/top-tracks", ""))
      .mockResolvedValueOnce([t("tt-a2", "a2", 1977)]);

    const deck = await buildDeck();

    expect(m.searchArtistTracks).not.toHaveBeenCalled();
    expect(deck.map((c) => c.trackId).sort()).toEqual(["top1", "tt-a2"]);
  });
});
