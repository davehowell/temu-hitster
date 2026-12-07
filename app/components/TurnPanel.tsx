"use client";
// The interactive part of a player's turn: placing the mystery card on your
// own timeline, or challenging someone else's placement. Shared by /play and
// (when the host also plays) the host screen. It only reports intent — the
// parent applies the game transition and persists it.
//
// Render with key={round.token} so the local selection resets every round.
import { useState } from "react";
import { Button, Panel, PlacementPreview, Timeline } from "@/app/components/ui";
import { YearPicker, useYearGuess } from "@/app/components/YearGuess";
import { playerById, turnMode } from "@/lib/game/logic";
import { exactYearOn } from "@/lib/game/exactYear";
import type { GameState, Round } from "@/lib/game/types";

export interface TitleArtistBet {
  title: string;
  artist: string;
}

// What locking in reports: the gap, an optional title/artist bet, and the
// exact year (null = none given).
export interface Placement {
  index: number;
  bet: TitleArtistBet | null;
  year: number | null;
}

export function TurnPanel({
  game,
  myId,
  onLock,
  onChallenge,
}: {
  game: GameState;
  myId: string;
  onLock: (placement: Placement) => Promise<void>;
  onChallenge: (index: number) => Promise<void>;
}) {
  const [betting, setBetting] = useState(false);
  const [guessTitle, setGuessTitle] = useState("");
  const [guessArtist, setGuessArtist] = useState("");
  const [challengeGap, setChallengeGap] = useState<number | null>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [busy, setBusy] = useState(false); // a write is in flight: no double taps

  const mode = turnMode(game, myId);
  const me = playerById(game, myId);
  const guess = useYearGuess(game, me?.timeline ?? []); // the gap, and an exact year
  const selectedGap = guess.gap;
  const round = game.round;
  if (!mode || !me || !round) return null;
  const active = playerById(game, round.activePlayerId);

  async function lockIn() {
    if (selectedGap === null) return;
    const bet = betting ? { title: guessTitle, artist: guessArtist } : null;
    setBusy(true);
    try {
      await onLock({ index: selectedGap, bet, year: guess.year });
    } catch {
      /* the parent reports the error */
    } finally {
      setBusy(false);
    }
  }

  async function challenge() {
    if (challengeGap === null) return;
    setBusy(true);
    try {
      await onChallenge(challengeGap);
      setChallengeOpen(false);
      setChallengeGap(null);
    } catch {
      /* the parent reports the error */
    } finally {
      setBusy(false);
    }
  }

  if (mode === "place") {
    return (
      <Panel className="space-y-4">
        <div className="text-center">
          <div className="text-lg font-bold">Your turn!</div>
          <p className="text-sm text-white/60">
            Listen to the song, then tap the gap where you think it belongs by year.
          </p>
        </div>
        <Timeline
          cards={me.timeline}
          placing
          selectedIndex={selectedGap}
          onSelectGap={guess.pick}
        />
        {exactYearOn(game) && selectedGap !== null && (
          <YearPicker
            timeline={me.timeline}
            gap={selectedGap}
            year={guess.year}
            onYear={guess.setYear}
            open={guess.open}
            onOpen={guess.setOpen}
            required={guess.required}
          />
        )}
        <div className="space-y-2 rounded-lg bg-white/5 p-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={betting}
              onChange={(e) => setBetting(e.target.checked)}
            />
            Know it? Name the title + artist for a bonus 🪙 (free — no penalty)
          </label>
          {betting && (
            <div className="grid grid-cols-2 gap-2">
              <input
                value={guessTitle}
                onChange={(e) => setGuessTitle(e.target.value)}
                placeholder="Song title"
                className="rounded bg-white/10 px-3 py-2 text-sm outline-none"
              />
              <input
                value={guessArtist}
                onChange={(e) => setGuessArtist(e.target.value)}
                placeholder="Artist"
                className="rounded bg-white/10 px-3 py-2 text-sm outline-none"
              />
            </div>
          )}
        </div>
        <Button className="w-full" disabled={selectedGap === null || busy} onClick={lockIn}>
          {selectedGap === null ? "Pick a spot" : "Lock it in"}
        </Button>
      </Panel>
    );
  }

  return (
    <Panel className="space-y-3">
      <div className="text-center">
        <div className="font-bold">
          Think <span style={{ color: active?.color }}>{active?.name}</span> is wrong?
        </div>
        <p className="text-sm text-white/60">
          Spend a token to steal: place the song on <em>your</em> timeline. If
          they&apos;re wrong and you&apos;re right, the card&apos;s yours.
        </p>
      </div>
      {round.proposedIndex !== null && active && (
        <div className="space-y-1">
          <div className="text-center text-xs text-white/50">
            {active.name} placed it here{guessedYear(round)}:
          </div>
          <PlacementPreview cards={active.timeline} index={round.proposedIndex} />
        </div>
      )}
      {challengeOpen ? (
        <>
          <Timeline
            cards={me.timeline}
            placing
            selectedIndex={challengeGap}
            onSelectGap={setChallengeGap}
          />
          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="flex-1"
              onClick={() => {
                setChallengeOpen(false);
                setChallengeGap(null);
              }}
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={challengeGap === null || busy}
              onClick={challenge}
            >
              Steal (−1🪙)
            </Button>
          </div>
        </>
      ) : (
        <Button className="w-full" variant="ghost" onClick={() => setChallengeOpen(true)}>
          Challenge ({me.tokens}🪙)
        </Button>
      )}
    </Panel>
  );
}

// ", saying 1984" when the active player named a year (exact year mode).
export function guessedYear(round: Round): string {
  return typeof round.guessYear === "number" ? `, saying ${round.guessYear}` : "";
}
