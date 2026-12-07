// Host-side state transitions. The host is the single source of truth: it holds
// the full deck privately (so years don't leak over the wire) and is the only
// peer that reveals, scores, and advances turns.
import type { Card, Challenge, GameState, Player } from "./types";
import {
  insertSorted,
  isPlacementCorrect,
  gameTarget,
  hasWon,
  nextTurnPointer,
  playerById,
  titleArtistMatches,
} from "./logic";
import { exactYearOn, exactYearScored, validYearGuess, yearBonus, yearPoints } from "./exactYear";

// --- private deck storage (host device only) ---
const deckKey = (code: string) => `hitster.deck.${code}`;

export function saveDeck(code: string, cards: Card[]): void {
  localStorage.setItem(deckKey(code), JSON.stringify(cards));
}

export function loadDeckMap(code: string): Map<string, Card> {
  const raw = localStorage.getItem(deckKey(code));
  const cards: Card[] = raw ? JSON.parse(raw) : [];
  return new Map(cards.map((c) => [c.token, c]));
}

export function cardForToken(deck: Map<string, Card>, token: string): Card {
  const c = deck.get(token);
  if (!c) throw new Error("Unknown card token — deck out of sync.");
  return c;
}

// --- transitions (mutate a draft copy; callers persist the result) ---

function clone(state: GameState): GameState {
  return structuredClone(state);
}

function drawToken(state: GameState): string | null {
  if (state.drawIndex >= state.deckTokens.length) return null;
  const t = state.deckTokens[state.drawIndex];
  state.drawIndex += 1;
  return t;
}

// Deal the next card to the player at turnPointer (or finish if the deck is
// out). Mutates `state`: call it on a copy.
export function beginRound(state: GameState): GameState {
  const token = drawToken(state);
  if (!token) {
    // Ran out of songs — whoever has the most cards wins.
    const leader = classicLeader(state.players);
    state.status = "finished";
    state.winnerId = leader?.id ?? null;
    state.round = null;
    return state;
  }
  state.round = {
    activePlayerId: state.turnOrder[state.turnPointer],
    token,
    phase: "listening",
    proposedIndex: null,
    bettingTitleArtist: false,
    guessTitle: "",
    guessArtist: "",
    challenges: [],
    reveal: null,
  };
  return state;
}

export function startGame(input: GameState, deck: Map<string, Card>): GameState {
  const state = clone(input);
  // Shuffle turn order.
  const order = state.players.map((p) => p.id);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  state.turnOrder = order;
  state.turnPointer = 0;

  // Deal one revealed starter card to each player.
  for (const p of state.players) {
    const token = drawToken(state);
    if (!token) break;
    p.timeline = [deck.get(token)!];
  }

  state.status = "playing";
  return beginRound(state);
}

// Most cards wins; on a tie, most exact-year points, then the first seated.
export function classicLeader(players: Player[]): Player | undefined {
  return [...players].sort(
    (a, b) => b.timeline.length - a.timeline.length || yearPoints(b) - yearPoints(a),
  )[0];
}

// Active player hears the song, then locks the gap they want (0..timeline.length).
// If betting a token to name the song, they also type a title + artist guess.
// With exact year on, they can name the year too; a year that doesn't fit the
// gap is dropped (the placement still stands).
export function lockPlacement(
  input: GameState,
  playerId: string,
  index: number,
  bet: { title: string; artist: string } | null,
  year?: number | null,
): GameState {
  const state = clone(input);
  if (!state.round || state.round.activePlayerId !== playerId) return state;
  if (state.round.phase !== "listening") return state; // already locked
  state.round.proposedIndex = index;
  state.round.bettingTitleArtist = bet !== null;
  state.round.guessTitle = bet?.title ?? "";
  state.round.guessArtist = bet?.artist ?? "";
  const timeline = playerById(state, playerId)?.timeline ?? [];
  if (exactYearOn(state) && validYearGuess(timeline, index, year)) {
    state.round.guessYear = year;
  }
  state.round.phase = "challenging";
  return state;
}

// A non-active player spends a token to contest the placement, proposing a gap
// on their OWN timeline. One challenge per player per round.
export function submitChallenge(
  input: GameState,
  playerId: string,
  index: number,
): GameState {
  const state = clone(input);
  const round = state.round;
  if (!round || round.phase !== "challenging") return state;
  if (playerId === round.activePlayerId) return state;
  if (round.challenges.some((c) => c.playerId === playerId)) return state;
  const p = playerById(state, playerId);
  if (!p || p.tokens < 1) return state;
  p.tokens -= 1;
  round.challenges.push({ playerId, index });
  return state;
}

// Who ends up with the card, given a year? Active player keeps it if right;
// otherwise the first correct challenger (in turn order after the active
// player) steals it. Reads timelines but does NOT mutate them — so it can be
// re-run after a year override.
function resolveOutcome(
  state: GameState,
  proposedIndex: number,
  challenges: Challenge[],
  activeId: string,
  year: number,
): { correct: boolean; keptBy: string | null; stolen: boolean } {
  const active = playerById(state, activeId);
  if (!active) return { correct: false, keptBy: null, stolen: false };
  const correct = isPlacementCorrect(active.timeline, proposedIndex, year);
  if (correct) return { correct, keptBy: active.id, stolen: false };

  const order = state.turnOrder;
  const activePos = order.indexOf(activeId);
  const dist = (pid: string) =>
    (order.indexOf(pid) - activePos + order.length) % order.length;
  const ranked = [...challenges].sort((a, b) => dist(a.playerId) - dist(b.playerId));
  for (const ch of ranked) {
    const chP = playerById(state, ch.playerId);
    if (chP && isPlacementCorrect(chP.timeline, ch.index, year)) {
      return { correct, keptBy: chP.id, stolen: true };
    }
  }
  return { correct, keptBy: null, stolen: false };
}

// Host flips the year. Computes the outcome but does NOT yet touch timelines,
// so the host can still override a wrong release year before committing.
export function computeReveal(
  input: GameState,
  deck: Map<string, Card>,
): GameState {
  const state = clone(input);
  const round = state.round;
  if (!round || round.phase !== "challenging" || round.proposedIndex === null) {
    return state;
  }
  const card = cardForToken(deck, round.token);
  const { correct, keptBy, stolen } = resolveOutcome(
    state,
    round.proposedIndex,
    round.challenges,
    round.activePlayerId,
    card.year,
  );
  const named =
    round.bettingTitleArtist &&
    titleArtistMatches(card, round.guessTitle, round.guessArtist);
  round.reveal = { card, correct, titleArtistCorrect: named, keptBy, stolen, committed: false };
  round.phase = "resolved";
  return state;
}

// Host corrects a wrong release year (re-releases/compilations lie). Recomputes
// the outcome from the corrected year before anything is committed.
export function adjustYear(input: GameState, newYear: number): GameState {
  const state = clone(input);
  const round = state.round;
  if (!round?.reveal || round.reveal.committed || round.proposedIndex === null) {
    return state;
  }
  round.reveal.card.year = newYear;
  const { correct, keptBy, stolen } = resolveOutcome(
    state,
    round.proposedIndex,
    round.challenges,
    round.activePlayerId,
    newYear,
  );
  round.reveal.correct = correct;
  round.reveal.keptBy = keptBy;
  round.reveal.stolen = stolen;
  return state;
}

// Apply a revealed round's (possibly year-corrected) outcome: the naming
// token, the active player's exact-year bonus, and the card to whoever won it.
// Shared by "Next turn" and the room controls, so both bank a round the same
// way. True if that card wins the game.
export function commitReveal(state: GameState): boolean {
  const round = state.round;
  const r = round?.reveal;
  if (!round || !r || r.committed) return false;
  r.committed = true;
  const active = playerById(state, round.activePlayerId);
  // Naming the song is a no-risk bonus: +1 token if right, nothing if wrong.
  if (active && round.bettingTitleArtist && r.titleArtistCorrect) {
    active.tokens += 1;
  }
  // Year points only for a right placement (a steal means it was wrong).
  if (active && r.correct && exactYearScored(state)) {
    const bonus = yearBonus(round.guessYear, r.card.year);
    if (bonus) active.yearPoints = yearPoints(active) + bonus;
  }
  const keeper = r.keptBy ? playerById(state, r.keptBy) : undefined;
  if (!keeper) return false;
  keeper.timeline = insertSorted(keeper.timeline, r.card);
  if (hasWon(keeper, gameTarget(state))) {
    state.status = "finished";
    state.winnerId = keeper.id;
    return true;
  }
  return false;
}

// Bank the revealed round, then advance to the next turn. With `token`, it
// only acts on that round, so a repeated "Next turn" can't advance twice
// (which skipped a player).
export function commitAndNext(input: GameState, token?: string): GameState {
  if (token !== undefined && input.round?.token !== token) return input;
  const state = clone(input);
  if (commitReveal(state) || state.status === "finished") return state;
  state.turnPointer = nextTurnPointer(state);
  return beginRound(state);
}

export function setConnected(
  input: GameState,
  playerId: string,
  connected: boolean,
): GameState {
  const state = clone(input);
  const p = playerById(state, playerId);
  if (p) p.connected = connected;
  return state;
}
