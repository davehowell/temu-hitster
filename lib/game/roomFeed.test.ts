import { describe, expect, it } from "vitest";
import { RoomFeed, parseVersion, type FeedIO } from "./roomFeed";
import { lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

describe("parseVersion", () => {
  it("orders writes within the same millisecond", () => {
    expect(parseVersion("2026-12-05T12:36:11.056147+00:00")).toBeLessThan(
      parseVersion("2026-12-05T12:36:11.056148+00:00"),
    );
  });

  it("handles trimmed fractions, no fraction, Z, a space and other offsets", () => {
    const base = parseVersion("2026-12-05T12:36:11.5+00:00");
    expect(parseVersion("2026-12-05T12:36:11.500000Z")).toBe(base);
    expect(parseVersion("2026-12-05 12:36:11.5+00")).toBe(base);
    expect(parseVersion("2026-12-05T23:36:11.5+11:00")).toBe(base);
    expect(parseVersion("2026-12-05T12:36:11+00:00")).toBeLessThan(base);
    expect(parseVersion("2026-12-05T12:36:11.000001+00:00")).toBeGreaterThan(
      parseVersion("2026-12-05T12:36:11+00:00"),
    );
  });

  it("is NaN for anything else", () => {
    expect(parseVersion(undefined)).toBeNaN();
    expect(parseVersion("yesterday")).toBeNaN();
  });
});

const at = (n: number) => `2026-12-05T12:00:00.${String(n).padStart(6, "0")}+00:00`;
const turn = (n: number): GameState => ({ ...lobby(["a"], []), turnPointer: n });
const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeServer(initial: { state: GameState; version: string } | null) {
  let row = initial;
  let echo: ((s: GameState, v?: string) => void) | null = null;
  const calls = { load: 0, version: 0 };
  let holdVersion: ((v: string | null) => void) | null = null;
  const io: FeedIO = {
    async load() {
      calls.load++;
      return row;
    },
    loadVersion() {
      calls.version++;
      if (holdVersion === null && (io as { hold?: boolean }).hold) {
        return new Promise((r) => (holdVersion = r));
      }
      return Promise.resolve(row?.version ?? null);
    },
    subscribe(cb) {
      echo = cb;
      return () => (echo = null);
    },
  };
  return {
    io,
    calls,
    set(state: GameState, version: string) {
      row = { state, version };
    },
    echo: (s: GameState, v?: string) => echo?.(s, v),
    hold: () => ((io as { hold?: boolean }).hold = true),
    release: (v: string | null) => {
      (io as { hold?: boolean }).hold = false;
      holdVersion?.(v);
      holdVersion = null;
    },
  };
}

function setup(initial = { state: turn(1), version: at(1) }) {
  const server = fakeServer(initial);
  const seen: GameState[] = [];
  const feed = new RoomFeed(server.io, (s) => seen.push(s), 0);
  const stop = feed.start();
  return { server, seen, feed, stop };
}

describe("RoomFeed", () => {
  it("loads the room on start", async () => {
    const { seen } = setup();
    await flush();
    expect(seen.map((s) => s.turnPointer)).toEqual([1]);
  });

  it("only ever moves forward", async () => {
    const { feed, seen, server } = setup();
    await flush();
    server.echo(turn(3), at(3));
    feed.offer(turn(2), at(2)); // e.g. our own write's result, overtaken by an echo
    server.echo(turn(3), at(3)); // a duplicate
    feed.offer(turn(9), undefined); // no version: can't be ordered, ignored
    expect(seen.map((s) => s.turnPointer)).toEqual([1, 3]);
  });

  it("a poll fetches the full row only when the version moved", async () => {
    const { feed, seen, server } = setup();
    await flush();
    await feed.poll();
    expect(server.calls.load).toBe(1); // only the initial load
    server.set(turn(4), at(4)); // a change whose echo this phone missed
    await feed.poll();
    expect(server.calls.load).toBe(2);
    expect(seen.map((s) => s.turnPointer)).toEqual([1, 4]);
  });

  it("runs one poll at a time", async () => {
    const { feed, server } = setup();
    await flush();
    server.hold();
    const first = feed.poll();
    await feed.poll(); // skipped: one is already running
    server.release(at(1));
    await first;
    expect(server.calls.version).toBe(2); // the initial check and the held one
  });

  it("stops applying after stop()", async () => {
    const { feed, seen, server, stop } = setup();
    await flush();
    stop();
    server.echo(turn(5), at(5));
    feed.offer(turn(6), at(6));
    expect(seen.map((s) => s.turnPointer)).toEqual([1]);
  });
});
