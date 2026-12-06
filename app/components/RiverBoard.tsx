"use client";
// Host screen for River mode (FEATURE_RIVER).
// - Before the reveal: play/pause, who has answered, and "Reveal now" for
//   stragglers. The round reveals on its own once everyone has answered.
// - After it: a year fix, then "Next song", which banks the points, adds the
//   card to the river and plays the next song.
import { Button, Panel } from "@/app/components/ui";
import { YearOverride } from "@/app/components/YearOverride";
import {
  RiverAnswer,
  RiverFinished,
  RiverReveal,
  RiverScores,
  RiverTimeline,
  names,
} from "@/app/components/River";
import { EndGame, type RoomControlsProps } from "@/app/components/RoomControls";
import { gameTarget, playerById } from "@/lib/game/logic";
import { answeredCount, riverResults, riverScore, waitingOn } from "@/lib/game/river";
import type { GameState } from "@/lib/game/types";

export function RiverBoard({
  game,
  online,
  playing,
  busy,
  error,
  onPlay,
  onPause,
  onReveal,
  onNext,
  onAdjustYear,
  onHostAnswer,
  onClose,
  controls,
}: {
  game: GameState;
  online: Set<string> | null; // who has the room open (presence)
  playing: boolean;
  busy: boolean;
  error: string | null;
  onPlay: () => void;
  onPause: () => void;
  onReveal: (token: string) => void;
  onNext: (token: string) => void;
  onAdjustYear: (token: string, year: number) => void;
  // The host's own answer, when the host is seated as a player.
  onHostAnswer: (token: string, index: number) => Promise<void>;
  onClose: () => void;
  controls?: RoomControlsProps; // FEATURE_ROOM_CONTROLS
}) {
  const river = game.river;
  if (game.status === "finished" || !river?.round) {
    return (
      <div className="mx-auto w-full max-w-xl space-y-4 p-4">
        <RiverFinished game={game} myId={game.hostId} />
        <Button className="w-full" onClick={onClose}>
          New game
        </Button>
      </div>
    );
  }

  const round = river.round;
  const reveal = round.reveal;
  const hostIsPlayer = !!playerById(game, game.hostId);
  const me = hostIsPlayer ? game.hostId : undefined;
  const waiting = waitingOn(game, online);
  const results = riverResults(game);
  const endsNow =
    !!reveal &&
    (game.players.some((p) => riverScore(game, p.id) + (results[p.id] ? 1 : 0) >= gameTarget(game)) ||
      game.drawIndex >= game.deckTokens.length);

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs tracking-widest text-white/40">
          room {game.code} · river · song {game.drawIndex - 1}
        </span>
        <span className="flex items-center gap-3">
          {controls && <EndGame onEnd={controls.onEnd} />}
          <button onClick={onClose} className="text-xs text-white/40 underline">
            close room
          </button>
        </span>
      </div>

      <Panel className="flex flex-col items-center gap-3">
        {reveal ? (
          <>
            {/* Album years lie on re-releases/compilations. */}
            <YearOverride
              key={round.token}
              year={reveal.card.year}
              onSet={(y) => onAdjustYear(round.token, y)}
            />
            <Button className="w-full" disabled={busy} onClick={() => onNext(round.token)}>
              {busy ? "…" : endsNow ? "🏁 Finish game" : "▶ Next song"}
            </Button>
          </>
        ) : (
          <>
            <div className="text-5xl">{playing ? "🔊" : "🎵"}</div>
            <div className="flex gap-2">
              <Button onClick={onPlay} disabled={busy}>
                {busy && !playing ? "…" : "▶ Play"}
              </Button>
              <Button variant="ghost" onClick={onPause} disabled={busy || !playing}>
                ⏸ Pause
              </Button>
            </div>
            <div className="text-center text-sm text-white/60">
              {answeredCount(game)}/{game.players.length} answered
              {waiting.length > 0 && ` · waiting for ${names(waiting)}`}
            </div>
            <Button variant="ghost" disabled={busy} onClick={() => onReveal(round.token)}>
              {waiting.length ? "Reveal now" : "Reveal"}
            </Button>
          </>
        )}
      </Panel>

      {reveal ? (
        <RiverReveal game={game} myId={me} />
      ) : me ? (
        <RiverAnswer
          key={round.token}
          game={game}
          myId={me}
          online={online}
          onAnswer={(i) => onHostAnswer(round.token, i)}
        />
      ) : (
        <Panel>
          <div className="mb-2 text-xs text-white/50">The river</div>
          <RiverTimeline cards={river.timeline} />
        </Panel>
      )}

      <RiverScores game={game} myId={me} online={online} onRemove={controls?.onRemove} />
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
