"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadGameRow, loadGameVersion, subscribeGame } from "./rooms";
import { RoomFeed, type FeedIO } from "./roomFeed";
import type { GameState } from "./types";

export function roomFeedIO(code: string): FeedIO {
  return {
    load: () => loadGameRow(code),
    loadVersion: () => loadGameVersion(code),
    subscribe: (onChange) => subscribeGame(code, onChange),
  };
}

// Subscribe to a room and keep the latest GameState in React state. The view
// only moves forward and catches up on its own (see RoomFeed). `offer` shows a
// state this device just wrote (with its version) without waiting for the
// echo; `refresh` checks the server now.
export function useGame(code: string | null): {
  game: GameState | null;
  offer: (state: GameState, version: string) => void;
  refresh: () => void;
} {
  const [view, setView] = useState<{ code: string; state: GameState } | null>(null);
  const feed = useRef<{ code: string; feed: RoomFeed } | null>(null);
  useEffect(() => {
    if (!code) return;
    const f = new RoomFeed(roomFeedIO(code), (state) => setView({ code, state }));
    const entry = { code, feed: f };
    feed.current = entry;
    const stop = f.start();
    return () => {
      stop();
      if (feed.current === entry) feed.current = null;
    };
  }, [code]);
  // Only for this room: a write to a room we've since left must not land here.
  const offer = useCallback((state: GameState, version: string) => {
    if (feed.current && state.code === feed.current.code) feed.current.feed.offer(state, version);
  }, []);
  const refresh = useCallback(() => {
    void feed.current?.feed.poll();
  }, []);
  return { game: view && view.code === code ? view.state : null, offer, refresh };
}

// Read a query param on the client without tripping Next's prerender rules.
export function useQueryParam(key: string): string | null {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    setValue(new URLSearchParams(window.location.search).get(key));
  }, [key]);
  return value;
}
