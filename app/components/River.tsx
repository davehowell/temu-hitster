"use client";
// River mode (FEATURE_RIVER) building blocks, shared by /play and the host
// screen. They only report intent: the parent writes it (compare-and-swap)
// and the room's realtime echo brings everyone up to date.
import { Fragment, useEffect, useRef, useState } from "react";
import { Button, Panel, SongCard } from "@/app/components/ui";
import { RemovePlayer } from "@/app/components/RoomControls";
import { YearPicker, YearResult, useYearGuess } from "@/app/components/YearGuess";
import { insertSorted } from "@/lib/game/logic";
import { gameTarget } from "@/lib/game/logic";
import { exactYearOn, exactYearScored } from "@/lib/game/exactYear";
import {
  answeredCount,
  riverLeaders,
  riverResults,
  riverShownScore,
  waitingOn,
} from "@/lib/game/river";
import type { Card, GameState, Player } from "@/lib/game/types";

export function names(players: Player[]): string {
  const n = players.map((p) => p.name);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
}

// The shared timeline as a compact vertical list (it grows to 20+ songs, which
// a row of full cards can't fit on a phone). Optional tappable gaps, a pending
// "????" row for a locked answer, and a highlighted (just revealed) card.
export function RiverTimeline({
  cards,
  placing = false,
  selectedIndex = null,
  onSelectGap,
  pendingIndex = null,
  pendingYear = null,
  highlight,
}: {
  cards: Card[];
  placing?: boolean;
  selectedIndex?: number | null;
  onSelectGap?: (index: number) => void;
  pendingIndex?: number | null;
  pendingYear?: number | null; // the year named with the answer (exact year)
  highlight?: string;
}) {
  const slot = (index: number) => {
    if (pendingIndex === index) {
      return (
        <div className="flex items-center gap-3 rounded-lg bg-accent/15 px-3 py-2 ring-2 ring-accent">
          <span className="w-12 text-lg font-black tabular-nums">{pendingYear ?? "????"}</span>
          <span className="text-xs uppercase tracking-wide text-accent">your answer</span>
        </div>
      );
    }
    if (!placing) return null;
    const active = selectedIndex === index;
    return (
      <button
        onClick={() => onSelectGap?.(index)}
        aria-label={`Place here, position ${index + 1}`}
        className={`h-9 rounded-lg border-2 border-dashed text-sm transition ${
          active
            ? "border-accent bg-accent/20 font-bold text-accent"
            : "border-white/15 text-white/40 hover:border-white/40"
        }`}
      >
        {active ? "? here" : "+"}
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-1">
      {slot(0)}
      {cards.map((c, i) => (
        <Fragment key={c.token}>
          <RiverRow card={c} highlighted={c.token === highlight} />
          {slot(i + 1)}
        </Fragment>
      ))}
    </div>
  );
}

function RiverRow({ card, highlighted }: { card: Card; highlighted: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlighted]);
  return (
    <div
      ref={ref}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 ring-1 ${
        highlighted ? "bg-accent/15 ring-2 ring-accent" : "bg-black/30 ring-white/10"
      }`}
    >
      <span className="w-12 text-lg font-black tabular-nums">{card.year}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{card.title}</span>
        <span className="block truncate text-xs text-white/50">{card.artists}</span>
      </span>
    </div>
  );
}

// Pick a gap in the shared timeline and lock it in; afterwards, show where you
// put it while the others finish. Render with key={round.token}.
export function RiverAnswer({
  game,
  myId,
  online,
  onAnswer,
}: {
  game: GameState;
  myId: string;
  online: Set<string> | null; // who has the room open (presence)
  onAnswer: (index: number, year: number | null) => Promise<void>;
}) {
  const guess = useYearGuess(game, game.river?.timeline ?? []); // the gap, and an exact year
  // Locked, echo pending.
  const [sent, setSent] = useState<{ index: number; year: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const river = game.river;
  const round = river?.round;
  if (!river || !round || round.reveal) return null;

  const mine = myId in round.answers ? round.answers[myId] : sent?.index;
  if (mine !== null && mine !== undefined) {
    const waiting = waitingOn(game, online).filter((p) => p.id !== myId);
    return (
      <Panel className="space-y-3">
        <p className="text-center text-white/60">
          Locked in. {waiting.length ? `Waiting for ${names(waiting)}…` : "Revealing…"}
        </p>
        <RiverTimeline
          cards={river.timeline}
          pendingIndex={mine}
          pendingYear={myId in round.answers ? (round.years?.[myId] ?? null) : (sent?.year ?? null)}
        />
      </Panel>
    );
  }

  const gap = guess.gap;
  async function lock() {
    if (gap === null) return;
    const year = guess.year;
    setBusy(true);
    try {
      await onAnswer(gap, year);
      setSent({ index: gap, year });
    } catch {
      /* the parent reports the error */
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="space-y-3">
      <div className="text-center">
        <div className="text-lg font-bold">Where does this song go?</div>
        <p className="text-sm text-white/60">Tap the gap in the river where it belongs by year.</p>
      </div>
      <RiverTimeline cards={river.timeline} placing selectedIndex={gap} onSelectGap={guess.pick} />
      {/* The year sits with the button, so a long river never scrolls it away. */}
      <div
        className={`sticky bottom-2 ${
          exactYearOn(game) ? "space-y-2 rounded-xl bg-background/90 pt-2 backdrop-blur" : "space-y-1"
        }`}
      >
        {exactYearOn(game) && gap !== null && (
          <YearPicker
            timeline={river.timeline}
            gap={gap}
            year={guess.year}
            onYear={guess.setYear}
            open={guess.open}
            onOpen={guess.setOpen}
            required={guess.required}
          />
        )}
        <Button className="w-full" disabled={gap === null || busy} onClick={lock}>
          {gap === null ? "Pick a spot" : "Lock it in"}
        </Button>
        <p className="text-center text-xs text-white/40">
          {answeredCount(game)}/{game.players.length} answered
        </p>
      </div>
    </Panel>
  );
}

// The revealed song, where it lands in the river, and (for a player) how they did.
export function RiverReveal({ game, myId }: { game: GameState; myId?: string }) {
  const river = game.river;
  const round = river?.round;
  const reveal = round?.reveal;
  if (!river || !round || !reveal) return null;
  const results = riverResults(game);
  const mine = myId && myId in results ? myId : null;
  return (
    <Panel className="space-y-3">
      <div className="flex justify-center">
        <SongCard card={reveal.card} color="var(--accent)" />
      </div>
      {mine && (
        <div className="space-y-1 text-center">
          <div className={results[mine] ? "font-bold text-accent" : "text-red-400"}>
            {results[mine]
              ? "You got it! +1"
              : mine in round.answers
                ? "Not quite."
                : "No answer this time."}
          </div>
          <YearResult
            guess={round.years?.[mine]}
            actual={reveal.card.year}
            scored={exactYearScored(game)}
            correct={results[mine]}
          />
        </div>
      )}
      <RiverTimeline
        cards={insertSorted(river.timeline, reveal.card)}
        highlight={reveal.card.token}
      />
    </Panel>
  );
}

// Everyone's score, plus who has answered (before the reveal) or who got it
// right (after). A revealed point shows at once; it's banked on "Next song".
export function RiverScores({
  game,
  myId,
  online = null,
  onRemove,
}: {
  game: GameState;
  myId?: string;
  online?: Set<string> | null;
  onRemove?: (playerId: string) => Promise<unknown> | void; // host, room controls
}) {
  const round = game.river?.round;
  const results = riverResults(game);
  const shown = (id: string) => riverShownScore(game, id);
  const order = [...game.players].sort((a, b) => shown(b.id) - shown(a.id));
  // After the reveal, everyone's year (exact year mode); in a scored game
  // "—" marks an answer that came without one.
  const year = (id: string) => {
    const y = round && id in round.answers ? round.years?.[id] : undefined;
    if (y !== undefined) return ` ${y}`;
    return exactYearScored(game) && round && id in round.answers ? " —" : "";
  };
  return (
    <Panel className="space-y-2">
      <div className="text-xs text-white/50">
        First to {gameTarget(game)} {exactYearScored(game) ? "points" : "wins"}
      </div>
      {order.map((p) => {
        const status = !round ? null : round.reveal ? (
          results[p.id] ? (
            <span className="text-accent">✓{year(p.id)}</span>
          ) : (
            <span className="text-red-400">✗{year(p.id)}</span>
          )
        ) : p.id in round.answers ? (
          <span className="text-white/60">answered</span>
        ) : online && !online.has(p.id) ? (
          <span className="text-white/30">offline</span>
        ) : (
          <span className="text-white/30">thinking…</span>
        );
        return (
          <div key={p.id} className="flex items-center gap-2 text-sm">
            <span className="h-3 w-3 rounded-full" style={{ background: p.color }} />
            <span className="flex-1 font-semibold">{p.id === myId ? "You" : p.name}</span>
            <span className="text-xs">{status}</span>
            <span className="w-12 text-right tabular-nums text-white/60">
              {shown(p.id)}/{gameTarget(game)}
            </span>
            {onRemove && <RemovePlayer name={p.name} onRemove={() => onRemove(p.id)} />}
          </div>
        );
      })}
    </Panel>
  );
}

export function RiverFinished({ game, myId }: { game: GameState; myId?: string }) {
  const leaders = riverLeaders(game);
  const iWon = !!myId && leaders.some((p) => p.id === myId);
  const title =
    leaders.length > 1
      ? `${names(leaders)} tie!`
      : iWon
        ? "You win!"
        : `${leaders[0]?.name ?? "Someone"} wins`;
  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <div className="text-5xl">{iWon ? "🎉" : "🏁"}</div>
        <div className="text-2xl font-black">{title}</div>
      </div>
      <RiverScores game={game} myId={myId} />
      <Panel>
        <div className="mb-2 text-xs text-white/50">The river</div>
        <RiverTimeline cards={game.river?.timeline ?? []} />
      </Panel>
    </div>
  );
}
