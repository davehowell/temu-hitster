"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadGame, saveGame, subscribeGame } from "./rooms";
import type { GameState } from "./types";

// The host's view of a room. Unlike useGame, `save` applies the new state
// locally *before* the network write, and `current()` always returns the
// latest state — so back-to-back host actions never build on a stale snapshot
// while waiting for the realtime echo.
export function useHostGame(code: string | null): {
  game: GameState | null;
  save: (next: GameState) => Promise<void>;
  current: () => GameState | null;
} {
  const [game, setGame] = useState<GameState | null>(null);
  const latest = useRef<GameState | null>(null);

  useEffect(() => {
    if (!code) return;
    let active = true;
    const apply = (s: GameState) => {
      if (!active) return;
      latest.current = s;
      setGame(s);
    };
    loadGame(code).then((s) => {
      if (s) apply(s);
    });
    const unsub = subscribeGame(code, apply);
    return () => {
      active = false;
      unsub();
    };
  }, [code]);

  const save = useCallback(async (next: GameState) => {
    latest.current = next;
    setGame(next);
    await saveGame(next);
  }, []);

  const current = useCallback(() => latest.current, []);

  return { game, save, current };
}
