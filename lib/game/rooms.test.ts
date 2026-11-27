import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { casUpdate, type CasIO } from "./rooms";
import { lobby } from "./fixtures.test-util";
import { makePlayer } from "./logic";
import type { GameState } from "./types";

// An in-memory row with a version counter, where another client can sneak
// a write in between our read and our write.
function fakeRow(initial: GameState) {
  let state = structuredClone(initial);
  let version = 1;
  let beforeWrite: (() => void) | null = null;
  const io: CasIO<number> = {
    async read() {
      return { state: structuredClone(state), version };
    },
    async write(next, v) {
      beforeWrite?.();
      beforeWrite = null;
      if (v !== version) return false;
      state = structuredClone(next);
      version++;
      return true;
    },
  };
  return {
    io,
    get state() {
      return state;
    },
    otherClientWritesNext(fn: (s: GameState) => void) {
      beforeWrite = () => {
        fn(state);
        version++;
      };
    },
  };
}

const join = (id: string) => (g: GameState) => {
  if (g.players.some((p) => p.id === id)) return null;
  const next = structuredClone(g);
  next.players.push(makePlayer(id, id, false, next.players.length, 2));
  return next;
};
const noPause = async () => {};

describe("casUpdate", () => {
  it("applies the change when nobody else writes", async () => {
    const row = fakeRow(lobby([], []));
    await casUpdate(row.io, join("a"), 6, noPause);
    expect(row.state.players.map((p) => p.id)).toEqual(["a"]);
  });

  it("keeps a player who joined between our read and our write", async () => {
    const row = fakeRow(lobby([], []));
    row.otherClientWritesNext((s) => s.players.push(makePlayer("b", "b", false, 0, 2)));
    await casUpdate(row.io, join("a"), 6, noPause);
    expect(row.state.players.map((p) => p.id)).toEqual(["b", "a"]);
    expect(row.state.players[1].color).not.toBe(row.state.players[0].color);
  });

  it("does nothing when the change is already there", async () => {
    const row = fakeRow(lobby(["a"], []));
    const write = vi.spyOn(row.io, "write");
    await casUpdate(row.io, join("a"), 6, noPause);
    expect(write).not.toHaveBeenCalled();
  });

  it("returns null for a missing room and gives up after repeated conflicts", async () => {
    const missing: CasIO<number> = { read: async () => null, write: async () => true };
    expect(await casUpdate(missing, join("a"), 6, noPause)).toBeNull();
    const busy: CasIO<number> = {
      read: async () => ({ state: lobby([], []), version: 1 }),
      write: async () => false,
    };
    await expect(casUpdate(busy, join("a"), 3, noPause)).rejects.toThrow(/busy/);
  });
});
