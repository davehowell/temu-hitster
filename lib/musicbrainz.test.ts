import { describe, expect, it, vi } from "vitest";
import { lookupFirstReleaseYears, parseRecordingYears } from "./musicbrainz";

// Trimmed from a real response to
// /ws/2/recording?query=isrc:GBUM71029604 OR isrc:GBAYE0601690&fmt=json
const FIXTURE = {
  count: 3,
  recordings: [
    {
      title: "Come Together",
      "first-release-date": "1969-09-26",
      isrcs: ["GBAYE0000944", "GBAYE0601690"],
    },
    {
      title: "Bohemian Rhapsody",
      "first-release-date": "1975-11-21",
      isrcs: ["GBCEE7500015", "GBCEE0100112", "GBUM71029604"],
    },
    {
      title: "Bohemian Rhapsody",
      "first-release-date": "2024-10-29",
      isrcs: ["GBUM71029604"],
    },
  ],
};

describe("parseRecordingYears", () => {
  it("takes the earliest year per requested ISRC", () => {
    const years = parseRecordingYears(FIXTURE, new Set(["GBUM71029604", "GBAYE0601690"]));
    expect(Object.fromEntries(years)).toEqual({ GBUM71029604: 1975, GBAYE0601690: 1969 });
  });

  it("ignores missing or implausible dates and unrequested ISRCs", () => {
    const years = parseRecordingYears(
      {
        recordings: [
          { isrcs: ["AAA111111111"] },
          { "first-release-date": "0001", isrcs: ["AAA111111111"] },
          { "first-release-date": "1980", isrcs: ["BBB222222222"] },
        ],
      },
      new Set(["AAA111111111"]),
    );
    expect(years.size).toBe(0);
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("lookupFirstReleaseYears", () => {
  const sleep = vi.fn(async () => {});

  it("batches 25 ISRCs per request, OR-ed, and spaces requests", async () => {
    const isrcs = Array.from({ length: 30 }, (_, i) => `USAAA${String(i).padStart(7, "0")}`);
    const fetchImpl = vi.fn(async () => jsonResponse({ recordings: [] }));
    await lookupFirstReleaseYears(isrcs, { fetchImpl: fetchImpl as typeof fetch, sleep });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const firstUrl = decodeURIComponent(String((fetchImpl.mock.calls[0] as unknown[])[0]));
    expect(firstUrl.match(/isrc:/g)).toHaveLength(25);
    expect(firstUrl).toContain(" OR ");
    expect(sleep).toHaveBeenCalledWith(1100);
  });

  it("retries when MusicBrainz is busy", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({ error: "The server is currently busy" }))
      .mockResolvedValueOnce(jsonResponse(FIXTURE));
    const { years, answered } = await lookupFirstReleaseYears(["GBUM71029604"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(years.get("GBUM71029604")).toBe(1975);
    expect(answered.has("GBUM71029604")).toBe(true);
  });

  it("marks nothing answered when every request fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { years, answered } = await lookupFirstReleaseYears(["GBUM71029604"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });
    expect(years.size).toBe(0);
    expect(answered.size).toBe(0);
  });

  it("only marks ISRCs answered whose batch succeeded", async () => {
    const isrcs = Array.from({ length: 30 }, (_, i) => `USAAA${String(i).padStart(7, "0")}`);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ count: 0, recordings: [] })) // batch 1 ok
      .mockResolvedValue(jsonResponse({}, 500)); // batch 2 fails
    const { answered } = await lookupFirstReleaseYears(isrcs, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });
    expect(answered.size).toBe(25);
    expect(answered.has(isrcs[29])).toBe(false);
  });

  it("pages through a batch that matches more than 100 recordings", async () => {
    const page1 = { count: 101, recordings: Array.from({ length: 100 }, () => ({ "first-release-date": "2000", isrcs: ["GBUM71029604"] })) };
    const page2 = { count: 101, offset: 100, recordings: [{ "first-release-date": "1975", isrcs: ["GBUM71029604"] }] };
    const fetchImpl = vi.fn().mockResolvedValueOnce(jsonResponse(page1)).mockResolvedValueOnce(jsonResponse(page2));
    const { years, answered } = await lookupFirstReleaseYears(["GBUM71029604"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[1][0])).toContain("offset=100");
    expect(years.get("GBUM71029604")).toBe(1975);
    expect(answered.has("GBUM71029604")).toBe(true);
  });

  it("honours Retry-After when throttled", async () => {
    const throttled = new Response("{}", { status: 503, headers: { "Retry-After": "3" } });
    const fetchImpl = vi.fn().mockResolvedValueOnce(throttled).mockResolvedValueOnce(jsonResponse(FIXTURE));
    const sleepSpy = vi.fn(async () => {});
    await lookupFirstReleaseYears(["GBUM71029604"], { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: sleepSpy });
    expect(sleepSpy).toHaveBeenCalledWith(3000);
  });

  it("skips malformed ISRCs and asks nothing for an empty list", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ recordings: [] }));
    const res = await lookupFirstReleaseYears(["", "not-an-isrc"], {
      fetchImpl: fetchImpl as typeof fetch,
      sleep,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res.answered.size).toBe(0);
  });
});
