"use client";
// Solo mode: the host is the only player and the game lives on this device.
// One screen: play → place → instant reveal → "Next song" (which also starts
// the next track, so Spotify never sits stopped between turns).
import type { ReactNode } from "react";
import { Button, Panel, SongCard, Timeline } from "@/app/components/ui";
import { TurnPanel, type Placement } from "@/app/components/TurnPanel";
import { YearResult } from "@/app/components/YearGuess";
import { exactYearScored, yearPoints } from "@/lib/game/exactYear";
import { YearOverride } from "@/app/components/YearOverride";
import { soloStats } from "@/lib/game/localGame";
import { playerById } from "@/lib/game/logic";
import type { GameState } from "@/lib/game/types";
import { gameTarget } from "@/lib/game/logic";

export function SoloBoard({
  game,
  playing,
  playBusy,
  playError,
  error,
  onPlay,
  onPause,
  onLock,
  onAdjustYear,
  onNext,
  onClose,
  devicePicker,
}: {
  game: GameState;
  playing: boolean;
  playBusy: boolean;
  playError: string | null;
  error: string | null;
  onPlay: () => void;
  onPause: () => void;
  onLock: (token: string, placement: Placement) => Promise<void>;
  onAdjustYear: (year: number) => void;
  onNext: () => void;
  onClose: () => void;
  devicePicker: ReactNode; // shown when playback needs attention
}) {
  const me = playerById(game, game.hostId);
  const scored = exactYearScored(game);

  if (game.status === "finished" || !me) {
    const { turns, hits, misses } = soloStats(game);
    const won = (me?.timeline.length ?? 0) >= gameTarget(game);
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4 text-center">
          <div className="text-5xl">{won ? "🏆" : "🏁"}</div>
          <h1 className="text-3xl font-black">
            {won ? `${gameTarget(game)} cards!` : "Deck finished"}
          </h1>
          <p className="text-white/60">
            {turns} {turns === 1 ? "song" : "songs"} · {hits} right · {misses} wrong
            {scored && ` · ${yearPoints(me)} year points`}
          </p>
          {me && <Timeline cards={me.timeline} />}
          <Button onClick={onClose}>Play again</Button>
        </div>
      </main>
    );
  }

  const round = game.round;
  const reveal = round?.reveal ?? null;

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center justify-between text-sm">
        <span className="font-bold text-accent">Solo</span>
        <span className="text-white/50">
          {me.timeline.length}/{gameTarget(game)} cards · {me.tokens}🪙
          {scored && ` · ${yearPoints(me)} yr pts`}
        </span>
        <button onClick={onClose} className="text-xs text-white/40 underline">
          quit
        </button>
      </div>

      <Panel className="flex flex-col items-center gap-3">
        {reveal ? (
          <>
            <SongCard card={reveal.card} />
            <div className={`text-lg font-bold ${reveal.keptBy ? "text-accent" : "text-red-400"}`}>
              {reveal.keptBy ? "Correct — card kept!" : "Wrong spot — discarded."}
            </div>
            <YearResult
              guess={round?.guessYear}
              actual={reveal.card.year}
              scored={scored}
              correct={reveal.correct}
            />
            {round?.bettingTitleArtist && (
              <div className="text-sm text-white/60">
                Named the song: {reveal.titleArtistCorrect ? "nailed it (+1 token) 🪙" : "not quite"}
              </div>
            )}
            <YearOverride key={round?.token} year={reveal.card.year} onSet={onAdjustYear} />
            <Button onClick={onNext} disabled={playBusy}>
              {playBusy ? "…" : "Next song ▶"}
            </Button>
          </>
        ) : (
          <>
            <div className="text-6xl">{playing ? "🔊" : "🎵"}</div>
            <div className="flex gap-2">
              <Button onClick={onPlay} disabled={playBusy}>
                {playBusy && !playing ? "…" : playing ? "↺ Restart" : "▶ Play"}
              </Button>
              <Button variant="ghost" onClick={onPause} disabled={playBusy}>
                ⏸ Pause
              </Button>
            </div>
            <p className="text-center text-xs text-white/40">
              The song loops until you lock in. On an iPhone, avoid pausing: once
              Spotify stops in the background it may not start again remotely.
            </p>
          </>
        )}
        {playError && (
          <div className="w-full space-y-2 rounded-lg bg-yellow-500/10 p-3 text-center text-sm text-yellow-200">
            <p>{playError}</p>
            <div className="flex justify-center gap-2">
              <a
                href="spotify:"
                className="rounded-xl bg-white/10 px-4 py-2 font-semibold text-white"
              >
                Open Spotify
              </a>
              <Button variant="ghost" className="py-2" onClick={onPlay} disabled={playBusy}>
                Retry
              </Button>
            </div>
            <div className="text-left">{devicePicker}</div>
          </div>
        )}
      </Panel>

      {round && !reveal && (
        <TurnPanel
          key={round.token}
          game={game}
          myId={game.hostId}
          onLock={(p) => onLock(round.token, p)}
          onChallenge={async () => {}}
        />
      )}

      <div>
        <div className="mb-1 text-sm font-semibold">Your timeline</div>
        <Timeline cards={me.timeline} />
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
