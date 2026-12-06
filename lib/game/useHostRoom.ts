"use client";
import { useCallback, useEffect, useRef } from "react";
import { applyToGame } from "./rooms";
import { canonical } from "./hostSync";
import { soloIO } from "./localGame";
import { useGame } from "./useGame";
import { useHostGame } from "./useHostGame";
import { createWriteQueue } from "./writeQueue";
import type { GameState } from "./types";

export interface HostApplied {
  state: GameState | null; // the game after the move (or as it stands)
  applied: boolean; // false: nothing to do on the latest state (a stale tap)
}

// The host's one way to change the game: `apply(fn)` runs a transition on the
// latest state. `fn` returns the next state, or null for "nothing to do".
// - Rooms: compare-and-swap on the server row, one write at a time (a write
//   queued behind one that failed is skipped). The result shows at once; the
//   feed keeps the view current otherwise. Nothing optimistic can hide a
//   player's move that landed meanwhile.
// - Solo: the game lives on this device (HostSync + localStorage).
export function useHostRoom(
  code: string | null,
  solo: boolean,
): {
  game: GameState | null;
  apply: (fn: (g: GameState) => GameState | null) => Promise<HostApplied>;
  current: () => GameState | null;
  show: (state: GameState, version?: string) => void;
} {
  const local = useHostGame(solo ? code : null, soloIO);
  const room = useGame(solo ? null : code);
  const queue = useRef(createWriteQueue());
  const game = solo ? local.game : room.game;
  const latest = useRef<GameState | null>(null);
  useEffect(() => {
    latest.current = game;
  }, [game]);

  const apply = useCallback(
    async (fn: (g: GameState) => GameState | null): Promise<HostApplied> => {
      if (solo) {
        const g = local.current();
        if (!g) throw new Error("The game isn't loaded yet.");
        const next = fn(g);
        const applied = next !== null && canonical(next) !== canonical(g);
        if (applied) await local.save(next!);
        return { state: applied ? next : g, applied };
      }
      if (!code) throw new Error("The game isn't loaded yet.");
      return queue.current(async () => {
        const { row, applied } = await applyToGame(code, fn);
        if (row) room.offer(row.state, row.version);
        return { state: row?.state ?? null, applied };
      });
    },
    [solo, code, local, room],
  );

  const current = useCallback(
    () => (solo ? local.current() : latest.current),
    [solo, local],
  );

  // Show a state already written elsewhere (e.g. the start, via updateGame).
  const show = useCallback(
    (state: GameState, version?: string) => {
      if (solo) local.adopt(state);
      else if (version) room.offer(state, version);
    },
    [solo, local, room],
  );

  return { game, apply, current, show };
}
