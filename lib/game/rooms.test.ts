import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import { applyWith, casUpdate, type CasIO } from "./rooms";
import { card, deckOf } from "./fixtures.test-util";
import { commitAndNext, computeReveal, lockPlacement, startGame, submitChallenge } from "./actions";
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
      if (v !== version) return null;
      state = structuredClone(next);
      version++;
      return version;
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
    const missing: CasIO<number> = { read: async () => null, write: async () => 1 };
    expect(await casUpdate(missing, join("a"), 6, noPause)).toBeNull();
    const busy: CasIO<number> = {
      read: async () => ({ state: lobby([], []), version: 1 }),
      write: async () => null,
    };
    await expect(casUpdate(busy, join("a"), 3, noPause)).rejects.toThrow(/busy/);
  });

  it("returns the new version, or the row as read when there's nothing to do", async () => {
    const row = fakeRow(lobby([], []));
    const first = await casUpdate(row.io, join("a"), 6, noPause);
    expect(first?.version).toBe(2);
    const again = await casUpdate(row.io, join("a"), 6, noPause); // already joined
    expect(again?.version).toBe(2);
    expect(again?.state.players.map((p) => p.id)).toEqual(["a"]);
  });
});

// The game-night bug: a phone missed the updates for a whole round and still
// showed it as open for challenges. Its challenge used to write that stale
// copy of the game over the room — rewinding the reveal and the next turn —
// and then steal. Now it's applied to the fresh row, for the round it showed.
describe("a challenge from a phone that missed the reveal", () => {
  const cards = [card("s1", 1970), card("s2", 1980), card("m1", 1990), card("m2", 2000)];
  const deck = deckOf(cards);
  const challengeFor = (token: string, who: string, index: number) => (g: GameState) =>
    g.round?.token === token ? submitChallenge(g, who, index) : null;

  function playedOn() {
    let g = startGame(lobby(["a", "b"], cards), deck);
    const active = g.round!.activePlayerId;
    const other = active === "a" ? "b" : "a";
    g = lockPlacement(g, active, 1, null);
    const stale = structuredClone(g); // what the phone still shows: challenging
    return { g, stale, active, other, token: g.round!.token };
  }

  it("is too late once the round was revealed and moved on — and changes nothing", async () => {
    const { g, stale, other, token } = playedOn();
    const advanced = commitAndNext(computeReveal(g, deck), token);
    const row = fakeRow(advanced);
    const before = structuredClone(row.state);
    const { applied } = await applyWith(row.io, challengeFor(stale.round!.token, other, 0), 6, noPause);
    expect(applied).toBe(false);
    expect(row.state).toEqual(before); // no rewind
  });

  it("is too late right after the reveal (same round, phase moved on)", async () => {
    const { g, other, token } = playedOn();
    const row = fakeRow(computeReveal(g, deck));
    const { applied } = await applyWith(row.io, challengeFor(token, other, 0), 6, noPause);
    expect(applied).toBe(false);
  });

  it("still works while the round is open", async () => {
    const { g, other, token } = playedOn();
    const row = fakeRow(g);
    const { applied } = await applyWith(row.io, challengeFor(token, other, 0), 6, noPause);
    expect(applied).toBe(true);
    expect(row.state.round!.challenges.map((c) => c.playerId)).toEqual([other]);
  });
});

describe("commitAndNext with a round token", () => {
  it("a repeated Next only advances once", () => {
    const cards = [card("s1", 1970), card("s2", 1980), card("m1", 1990), card("m2", 2000)];
    const deck = deckOf(cards);
    let g = startGame(lobby(["a", "b"], cards), deck);
    const token = g.round!.token;
    g = computeReveal(lockPlacement(g, g.round!.activePlayerId, 0, null), deck);
    const once = commitAndNext(g, token);
    expect(commitAndNext(once, token)).toBe(once); // second tap: no-op
    expect(once.turnPointer).not.toBe(g.turnPointer);
  });
});

