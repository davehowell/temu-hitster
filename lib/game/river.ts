// River mode (FEATURE_RIVER): one shared timeline. Every player places each
// song into it, the host reveals once everyone has answered, and whoever
// placed it correctly scores a point. The card then joins the shared timeline.
//
// Pure transitions. Each returns the next state, or null when there's nothing
// to change: the shape updateGame's compare-and-swap expects, so a repeated or
// late call (double tap, stale view, a second auto-reveal) is a harmless no-op.
// Every transition names the round's card token for the same reason: a write
// meant for one song can never land on the next.
import type { Card, GameState, Player } from "./types";
import { insertSorted, isPlacementCorrect } from "./logic";
import { WINNING_CARD_COUNT } from "@/lib/config";

// First to this many correct answers wins.
export const RIVER_TARGET = WINNING_CARD_COUNT;

export function isRiver(g: GameState): boolean {
  return !!g.river;
}

function draw(state: GameState): string | null {
  if (state.drawIndex >= state.deckTokens.length) return null;
  return state.deckTokens[state.drawIndex++];
}

function finish(state: GameState): GameState {
  state.status = "finished";
  state.winnerId = riverLeaders(state)[0]?.id ?? null;
  state.river!.round = null;
  return state;
}

export function startRiver(input: GameState, deck: Map<string, Card>): GameState | null {
  if (input.status !== "lobby") return null;
  const state = structuredClone(input);
  const starterToken = draw(state);
  const starter = starterToken ? deck.get(starterToken) : undefined;
  if (!starter) throw new Error("The deck is empty.");
  state.status = "playing";
  state.turnOrder = state.players.map((p) => p.id);
  state.river = {
    timeline: [starter],
    scores: Object.fromEntries(state.players.map((p) => [p.id, 0])),
    round: null,
  };
  const token = draw(state);
  if (!token) return finish(state);
  state.river.round = { token, answers: {}, reveal: null };
  return state;
}

// A player's (or the seated host's) answer: the gap in the shared timeline.
// One answer per player per round; it can't be changed once locked.
export function submitRiverAnswer(
  input: GameState,
  playerId: string,
  token: string,
  index: number,
): GameState | null {
  const river = input.river;
  const round = river?.round;
  if (input.status !== "playing" || !river || !round) return null;
  if (round.token !== token || round.reveal) return null;
  if (!input.players.some((p) => p.id === playerId)) return null;
  if (playerId in round.answers) return null;
  if (!Number.isInteger(index) || index < 0 || index > river.timeline.length) return null;
  const state = structuredClone(input);
  state.river!.round!.answers[playerId] = index;
  return state;
}

export function answeredCount(g: GameState): number {
  const answers = g.river?.round?.answers ?? {};
  return g.players.filter((p) => p.id in answers).length;
}

// Players the round is still waiting for: not answered yet, and connected.
// `online` is the set of player ids with the room open (presence); null =
// not known yet, so wait for everyone. A phone that slept or left isn't
// waited for, and is again as soon as it reconnects.
export function waitingOn(g: GameState, online: Set<string> | null): Player[] {
  const round = g.river?.round;
  if (!round || round.reveal) return [];
  return g.players.filter(
    (p) => !(p.id in round.answers) && (online === null || online.has(p.id)),
  );
}

// Time to reveal on its own: someone answered and nobody else is awaited.
export function readyToReveal(g: GameState, online: Set<string> | null): boolean {
  const round = g.river?.round;
  return (
    g.status === "playing" &&
    !!round &&
    !round.reveal &&
    answeredCount(g) > 0 &&
    waitingOn(g, online).length === 0
  );
}

// After the reveal: who placed the song correctly. No answer counts as wrong.
export function riverResults(g: GameState): Record<string, boolean> {
  const river = g.river;
  const reveal = river?.round?.reveal;
  if (!river || !reveal) return {};
  const answers = river.round!.answers;
  return Object.fromEntries(
    g.players.map((p) => [
      p.id,
      p.id in answers && isPlacementCorrect(river.timeline, answers[p.id], reveal.card.year),
    ]),
  );
}

// Flip the card. Points move only on nextRiver, so a wrong release year can
// still be fixed first.
export function revealRiver(
  input: GameState,
  deck: Map<string, Card>,
  token: string,
): GameState | null {
  const round = input.river?.round;
  if (input.status !== "playing" || !round || round.token !== token || round.reveal) {
    return null;
  }
  const card = deck.get(token);
  if (!card) throw new Error("Unknown card token — deck out of sync.");
  const state = structuredClone(input);
  state.river!.round!.reveal = { card: { ...card } };
  return state;
}

// Host corrects a wrong release year after the reveal.
export function adjustRiverYear(input: GameState, token: string, year: number): GameState | null {
  const round = input.river?.round;
  if (input.status !== "playing" || !Number.isInteger(year)) return null;
  if (!round?.reveal || round.token !== token || round.reveal.card.year === year) return null;
  const state = structuredClone(input);
  state.river!.round!.reveal!.card.year = year;
  return state;
}

// Score the revealed round, add the card to the shared timeline, then either
// end the game (someone reached the target, or the deck ran out) or deal the
// next song.
export function nextRiver(input: GameState, token: string): GameState | null {
  const round = input.river?.round;
  if (input.status !== "playing" || !round?.reveal || round.token !== token) return null;
  const state = structuredClone(input);
  const river = state.river!;
  const results = riverResults(state);
  for (const p of state.players) {
    if (results[p.id]) river.scores[p.id] = (river.scores[p.id] ?? 0) + 1;
  }
  river.timeline = insertSorted(river.timeline, round.reveal.card);
  if (Math.max(0, ...Object.values(river.scores)) >= RIVER_TARGET) return finish(state);
  const next = draw(state);
  if (!next) return finish(state);
  river.round = { token: next, answers: {}, reveal: null };
  return state;
}

export function riverScore(g: GameState, playerId: string): number {
  return g.river?.scores[playerId] ?? 0;
}

// Players with the top score (more than one on a tie), in seating order.
export function riverLeaders(g: GameState): Player[] {
  if (!g.river || g.players.length === 0) return [];
  const top = Math.max(...g.players.map((p) => riverScore(g, p.id)));
  return g.players.filter((p) => riverScore(g, p.id) === top);
}
