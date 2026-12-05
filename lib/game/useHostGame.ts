"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadGame, saveGame, subscribeGame } from "./rooms";
import { HostSync, type GameIO } from "./hostSync";
import type { GameState } from "./types";

const supabaseIO: GameIO = { load: loadGame, save: saveGame, subscribe: subscribeGame };

// The host's view of a room. Unlike useGame, `save` applies the new state
// locally before the network write, writes go out in order, and `current()`
// always returns the latest state — so back-to-back host actions never build
// on a stale snapshot while waiting for the realtime echo. See HostSync for
// how echoes and failed writes are reconciled.
export function useHostGame(
  code: string | null,
  io: GameIO = supabaseIO,
): {
  game: GameState | null;
  save: (next: GameState) => Promise<void>;
  current: () => GameState | null;
  adopt: (state: GameState) => void;
  refresh: () => void;
} {
  const [view, setView] = useState<{ code: string; state: GameState } | null>(null);
  const sync = useRef<HostSync | null>(null);

  useEffect(() => {
    if (!code) return;
    const s = new HostSync(code, io, (state) => setView({ code, state }));
    sync.current = s;
    const stop = s.start();
    // A host device that slept (or went offline) may have missed echoes.
    const onWake = () => {
      if (document.visibilityState === "visible") s.refresh();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      stop();
      if (sync.current === s) sync.current = null;
      // Forget the old board, so re-opening the same code (e.g. a new solo
      // game, always "SOLO") never flashes the previous one.
      setView(null);
    };
  }, [code, io]);

  const save = useCallback(async (next: GameState) => {
    const s = sync.current;
    if (!s || s.code !== next.code) throw new Error("Not connected to this room.");
    await s.save(next);
  }, []);

  const current = useCallback(() => sync.current?.current() ?? null, []);
  const adopt = useCallback((state: GameState) => sync.current?.adopt(state), []);
  // Re-read the row (dropped if an echo or a later re-read gets there first).
  const refresh = useCallback(() => sync.current?.refresh(), []);

  return {
    game: view && view.code === code ? view.state : null,
    save,
    current,
    adopt,
    refresh,
  };
}
