import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotifyTrack } from "./candidate";
import { SpotifyApiError } from "./errors";

vi.mock("./auth", () => ({ getAccessToken: vi.fn(async () => "token") }));

import { entryTrack, myPlaylists, parsePlaylistId, playlistTracks } from "./api";
import { buildDeckFromPlaylist } from "./deck";

function t(id: string, year: number, extra: Partial<SpotifyTrack> = {}): SpotifyTrack {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    artists: [{ id: "a", name: "A" }],
    album: { id: `al-${id}`, name: "Album", release_date: `${year}`, album_type: "album", images: [] },
    ...extra,
  };
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("parsePlaylistId", () => {
  const id = "37i9dQZF1DXcBWIGoYBM5M";
  it.each([
    [`https://open.spotify.com/playlist/${id}?si=abc123`, id],
    [`https://open.spotify.com/intl-de/playlist/${id}`, id],
    [`spotify:playlist:${id}`, id],
    [`  ${id}  `, id],
    [`https://open.spotify.com/intl-en-us/playlist/${id}`, id],
    [`https://OPEN.SPOTIFY.COM/embed/playlist/${id}?utm=x`, id],
    [`https://open.spotify.com/playlist/${id}extra`, null],
    ["https://open.spotify.com/album/37i9dQZF1DXcBWIGoYBM5M", null],
    ["hello", null],
  ])("%s", (input, want) => {
    expect(parsePlaylistId(input)).toBe(want);
  });
});

describe("entryTrack", () => {
  it("reads the new `item` key and the old `track` key", () => {
    expect(entryTrack({ item: t("n", 2000) })?.id).toBe("n");
    expect(entryTrack({ track: t("o", 2000) })?.id).toBe("o");
    expect(entryTrack({ is_local: true, track: t("l", 2000) })).toBeNull();
    expect(entryTrack(null)).toBeNull();
  });
});

describe("playlistTracks", () => {
  it("pages through /items", async () => {
    fetchMock
      .mockResolvedValueOnce(respond({ items: [{ item: t("1", 1990) }], total: 2, next: "more" }))
      .mockResolvedValueOnce(respond({ items: [{ item: t("2", 1991) }], total: 2, next: null }));
    const out = await playlistTracks("pl");
    expect(out.map((x) => x.id)).toEqual(["1", "2"]);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/playlists/pl/items?limit=50&offset=0");
    expect(String(fetchMock.mock.calls[1][0])).toContain("offset=50");
  });

  it("falls back to /tracks when /items is unknown (grandfathered apps)", async () => {
    fetchMock
      .mockResolvedValueOnce(respond({ error: "nope" }, 404))
      .mockResolvedValueOnce(respond({ items: [{ track: t("1", 1990) }], next: null }));
    const out = await playlistTracks("pl");
    expect(out.map((x) => x.id)).toEqual(["1"]);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/playlists/pl/tracks?");
  });

  it("surfaces a 403 for someone else's playlist", async () => {
    fetchMock.mockResolvedValueOnce(respond({ error: "forbidden" }, 403));
    await expect(playlistTracks("pl")).rejects.toBeInstanceOf(SpotifyApiError);
  });
});

describe("myPlaylists", () => {
  it("maps both the new `items` and old `tracks` totals", async () => {
    fetchMock.mockResolvedValueOnce(
      respond({
        items: [
          { id: "p1", name: "Mine", owner: { id: "dave" }, items: { total: 12 }, images: [] },
          { id: "p2", name: "Old", owner: { id: "x" }, collaborative: true, tracks: { total: 3 } },
          null,
        ],
        next: null,
      }),
    );
    const out = await myPlaylists();
    expect(out).toEqual([
      { id: "p1", name: "Mine", ownerId: "dave", collaborative: false, total: 12, image: undefined },
      { id: "p2", name: "Old", ownerId: "x", collaborative: true, total: 3, image: undefined },
    ]);
  });
});

describe("buildDeckFromPlaylist", () => {
  it("keeps the host's picks (no text filter), dedupes, skips unusable entries", async () => {
    fetchMock.mockResolvedValueOnce(
      respond({
        items: [
          { item: t("1", 1990) },
          { item: t("1", 1990) }, // duplicate
          { item: t("2", 1985, { name: "Rain Sounds for Sleep" }) }, // kept: host chose it
          { item: { ...t("3", 2000), type: "episode" } }, // podcast: skipped
          { is_local: true, track: t("4", 2001) }, // local file: skipped
        ],
        total: 5,
        next: null,
      }),
    );
    const { deck, total } = await buildDeckFromPlaylist("pl");
    expect(total).toBe(5); // the playlist's own count, incl. what we skip
    expect(deck.map((c) => c.trackId).sort()).toEqual(["1", "2"]);
  });
});
