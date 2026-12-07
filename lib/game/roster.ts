// Room controls (FEATURE_ROOM_CONTROLS): a player leaves, the host removes or
// skips someone, or the host ends the game for everyone. Pure transitions on
// the latest state; null = nothing to change (the shape compare-and-swap
// expects, so a repeated or late tap is a no-op).
//
// A skipped or removed player's card is never handed to the next player:
// their round is discarded and a new card dealt, so a round's card token stays
// its identity (stale taps from the old round can't land on the new one).
import type { GameState } from "./types";
import { beginRound, classicLeader, commitReveal } from "./actions";
import { nextTurnPointer, playerById } from "./logic";
import { bankRiverRound, riverLeaders } from "./river";

function finishWithLeader(state: GameState): GameState {
  state.status = "finished";
  if (state.river) {
    state.river.round = null;
    state.winnerId = riverLeaders(state)[0]?.id ?? null;
  } else {
    state.winnerId = classicLeader(state.players)?.id ?? null;
    state.round = null;
  }
  return state;
}

// Classic: bank a revealed-but-not-yet-committed round (the card to whoever
// won it, plus any token or year points). True if that ends the game.
function bankClassicReveal(state: GameState): boolean {
  if (!commitReveal(state)) return false;
  state.round = null;
  return true;
}

// River: bank the points of a revealed round (the card joins the river).
function bankRiverReveal(state: GameState): void {
  if (!state.river?.round?.reveal) return;
  bankRiverRound(state);
  state.river.round = null;
}

// A player leaves, or the host removes them. Lobby: they're simply gone.
// In a game their cards/points go with them, and:
// - Classic, it was their turn: a revealed card still goes to whoever won it
//   (a steal stands); otherwise the round is dropped, challengers get their
//   token back, and the next player gets a new card.
// - Classic, someone else's turn: their challenge is dropped, and a card they
//   had just stolen (not yet banked) is discarded.
// - River: their answer and score go; the round carries on.
// Nobody left: the game ends with no winner.
export function removePlayer(input: GameState, playerId: string): GameState | null {
  if (input.status === "finished" || !playerById(input, playerId)) return null;
  const state = structuredClone(input);
  const oldOrder = state.turnOrder;
  state.players = state.players.filter((p) => p.id !== playerId);
  state.turnOrder = oldOrder.filter((id) => id !== playerId);
  if (state.status === "lobby") return state;

  if (state.players.length === 0) {
    state.status = "finished";
    state.winnerId = null;
    state.round = null;
    if (state.river) state.river.round = null;
    return state;
  }

  if (state.river) {
    delete state.river.scores[playerId];
    if (state.river.round) {
      delete state.river.round.answers[playerId];
      delete state.river.round.years?.[playerId];
    }
    return state;
  }

  const round = state.round;
  const removedAt = oldOrder.indexOf(playerId);
  if (round?.activePlayerId === playerId) {
    if (round.reveal) {
      if (bankClassicReveal(state)) return state;
    } else {
      for (const c of round.challenges) {
        const challenger = playerById(state, c.playerId);
        if (challenger) challenger.tokens += 1;
      }
    }
    // The player who came after them takes the next turn, with a new card.
    state.turnPointer = Math.max(0, removedAt) % state.turnOrder.length;
    return beginRound(state);
  }

  if (round) {
    round.challenges = round.challenges.filter((c) => c.playerId !== playerId);
    if (round.reveal && !round.reveal.committed && round.reveal.keptBy === playerId) {
      round.reveal.keptBy = null;
      round.reveal.stolen = false;
    }
  }
  // Keep the pointer on the active player.
  if (removedAt !== -1 && removedAt < state.turnPointer) state.turnPointer -= 1;
  return state;
}

// Classic: the active player is away. Their card is discarded and the next
// player gets a new one. Only before they've locked a spot (after that, the
// host just reveals).
export function skipTurn(input: GameState, token: string): GameState | null {
  const round = input.round;
  if (input.status !== "playing" || input.river || !round) return null;
  if (round.token !== token || round.phase !== "listening") return null;
  const state = structuredClone(input);
  state.turnPointer = nextTurnPointer(state);
  return beginRound(state);
}

// The host ends the game for everyone: a revealed round is banked first, then
// the leader wins (classic: most cards; river: most points; ties go to the
// first seated).
export function endGame(input: GameState): GameState | null {
  if (input.status !== "playing") return null;
  const state = structuredClone(input);
  if (state.river) bankRiverReveal(state);
  else if (bankClassicReveal(state)) return state;
  return finishWithLeader(state);
}
