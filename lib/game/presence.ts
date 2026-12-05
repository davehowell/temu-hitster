"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

// Who has a room open right now (Supabase Realtime presence). Each device
// announces its player id; a phone that sleeps, loses signal or closes the
// page drops out after a short while, and comes back when it reconnects.
// River mode waits for connected players only, so a dead phone doesn't stall
// every round. Returns null until the first snapshot arrives, so callers can
// tell "nobody's here" from "don't know yet".
export function useRoomPresence(code: string | null, myId: string | null): Set<string> | null {
  const [online, setOnline] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!code || !myId) return;
    const channel = supabase.channel(`presence:${code}`, {
      config: { presence: { key: myId } },
    });
    channel
      .on("presence", { event: "sync" }, () => {
        setOnline(new Set(Object.keys(channel.presenceState())));
      })
      .subscribe((status) => {
        // Also on every re-join after a dropped connection.
        if (status === "SUBSCRIBED") channel.track({ at: Date.now() }).catch(() => {});
      });
    return () => {
      setOnline(null);
      supabase.removeChannel(channel);
    };
  }, [code, myId]);
  return online;
}
