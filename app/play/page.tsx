"use client";
import { useState } from "react";
import Link from "next/link";
import { Panel, PlacementPreview, SongCard, Timeline } from "@/app/components/ui";
import { TurnPanel, guessedYear, type Placement } from "@/app/components/TurnPanel";
import { YearResult } from "@/app/components/YearGuess";
import { exactYearScored, yearPoints } from "@/lib/game/exactYear";
import { RiverAnswer, RiverFinished, RiverReveal, RiverScores } from "@/app/components/River";
import { useGame, useQueryParam } from "@/lib/game/useGame";
import { getPlayerId } from "@/lib/game/identity";
import { gameTarget, playerById, turnMode } from "@/lib/game/logic";
import { lockPlacement, submitChallenge } from "@/lib/game/actions";
import { applyToGame } from "@/lib/game/rooms";
import { isRiver, riverShownScore, submitRiverAnswer } from "@/lib/game/river";
import { useRoomPresence } from "@/lib/game/presence";
import { removePlayer } from "@/lib/game/roster";
import { ConfirmAction } from "@/app/components/RoomControls";
import { FEATURE_ROOM_CONTROLS } from "@/lib/config";
import type { GameState, Player } from "@/lib/game/types";

// Set when this browser leaves a room, so the page can say so afterwards.
const leftKey = (code: string) => `hitster.left.${code}`;

export default function PlayPage() {
  const code = useQueryParam("code");
  const { game, offer } = useGame(code);
  const [error, setError] = useState<string | null>(null);
  const myId = typeof window !== "undefined" ? getPlayerId() : "";
  const seated = !!game && !!playerById(game, myId);
  // Announce this phone (River waits for connected players; room controls
  // show the host who's online).
  const presenceOn =
    seated && game!.status !== "finished" && (isRiver(game!) || FEATURE_ROOM_CONTROLS);
  const online = useRoomPresence(presenceOn ? code : null, presenceOn ? myId : null);

  if (!game) {
    return <Centered>Connecting to the game…</Centered>;
  }

  const me = playerById(game, myId);

  // Leave the room or game (FEATURE_ROOM_CONTROLS). Remembered for this tab,
  // so the page can say "you left" rather than "you're not in this game".
  async function leave() {
    if (!game) return;
    try {
      const { row } = await applyToGame(game.code, (g) => removePlayer(g, myId));
      try {
        sessionStorage.setItem(leftKey(game.code), "1");
      } catch {
        /* storage blocked: the message is just less specific */
      }
      if (row) offer(row.state, row.version);
    } catch (e) {
      setError(String(e));
    }
  }
  const leaveButton = (label: string, question: string) =>
    FEATURE_ROOM_CONTROLS ? (
      <div className="text-center">
        <ConfirmAction label={label} question={question} confirmLabel="Leave" onConfirm={leave} />
      </div>
    ) : null;

  if (!me) {
    const left = typeof window !== "undefined" && sessionStorage.getItem(leftKey(game.code)) === "1";
    return (
      <Centered>
        <div className="space-y-2 text-center">
          <p>{left ? "You've left this game." : "You're not in this game."}</p>
          {game.status === "lobby" ? (
            <Link href={`/join?code=${code ?? ""}`} className="text-accent underline">
              {left ? "Join again" : "Join it"}
            </Link>
          ) : (
            <Link href="/" className="text-accent underline">
              Back to the start
            </Link>
          )}
        </div>
      </Centered>
    );
  }

  if (game.status === "lobby") {
    return (
      <Centered>
        <div className="space-y-4 text-center">
          <div className="space-y-2">
            <div className="text-xl font-bold">You&apos;re in, {me.name}!</div>
            <p className="text-white/50">Waiting for the host to start…</p>
          </div>
          {leaveButton("leave room", "Leave the room?")}
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      </Centered>
    );
  }

  if (isRiver(game)) {
    return (
      <RiverPlay
        game={game}
        me={me}
        online={online}
        onRow={offer}
        leave={leaveButton("leave game", "Leave the game? You can't rejoin until the next one.")}
      />
    );
  }

  if (game.status === "finished") {
    const winner = game.winnerId ? playerById(game, game.winnerId) : null;
    const iWon = winner?.id === myId;
    return (
      <Centered>
        <div className="space-y-3 text-center">
          <div className="text-5xl">{iWon ? "🎉" : "🏁"}</div>
          <div className="text-2xl font-black">
            {iWon ? "You win!" : winner ? `${winner.name} wins` : "Game over"}
          </div>
        </div>
      </Centered>
    );
  }

  const round = game.round;
  const isMyTurn = round?.activePlayerId === myId;
  const active = round ? playerById(game, round.activePlayerId) : null;
  const locked = round?.phase === "challenging" || round?.phase === "resolved";
  const alreadyChallenged = !!round?.challenges.some((c) => c.playerId === myId);
  const mode = turnMode(game, myId);

  // Classic moves are compare-and-swap on the latest row, for the round this
  // screen was showing. A phone that missed updates used to write its whole
  // stale copy of the game back over the room — rewinding a reveal and
  // letting a late challenge steal after the round had ended. Now a stale
  // tap changes nothing, and the phone says so and catches up.
  // `done` recognises the move already being there (a retry after a lost
  // reply), which isn't "too late".
  async function move(
    token: string,
    fn: (g: GameState) => GameState,
    done: (g: GameState) => boolean,
  ) {
    if (!game) return;
    setError(null);
    try {
      const { row, applied } = await applyToGame(game.code, (g) =>
        g.round?.token === token ? fn(g) : null,
      );
      if (row) offer(row.state, row.version); // show it now (or catch up, if stale)
      if (!applied && !(row && done(row.state))) {
        throw new Error("Too late — that round is already over.");
      }
    } catch (e) {
      setError(String(e));
      throw e;
    }
  }

  const lockIn = ({ index, bet, year }: Placement) =>
    move(
      round!.token,
      (g) => lockPlacement(g, myId, index, bet, year),
      (g) => g.round?.token === round!.token && g.round.activePlayerId === myId && g.round.phase !== "listening",
    );
  const challenge = (index: number) =>
    move(
      round!.token,
      (g) => submitChallenge(g, myId, index),
      (g) => g.round?.token === round!.token && g.round.challenges.some((c) => c.playerId === myId),
    );

  // Exact-year points, shown beside cards when they count (scored mode).
  const yr = (p: Player) => (exactYearScored(game) ? ` · ${yearPoints(p)} yr pts` : "");

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center justify-between text-sm">
        <span className="font-bold" style={{ color: me.color }}>
          {me.name}
        </span>
        <span className="text-white/50">
          {me.timeline.length}/{gameTarget(game)} cards · {me.tokens}🪙{yr(me)}
        </span>
      </div>

      {mode && round ? (
        <TurnPanel
          key={round.token}
          game={game}
          myId={myId}
          onLock={lockIn}
          onChallenge={challenge}
        />
      ) : round?.reveal ? (
        <Panel className="space-y-3 text-center">
          <div className="text-sm text-white/50">{active?.name} placed:</div>
          <div className="flex justify-center">
            <SongCard card={round.reveal.card} />
          </div>
          {(() => {
            const keeper = round.reveal.keptBy
              ? playerById(game, round.reveal.keptBy)
              : null;
            const msg = !round.reveal.keptBy
              ? "Wrong spot — discarded."
              : round.reveal.stolen
                ? `Stolen by ${keeper?.name}!`
                : "Correct!";
            return (
              <div className={round.reveal.keptBy ? "text-accent" : "text-red-400"}>
                {msg}
              </div>
            );
          })()}
          <YearResult
            guess={round.guessYear}
            actual={round.reveal.card.year}
            scored={exactYearScored(game)}
            correct={round.reveal.correct}
            who={isMyTurn ? "You" : active?.name}
          />
        </Panel>
      ) : isMyTurn && locked ? (
        <Panel className="space-y-2 text-center">
          <p className="text-white/60">Locked in — waiting for the DJ to reveal.</p>
          {(round?.challenges.length ?? 0) > 0 && (
            <p className="text-xs text-yellow-300">
              Careful — {round!.challenges.length} player
              {round!.challenges.length === 1 ? "" : "s"} challenged your placement.
            </p>
          )}
        </Panel>
      ) : (
        <Panel className="space-y-2 text-center">
          <p className="text-white/60">
            <span style={{ color: active?.color }} className="font-bold">
              {active?.name}
            </span>{" "}
            {round?.phase === "challenging"
              ? `placed a card here${guessedYear(round)}:`
              : "is placing a song…"}
          </p>
          {round?.phase === "challenging" && round.proposedIndex !== null && active && (
            <PlacementPreview cards={active.timeline} index={round.proposedIndex} />
          )}
          {alreadyChallenged && (
            <p className="text-xs text-yellow-300">Your challenge is locked in 🔥</p>
          )}
        </Panel>
      )}

      {/* Everyone's timelines, yours first. */}
      <div className="space-y-3">
        {[me, ...game.players.filter((p) => p.id !== myId)].map((p) => (
          <div key={p.id}>
            <div className="mb-1 flex items-center gap-2 text-sm">
              <span className="h-3 w-3 rounded-full" style={{ background: p.color }} />
              <span className="font-semibold">
                {p.id === myId ? "You" : p.name}
              </span>
              <span className="text-white/40">
                {p.timeline.length}/{gameTarget(game)} · {p.tokens}🪙{yr(p)}
              </span>
            </div>
            <Timeline cards={p.timeline} />
          </div>
        ))}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}
      {leaveButton("leave game", "Leave the game? You can't rejoin until the next one.")}
    </div>
  );
}

// River mode (FEATURE_RIVER): place each song in the shared timeline. The
// answer is a compare-and-swap write, so answers sent at the same moment by
// different phones all land.
function RiverPlay({
  game,
  me,
  online,
  onRow,
  leave,
}: {
  game: GameState;
  me: Player;
  online: Set<string> | null; // who has the game open (presence)
  onRow: (state: GameState, version: string) => void;
  leave: React.ReactNode; // the leave button, when room controls are on
}) {
  // An error belongs to the song it happened on, so it clears on the next one.
  const [error, setError] = useState<{ token: string; message: string } | null>(null);
  const round = game.river?.round;

  async function answer(token: string, index: number, year: number | null) {
    setError(null);
    try {
      const { row, applied } = await applyToGame(game.code, (g) =>
        submitRiverAnswer(g, me.id, token, index, year),
      );
      if (row) onRow(row.state, row.version); // show it now (or catch up, if stale)
      const r = row?.state.river?.round;
      const already = r?.token === token && me.id in r.answers; // a retry that had landed
      if (!applied && !already) throw new Error("Too late — that song was already revealed.");
    } catch (e) {
      setError({ token, message: String(e) });
      throw e;
    }
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 p-4">
      <div className="flex items-center justify-between text-sm">
        <span className="font-bold" style={{ color: me.color }}>
          {me.name}
        </span>
        <span className="text-white/50">
          {riverShownScore(game, me.id)}/{gameTarget(game)} · river
        </span>
      </div>
      {game.status === "finished" || !round ? (
        <RiverFinished game={game} myId={me.id} />
      ) : (
        <>
          {round.reveal ? (
            <RiverReveal game={game} myId={me.id} />
          ) : (
            <RiverAnswer
              key={round.token}
              game={game}
              myId={me.id}
              online={online}
              onAnswer={(i, y) => answer(round.token, i, y)}
            />
          )}
          <RiverScores game={game} myId={me.id} online={online} />
        </>
      )}
      {error && error.token === round?.token && (
        <p className="text-sm text-red-400">{error.message}</p>
      )}
      {game.status === "playing" && leave}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">{children}</main>
  );
}
