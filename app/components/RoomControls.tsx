"use client";
// Room controls (FEATURE_ROOM_CONTROLS): leave, remove, end game, and who's
// online. Each destructive action asks inline first (no browser dialogs).
import { useState, type ReactNode } from "react";
import { Button } from "@/app/components/ui";

// What the host screens get when room controls are on.
export interface RoomControlsProps {
  online: Set<string> | null; // who has the game open
  onRemove: (playerId: string) => Promise<unknown> | void;
  onEnd: () => Promise<unknown> | void;
  onSkip: () => Promise<unknown> | void; // classic: skip the active player's turn
}

// A small action that turns into "Sure? [confirm] [cancel]" before it runs.
export function ConfirmAction({
  label,
  question,
  confirmLabel,
  onConfirm,
  className = "text-xs text-white/40 underline",
}: {
  label: ReactNode;
  question: string;
  confirmLabel: string;
  onConfirm: () => Promise<unknown> | void;
  className?: string;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) {
    return (
      <button onClick={() => setAsking(true)} className={className}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <span className="text-white/70">{question}</span>
      <Button
        variant="danger"
        className="px-3 py-1 text-xs"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {confirmLabel}
      </Button>
      <button className="text-white/50 underline" onClick={() => setAsking(false)}>
        cancel
      </button>
    </span>
  );
}

// Green when the player has the game open, grey when their phone dropped off;
// nothing while it isn't known yet.
export function OnlineDot({ online, id }: { online: Set<string> | null; id: string }) {
  if (!online) return null;
  const on = online.has(id);
  return (
    <span
      title={on ? "online" : "offline"}
      className={`inline-block h-2 w-2 rounded-full ${on ? "bg-accent" : "bg-white/20"}`}
    />
  );
}

export function RemovePlayer({ name, onRemove }: { name: string; onRemove: () => Promise<unknown> | void }) {
  return (
    <ConfirmAction
      label="remove"
      question={`Remove ${name}?`}
      confirmLabel="Remove"
      onConfirm={onRemove}
    />
  );
}

export function EndGame({ onEnd }: { onEnd: () => Promise<unknown> | void }) {
  return (
    <ConfirmAction
      label="end game"
      question="End the game for everyone?"
      confirmLabel="End game"
      onConfirm={onEnd}
    />
  );
}
