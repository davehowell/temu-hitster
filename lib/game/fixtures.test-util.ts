// Shared builders for game tests (not a test file itself).
import type { Card, GameState } from "./types";
import { makePlayer } from "./logic";

export function card(token: string, year: number, extra: Partial<Card> = {}): Card {
  return {
    token,
    trackId: `t-${token}`,
    uri: `spotify:track:${token}`,
    title: `Song ${token}`,
    artists: `Artist ${token}`,
    year,
    ...extra,
  };
}

export function deckOf(cards: Card[]): Map<string, Card> {
  return new Map(cards.map((c) => [c.token, c]));
}

// A lobby with the given player ids, and the deck tokens in draw order.
export function lobby(playerIds: string[], deck: Card[], tokens = 2): GameState {
  return {
    code: "TEST",
    status: "lobby",
    hostId: "host",
    players: playerIds.map((id, i) => makePlayer(id, id.toUpperCase(), false, i, tokens)),
    deckTokens: deck.map((c) => c.token),
    drawIndex: 0,
    turnOrder: [],
    turnPointer: 0,
    round: null,
    winnerId: null,
    createdAt: 0,
  };
}
