"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadGame, subscribeGame } from "./rooms";
import type { GameState } from "./types";

// Subscribe to a room and keep the latest GameState in React state.
// `refresh` re-reads the row (e.g. when a write says the view is stale).
export function useGame(code: string | null): {
  game: GameState | null;
  refresh: () => void;
} {
  const [state, setState] = useState<GameState | null>(null);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    if (!code) return;
    let active = true;
    let generation = 0; // bumps on every echo and every load request
    // Load (or re-load) the row; a result overtaken by an echo or by a later
    // load is dropped.
    const refresh = () => {
      const seen = ++generation;
      loadGame(code)
        .then((s) => {
          if (active && s && generation === seen) setState(s);
        })
        .catch(() => {
          /* offline: the next wake-up or echo will catch up */
        });
    };
    refresh();
    reload.current = refresh;
    const unsub = subscribeGame(code, (s) => {
      if (!active) return;
      generation++;
      setState(s);
    });
    // A phone that slept (or dropped off the network) may have missed echoes.
    const onWake = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    return () => {
      active = false;
      reload.current = () => {};
      unsub();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [code]);
  const refresh = useCallback(() => reload.current(), []);
  return { game: state, refresh };
}

// Read a query param on the client without tripping Next's prerender rules.
export function useQueryParam(key: string): string | null {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    setValue(new URLSearchParams(window.location.search).get(key));
  }, [key]);
  return value;
}
