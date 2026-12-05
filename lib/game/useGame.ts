"use client";
import { useEffect, useState } from "react";
import { loadGame, subscribeGame } from "./rooms";
import type { GameState } from "./types";

// Subscribe to a room and keep the latest GameState in React state.
export function useGame(code: string | null): GameState | null {
  const [state, setState] = useState<GameState | null>(null);
  useEffect(() => {
    if (!code) return;
    let active = true;
    let echoes = 0;
    // Load (or re-load) the row; a result overtaken by an echo is dropped.
    const refresh = () => {
      const seen = echoes;
      loadGame(code)
        .then((s) => {
          if (active && s && echoes === seen) setState(s);
        })
        .catch(() => {
          /* offline: the next wake-up or echo will catch up */
        });
    };
    refresh();
    const unsub = subscribeGame(code, (s) => {
      if (!active) return;
      echoes++;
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
      unsub();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [code]);
  return state;
}

// Read a query param on the client without tripping Next's prerender rules.
export function useQueryParam(key: string): string | null {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    setValue(new URLSearchParams(window.location.search).get(key));
  }, [key]);
  return value;
}
