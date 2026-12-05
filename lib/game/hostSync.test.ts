import { describe, expect, it } from "vitest";
import { HostSync, canonical, type GameIO } from "./hostSync";
import { lobby } from "./fixtures.test-util";
import type { GameState } from "./types";

// A controllable fake server: writes resolve/reject on demand, echoes are
// delivered by the test in whatever order it likes.
function fakeIO(initial: GameState | null) {
  let listener: ((s: GameState) => void) | null = null;
  const writes: { state: GameState; resolve: () => void; reject: (e: Error) => void }[] = [];
  let loadResolve: (s: GameState | null) => void = () => {};
  const loads: ((s: GameState | null) => void)[] = []; // every read, in order
  const io: GameIO = {
    load: () =>
      new Promise((r) => {
        loadResolve = r;
        loads.push(r);
      }),
    save: (state) =>
      new Promise<void>((resolve, reject) => writes.push({ state, resolve, reject })),
    subscribe: (_code, cb) => {
      listener = cb;
      return () => (listener = null);
    },
  };
  return {
    io,
    writes,
    loads,
    finishLoad: (s: GameState | null = initial) => loadResolve(s),
    echo: (s: GameState) => listener?.(structuredClone(s)),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function withTurn(g: GameState, n: number): GameState {
  return { ...structuredClone(g), turnPointer: n };
}

function setup() {
  const base = lobby(["a"], []);
  const f = fakeIO(base);
  const seen: GameState[] = [];
  const sync = new HostSync("TEST", f.io, (s) => seen.push(s));
  const stop = sync.start();
  return { base, f, seen, sync, stop };
}

describe("canonical", () => {
  it("ignores object key order", () => {
    expect(canonical({ a: 1, b: { c: 2, d: 3 } })).toBe(canonical({ b: { d: 3, c: 2 }, a: 1 }));
  });
});

describe("HostSync", () => {
  it("applies the initial load", async () => {
    const { f, sync, base } = setup();
    f.finishLoad();
    await flush();
    expect(sync.current()).toEqual(base);
  });

  it("applies a save locally before the write lands", () => {
    const { base, sync } = setup();
    const a = withTurn(base, 1);
    void sync.save(a);
    expect(sync.current()).toBe(a);
  });

  it("ignores a stale echo of an older own write", async () => {
    const { base, f, sync } = setup();
    const a = withTurn(base, 1);
    const b = withTurn(base, 2);
    void sync.save(a);
    void sync.save(b);
    f.echo(a); // A's echo arrives after B was applied locally
    expect(sync.current()?.turnPointer).toBe(2);
    f.echo(b);
    expect(sync.current()?.turnPointer).toBe(2);
  });

  it("sends writes one at a time, in order", async () => {
    const { base, f, sync } = setup();
    const p1 = sync.save(withTurn(base, 1));
    void sync.save(withTurn(base, 2));
    await flush();
    expect(f.writes.map((w) => w.state.turnPointer)).toEqual([1]);
    f.writes[0].resolve();
    await p1;
    await flush();
    expect(f.writes.map((w) => w.state.turnPointer)).toEqual([1, 2]);
  });

  it("applies a player's write that arrives as an echo", () => {
    const { base, f, sync } = setup();
    const fromPlayer = withTurn(base, 7);
    f.echo(fromPlayer);
    expect(sync.current()?.turnPointer).toBe(7);
  });

  it("ends on the server's final state when a player write lands before ours", async () => {
    const { base, f, sync } = setup();
    const ours = withTurn(base, 1);
    void sync.save(ours);
    f.echo(withTurn(base, 9)); // player's write committed first
    expect(sync.current()?.turnPointer).toBe(9);
    f.echo(ours); // then ours overwrote it on the server
    expect(sync.current()?.turnPointer).toBe(1);
  });

  it("rolls back to the last confirmed state when the newest write fails", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    const p = sync.save(withTurn(base, 3));
    await flush();
    f.writes[0].reject(new Error("offline"));
    await expect(p).rejects.toThrow("offline");
    expect(sync.current()).toEqual(base);
  });

  it("keeps a newer local state when an older write fails", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    const p1 = sync.save(withTurn(base, 1));
    void sync.save(withTurn(base, 2));
    await flush();
    f.writes[0].reject(new Error("blip"));
    await expect(p1).rejects.toThrow("blip");
    expect(sync.current()?.turnPointer).toBe(2);
  });

  it("does not let a late initial load overwrite a newer state", async () => {
    const { base, f, sync } = setup();
    void sync.save(withTurn(base, 4));
    f.finishLoad();
    await flush();
    expect(sync.current()?.turnPointer).toBe(4);
  });

  it("stops reporting after it is stopped", () => {
    const { base, f, seen, stop } = setup();
    stop();
    f.echo(withTurn(base, 5));
    expect(seen).toHaveLength(0);
  });
});

describe("HostSync.adopt", () => {
  it("takes a server state without writing it", async () => {
    const { base, f, sync } = setup();
    void sync.save(withTurn(base, 1));
    sync.adopt(withTurn(base, 5));
    expect(sync.current()?.turnPointer).toBe(5);
    // A late echo of the older own write is not "pending" any more → applied as server state.
    f.echo(withTurn(base, 1));
    expect(sync.current()?.turnPointer).toBe(1);
    await flush();
    expect(f.writes).toHaveLength(1); // only the save; adopt wrote nothing
  });
});

describe("HostSync.refresh", () => {
  it("re-reads the row and applies it when nothing happened meanwhile", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    const missed = withTurn(base, 5); // an echo the sleeping device never got
    sync.refresh();
    f.finishLoad(missed);
    await flush();
    expect(sync.current()).toEqual(missed);
  });

  it("drops a re-read overtaken by an echo", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    sync.refresh();
    const newer = withTurn(base, 7);
    f.echo(newer);
    f.finishLoad(withTurn(base, 6)); // read before the echo's write
    await flush();
    expect(sync.current()).toEqual(newer);
  });

  it("does nothing while one of our writes is pending", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    const mine = withTurn(base, 2);
    sync.save(mine).catch(() => {});
    sync.refresh();
    f.finishLoad(withTurn(base, 9));
    await flush();
    expect(sync.current()).toEqual(mine);
  });

  it("applies only the latest of overlapping re-reads", async () => {
    const { base, f, sync } = setup();
    f.finishLoad();
    await flush();
    sync.refresh(); // e.g. visibilitychange...
    sync.refresh(); // ...and online, at the same time
    const [, first, second] = f.loads; // [initial load, refresh 1, refresh 2]
    const newer = withTurn(base, 4);
    second(newer);
    await flush();
    first(withTurn(base, 3)); // the older read comes back last
    await flush();
    expect(sync.current()).toEqual(newer);
  });
});
