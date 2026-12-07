"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Panel,
  PlacementPreview,
  QrCode,
  SongCard,
  Timeline,
} from "@/app/components/ui";
import { TurnPanel, guessedYear, type Placement } from "@/app/components/TurnPanel";
import { YearResult } from "@/app/components/YearGuess";
import { exactYearScored, yearPoints } from "@/lib/game/exactYear";
import { SoloBoard } from "@/app/components/SoloBoard";
import { YearOverride } from "@/app/components/YearOverride";
import { PlaylistPicker } from "@/app/components/PlaylistPicker";
import { RiverBoard } from "@/app/components/RiverBoard";
import {
  EndGame,
  OnlineDot,
  RemovePlayer,
  type RoomControlsProps,
} from "@/app/components/RoomControls";
import { beginLogin, isAuthed, logout } from "@/lib/spotify/auth";
import { getProfile, type SpotifyProfile } from "@/lib/spotify/api";
import { buildDeck, type DeckProgress } from "@/lib/spotify/deck";
import {
  fadeAndPause,
  getDevices,
  getRepeatState,
  initWebPlayer,
  pause,
  playUri,
  setRepeat,
  type Device,
  type RepeatState,
} from "@/lib/spotify/playback";
import { SpotifyApiError } from "@/lib/spotify/errors";

// The Web Playback SDK ("Use this tab") doesn't work in mobile browsers and
// creates a phantom device that silently hijacks playback — hide it there.
const IS_MOBILE =
  typeof navigator !== "undefined" &&
  /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
import { getPlayerId } from "@/lib/game/identity";
import { generateCode, createGame } from "@/lib/game/rooms";
import { useHostRoom, type HostApplied } from "@/lib/game/useHostRoom";
import { useRoomPresence } from "@/lib/game/presence";
import { endGame, removePlayer, skipTurn } from "@/lib/game/roster";
import {
  adjustYear,
  commitAndNext,
  computeReveal,
  loadDeckMap,
  lockPlacement,
  saveDeck,
  startGame,
  submitChallenge,
} from "@/lib/game/actions";
import { addHostPlayer, gameTarget, makePlayer, playerById } from "@/lib/game/logic";
import { SOLO_CODE, clearSolo, readSolo, writeSolo } from "@/lib/game/localGame";
import {
  adjustRiverYear,
  isRiver,
  nextRiver,
  readyToReveal,
  revealRiver,
  startRiver,
  submitRiverAnswer,
} from "@/lib/game/river";
import type { Card, GameState } from "@/lib/game/types";
import {
  FEATURE_HOST_PLAYS,
  FEATURE_PLAYLIST_DECK,
  FEATURE_EXACT_YEAR,
  FEATURE_GAME_LENGTH,
  FEATURE_RIVER,
  FEATURE_ROOM_CONTROLS,
  FEATURE_SOLO,
  GAME_LENGTHS,
  SPOTIFY_CLIENT_ID,
  STARTING_TOKENS,
  WINNING_CARD_COUNT,
  withBase,
} from "@/lib/config";

const HOST_ROOM_KEY = "hitster.host.room";

// "I'm playing too" choice + name, remembered between games (FEATURE_HOST_PLAYS).
const HOST_PLAYS_KEY = "hitster.host.plays";
// Classic or River, remembered between games (FEATURE_RIVER).
const HOST_MODE_KEY = "hitster.host.mode";
// "First to N", remembered between games (FEATURE_GAME_LENGTH).
const HOST_TARGET_KEY = "hitster.host.target";
// Exact year off / optional / required, remembered between games
// (FEATURE_EXACT_YEAR).
const HOST_EXACT_KEY = "hitster.host.exactYear";
type ExactYearSetting = "off" | "optional" | "scored";
type GameMode = "classic" | "river";

interface HostSeat {
  on: boolean;
  name: string;
}

// The listener's own Spotify repeat setting, saved while solo mode loops
// tracks, so it can be put back afterwards (even after a crash/reload).
const SOLO_REPEAT_KEY = "hitster.solo.repeatBefore";
// The device solo was last played on, preferred when resuming.
const SOLO_DEVICE_KEY = "hitster.solo.device";

// Put the listener's repeat setting back. Only forgets it once that worked
// (e.g. Spotify may be inactive now; we'll try again next launch).
async function restoreRepeat(deviceId?: string | null): Promise<void> {
  const before = localStorage.getItem(SOLO_REPEAT_KEY) as RepeatState | null;
  if (!before) return;
  try {
    await setRepeat(before, deviceId ?? undefined);
    localStorage.removeItem(SOLO_REPEAT_KEY);
  } catch {
    /* keep the key for a later attempt */
  }
}

export default function HostPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profile, setProfile] = useState<SpotifyProfile | null>(null);
  const [deck, setDeck] = useState<Card[] | null>(null);
  const [progress, setProgress] = useState<DeckProgress | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playBusy, setPlayBusy] = useState(false);
  const [hostSeat, setHostSeat] = useState<HostSeat>({ on: false, name: "" });
  const [gameMode, setGameMode] = useState<GameMode>("classic");
  const [target, setTarget] = useState(WINNING_CARD_COUNT);
  const [exactYear, setExactYear] = useState<ExactYearSetting>("off");
  const [playError, setPlayError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Solo actions in flight (start/next/pause), so double taps can't race.
  const soloBusy = useRef(false);
  // A repeat restore started by quitting; a new solo game waits for it.
  const pendingRestore = useRef<Promise<void> | null>(null);
  // Deck source (FEATURE_PLAYLIST_DECK): listening history (default) or a playlist.
  const [deckSource, setDeckSource] = useState<"history" | "playlist">("history");
  const [deckNote, setDeckNote] = useState<string | null>(null);

  const solo = FEATURE_SOLO && code === SOLO_CODE;
  const { game, apply, current } = useHostRoom(code, solo);
  // Who has the room open: River waits for connected players only, and room
  // controls show who's online (FEATURE_ROOM_CONTROLS).
  const presenceOn =
    !!game && !solo && game.status !== "finished" && (isRiver(game) || FEATURE_ROOM_CONTROLS);
  const online = useRoomPresence(presenceOn ? code : null, presenceOn ? game.hostId : null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const ok = isAuthed();
    setAuthed(ok);
    if (ok) getProfile().then(setProfile).catch((e) => setError(String(e)));
    // Resume an in-progress room after a refresh / screen-lock (deck is still
    // in localStorage under hitster.deck.<code>).
    let savedRoom = localStorage.getItem(HOST_ROOM_KEY);
    if (savedRoom === SOLO_CODE) {
      const saved = FEATURE_SOLO ? readSolo() : null;
      const deckMissing = loadDeckMap(SOLO_CODE).size === 0;
      if (!saved || saved === "invalid" || deckMissing) {
        if (saved === "invalid" || (saved && deckMissing)) {
          setNotice("The saved solo game couldn't be resumed, so it was reset.");
        }
        clearSolo();
        localStorage.removeItem(HOST_ROOM_KEY);
        savedRoom = null;
      }
    }
    if (savedRoom) setCode(savedRoom);
    if (FEATURE_HOST_PLAYS) {
      try {
        const seat = JSON.parse(localStorage.getItem(HOST_PLAYS_KEY) ?? "null");
        if (seat && typeof seat.on === "boolean") {
          setHostSeat({ on: seat.on, name: String(seat.name ?? "").slice(0, 20) });
        }
      } catch {
        /* ignore a corrupt value */
      }
    }
    if (FEATURE_RIVER && localStorage.getItem(HOST_MODE_KEY) === "river") setGameMode("river");
    if (FEATURE_GAME_LENGTH) {
      const saved = Number(localStorage.getItem(HOST_TARGET_KEY));
      if (GAME_LENGTHS.includes(saved)) setTarget(saved);
    }
    if (FEATURE_EXACT_YEAR) {
      const saved = localStorage.getItem(HOST_EXACT_KEY);
      if (saved === "optional" || saved === "scored") setExactYear(saved);
    }
    // A solo game that ended without cleanup left Spotify on repeat-one.
    if (ok && savedRoom !== SOLO_CODE) restoreRepeat();
  }, []);

  function updateHostSeat(seat: HostSeat) {
    setHostSeat(seat);
    try {
      localStorage.setItem(HOST_PLAYS_KEY, JSON.stringify(seat));
    } catch {
      /* storage full/blocked: the choice just isn't remembered */
    }
  }

  function updateTarget(n: number) {
    setTarget(n);
    try {
      localStorage.setItem(HOST_TARGET_KEY, String(n));
    } catch {
      /* storage blocked: the choice just isn't remembered */
    }
  }
  function updateExactYear(v: ExactYearSetting) {
    setExactYear(v);
    try {
      localStorage.setItem(HOST_EXACT_KEY, v);
    } catch {
      /* storage blocked: the choice just isn't remembered */
    }
  }
  // The game's settings ("first to N", exact year), each only when the host
  // can choose it.
  const withSettings = (g: GameState): GameState => ({
    ...g,
    ...(FEATURE_GAME_LENGTH ? { target } : {}),
    ...(FEATURE_EXACT_YEAR && exactYear !== "off" ? { exactYear } : {}),
  });

  function updateGameMode(mode: GameMode) {
    setGameMode(mode);
    try {
      localStorage.setItem(HOST_MODE_KEY, mode);
    } catch {
      /* storage blocked: the choice just isn't remembered */
    }
  }

  function closeRoom() {
    if (solo) {
      // Keep the deck for "Play again" even if this tab reloaded mid-game
      // (the in-memory deck is gone then, but the solo copy is saved).
      if (!deck) {
        const saved = [...loadDeckMap(SOLO_CODE).values()];
        if (saved.length) setDeck(saved);
      }
      clearSolo();
      setPlaying(false);
      setPlayError(null);
      // Quitting stops the music, then puts the repeat setting back.
      const id = deviceId;
      pendingRestore.current = (async () => {
        if (id) await pause(id).catch(() => {});
        await restoreRepeat(id);
      })();
    }
    localStorage.removeItem(HOST_ROOM_KEY);
    setCode(null);
  }

  const refreshDevices = useCallback(async (): Promise<string | null> => {
    // Drop our own (possibly dead) web-SDK device so it can't hijack playback.
    const d = (await getDevices()).filter((x) => !x.name.includes("Hitster"));
    setDevices(d);
    if (deviceId) return deviceId;
    // Resuming a solo game: prefer the device it was played on (only then —
    // a real room picks the active device as before).
    const resumingSolo = FEATURE_SOLO && localStorage.getItem(HOST_ROOM_KEY) === SOLO_CODE;
    const soloDevice = resumingSolo ? localStorage.getItem(SOLO_DEVICE_KEY) : null;
    const pick =
      d.find((x) => x.id === soloDevice) ?? d.find((x) => x.is_active) ?? d[0];
    if (pick) setDeviceId(pick.id);
    return pick?.id ?? null;
  }, [deviceId]);

  useEffect(() => {
    if (authed) refreshDevices();
  }, [authed, refreshDevices]);

  async function handleBuildDeck() {
    setError(null);
    try {
      const d = await buildDeck({ market: profile?.country }, setProgress);
      if (d.length < WINNING_CARD_COUNT * 2) {
        setError(
          `Only ${d.length} songs found — that's a thin deck. You may want more listening history.`,
        );
      }
      setDeck(d);
    } catch (e) {
      setError(String(e));
      setProgress(null); // re-enable the button so the build can be retried
    }
  }

  async function useBrowserAsDevice() {
    const id = await initWebPlayer();
    if (id) {
      await refreshDevices();
      setDeviceId(id);
    } else {
      setError("This browser can't host playback (mobile browsers can't). Open the Spotify app instead and pick it as the device.");
    }
  }

  async function handleCreateRoom() {
    if (!deck) return;
    setError(null);
    try {
      const newCode = generateCode();
      // Fresh shuffle each room, so hosting again doesn't replay the same order.
      const tokens = deck.map((c) => c.token);
      for (let i = tokens.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tokens[i], tokens[j]] = [tokens[j], tokens[i]];
      }
      const state: GameState = {
        code: newCode,
        status: "lobby",
        hostId: getPlayerId(),
        players: [],
        deckTokens: tokens,
        drawIndex: 0,
        turnOrder: [],
        turnPointer: 0,
        round: null,
        winnerId: null,
        createdAt: Date.now(),
      };
      saveDeck(newCode, deck);
      await createGame(state);
      localStorage.setItem(HOST_ROOM_KEY, newCode);
      setCode(newCode);
    } catch (e) {
      setError(String(e));
    }
  }

  // --- DJ actions (host is authoritative, holds the deck) ---
  // Apply a transition to the latest state and save it. Reports errors, and
  // rethrows them for callers that need to know (e.g. TurnPanel).
  // `fn` returns null when there's nothing to do; the result says whether
  // the move changed anything on the latest state.
  async function djStrict(
    fn: (g: GameState, deck: Map<string, Card>) => GameState | null,
  ): Promise<HostApplied> {
    if (!code) throw new Error("The game isn't loaded yet.");
    const deckMap = loadDeckMap(code);
    try {
      const result = await apply((g) => fn(g, deckMap));
      setError(null);
      return result;
    } catch (e) {
      setError(String(e));
      throw e;
    }
  }

  // --- Solo mode (FEATURE_SOLO) ---

  async function handleSoloStart() {
    if (!deck || !deviceId || soloBusy.current) return;
    soloBusy.current = true;
    let started: GameState;
    try {
      setError(null);
      setNotice(null);
      setPlayError(null);
      await pendingRestore.current?.catch(() => {});
      pendingRestore.current = null;
      const tokens = deck.map((c) => c.token);
      for (let i = tokens.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tokens[i], tokens[j]] = [tokens[j], tokens[i]];
      }
      const hostId = getPlayerId();
      const lobby: GameState = {
        code: SOLO_CODE,
        status: "lobby",
        hostId,
        players: [makePlayer(hostId, "You", true, 0, STARTING_TOKENS)],
        deckTokens: tokens,
        drawIndex: 0,
        turnOrder: [],
        turnPointer: 0,
        round: null,
        winnerId: null,
        createdAt: Date.now(),
      };
      saveDeck(SOLO_CODE, deck);
      started = startGame(withSettings(lobby), new Map(deck.map((c) => [c.token, c])));
      writeSolo(started);
      localStorage.setItem(SOLO_DEVICE_KEY, deviceId);
      localStorage.setItem(HOST_ROOM_KEY, SOLO_CODE);
      setCode(SOLO_CODE);
    } catch (e) {
      setError(String(e));
      return;
    } finally {
      soloBusy.current = false;
    }
    // First song straight away — one tap from setup to listening.
    await soloPlay(started);
  }

  // Start the round's song and loop it, so Spotify never stops between turns
  // (a stopped Spotify app on iOS can't be restarted remotely).
  async function soloPlay(state: GameState | null) {
    if (!state?.round) return;
    const card = loadDeckMap(SOLO_CODE).get(state.round.token);
    if (!card) {
      setPlayError("This song is missing from the saved deck. Quit and start a new solo game.");
      return;
    }
    setPlayBusy(true);
    setPlayError(null);
    try {
      // After a reload (or if Spotify moved), find a device again.
      const id = deviceId ?? (await refreshDevices());
      if (!id) {
        setPlayError("No Spotify device found. Open the Spotify app, then retry.");
        return;
      }
      await playUri(id, card.uri);
      setPlaying(true);
      localStorage.setItem(SOLO_DEVICE_KEY, id);
      // Now that Spotify is active, remember the listener's own repeat
      // setting (once per solo session) before we loop the track.
      if (!localStorage.getItem(SOLO_REPEAT_KEY)) {
        const before = await getRepeatState().catch(() => null);
        localStorage.setItem(SOLO_REPEAT_KEY, before ?? "off");
      }
      try {
        await setRepeat("track", id);
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
        await setRepeat("track", id).catch(() =>
          console.log("[hitster] couldn't set repeat — the song may stop at its end"),
        );
      }
    } catch (e) {
      setPlaying(false);
      setPlayError(
        e instanceof SpotifyApiError && e.status === 404
          ? "Spotify isn't active on the chosen device. Open the Spotify app, then retry."
          : `Couldn't start the song (${e instanceof Error ? e.message : String(e)}). Open the Spotify app, then retry.`,
      );
    } finally {
      setPlayBusy(false);
    }
  }

  async function soloPause() {
    if (!deviceId || soloBusy.current) return;
    soloBusy.current = true;
    try {
      await pause(deviceId);
      setPlaying(false);
    } catch (e) {
      setPlayError(String(e));
    } finally {
      soloBusy.current = false;
    }
  }

  // Place → reveal straight away (nobody to challenge in solo). Ignored if
  // the round moved on since the panel was shown.
  const soloLock = (token: string, { index, bet, year }: Placement) => {
    setPlayError(null);
    return djStrict((g, d) =>
      g.round?.token === token
        ? computeReveal(lockPlacement(g, g.hostId, index, bet, year), d)
        : null,
    ).then(() => undefined);
  };

  // Commit the turn and start the next song in the same tap.
  async function soloNext() {
    const token = current()?.round?.token;
    if (!token || !current()?.round?.reveal || soloBusy.current) return;
    soloBusy.current = true;
    try {
      let next: GameState | null;
      try {
        const result = await apply((g) => commitAndNext(g, token));
        if (!result.applied) return;
        next = result.state;
      } catch (e) {
        setError(String(e));
        return;
      }
      if (!next) return;
      if (next.status === "finished") {
        // Leave the last song playing (no stop → Spotify stays awake for a
        // rematch); just stop looping it.
        await restoreRepeat(deviceId);
        return;
      }
      await soloPlay(next);
    } finally {
      soloBusy.current = false;
    }
  }

  async function dj(fn: (g: GameState, deck: Map<string, Card>) => GameState | null) {
    await djStrict(fn).catch(() => {});
  }

  // A host move for the round the screen was showing: a tap that lands after
  // the round moved on (or that changes nothing) is reported, not applied.
  // `done` recognises the move already being there (a retry after a lost
  // reply), which isn't "too late".
  async function hostMove(
    token: string,
    fn: (g: GameState) => GameState | null,
    done: (g: GameState) => boolean,
  ) {
    const { state, applied } = await djStrict((g) => (g.round?.token === token ? fn(g) : null));
    if (!applied && !(state && done(state))) {
      const err = new Error("Too late — that round has moved on.");
      setError(err.message);
      throw err;
    }
  }

  // The host's own moves when they also play (FEATURE_HOST_PLAYS). `token`
  // is the round the panel was showing; a tap that lands after the round
  // moved on is ignored rather than applied to the new round.
  const hostLock = (token: string, { index, bet, year }: Placement) =>
    hostMove(
      token,
      (g) => lockPlacement(g, g.hostId, index, bet, year),
      (g) => g.round?.token === token && g.round.activePlayerId === g.hostId && g.round.phase !== "listening",
    );
  const hostChallenge = (token: string, index: number) =>
    hostMove(
      token,
      (g) => submitChallenge(g, g.hostId, index),
      (g) => g.round?.token === token && g.round.challenges.some((c) => c.playerId === g.hostId),
    );

  // Start from the freshest lobby, so a player who joined a moment ago isn't
  // dropped by a start based on an older snapshot.
  async function startRoom() {
    if (!code || starting) return;
    setStarting(true);
    setError(null);
    try {
      const deckMap = loadDeckMap(code);
      // The host is seated inside the same write (FEATURE_HOST_PLAYS).
      const seatHost = FEATURE_HOST_PLAYS && hostSeat.on;
      const river = FEATURE_RIVER && gameMode === "river";
      const { state: started, applied } = await apply((g) => {
        if (g.status !== "lobby") return null;
        const seated = withSettings(seatHost ? addHostPlayer(g, hostSeat.name) : g);
        return river ? startRiver(seated, deckMap) : startGame(seated, deckMap);
      });
      if (!started) throw new Error("This room no longer exists.");
      // River: the first song starts right away ("Next song" plays the rest)
      // — only from the tap that actually started the game.
      const first = applied ? started.river?.round?.token : undefined;
      if (first) playToken(first).catch((e) => setError(String(e)));
    } catch (e) {
      setError(String(e));
    } finally {
      setStarting(false);
    }
  }

  // Start a card on the chosen device — passing device_id activates it, no
  // separate transfer needed (an extra transfer can bounce playback to the
  // wrong device and grey out the Spotify app).
  async function playToken(token: string) {
    if (!code || !deviceId) throw new Error("Pick a playback device first.");
    const card = loadDeckMap(code).get(token);
    if (card) await playUri(deviceId, card.uri);
    setPlaying(true);
  }

  async function playMystery() {
    const token = game?.river?.round?.token ?? game?.round?.token;
    if (!token || !code || !deviceId) {
      setError(!deviceId ? "Pick a playback device first." : null);
      return;
    }
    setPlayBusy(true);
    setError(null);
    try {
      await playToken(token);
    } catch (e) {
      setError(String(e));
    } finally {
      setPlayBusy(false);
    }
  }

  async function pauseMystery() {
    if (!deviceId) return;
    setPlayBusy(true);
    try {
      await fadeAndPause(deviceId);
      setPlaying(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setPlayBusy(false);
    }
  }

  // Reveal stops the music first, then flips the year.
  async function revealMystery() {
    if (deviceId && playing) {
      try {
        await fadeAndPause(deviceId);
      } catch {
        /* reveal anyway */
      }
    }
    setPlaying(false);
    const token = game?.round?.token;
    if (token) await dj((g, d) => (g.round?.token === token ? computeReveal(g, d) : null));
  }

  // Year fix / next turn for the round on screen (a double tap is a no-op).
  const fixYear = (y: number) => {
    const token = game?.round?.token;
    if (token) dj((g) => (g.round?.token === token ? adjustYear(g, y) : null));
  };
  const nextTurn = () => {
    const token = game?.round?.token;
    if (token) dj((g) => commitAndNext(g, token));
  };

  // --- Room controls (FEATURE_ROOM_CONTROLS) ---
  const removeFromRoom = (playerId: string) => dj((g) => removePlayer(g, playerId));
  const endForEveryone = () => dj((g) => endGame(g));
  // The active player is away: their song stops and the next player gets a
  // new card (press Play for it).
  async function skipActive() {
    const token = game?.round?.token;
    if (!token) return;
    if (deviceId && playing) await pause(deviceId).catch(() => {});
    setPlaying(false);
    await dj((g) => skipTurn(g, token));
  }
  const controls = FEATURE_ROOM_CONTROLS
    ? { online, onRemove: removeFromRoom, onEnd: endForEveryone, onSkip: skipActive }
    : undefined;

  // --- River mode (FEATURE_RIVER) ---
  // River writes go through apply like every host move: compare-and-swap on
  // the latest row, one at a time, so answers landing at the same moment are
  // kept and a year fix typed just before "Next song" lands first.
  function riverReveal(token: string) {
    dj((g, d) => revealRiver(g, d, token));
  }

  // Reveal on its own once everyone has answered. Keyed on the round and its
  // readiness, so it fires once per change; if that write fails, the host's
  // "Reveal" button is still there.
  const riverToken = game?.river?.round?.token ?? null;
  const riverReady = !!game && readyToReveal(game, online);
  useEffect(() => {
    if (riverReady && riverToken) riverReveal(riverToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [riverReady, riverToken]);

  // Bank the points, deal the next song and play it (the song keeps playing
  // through the reveal; this replaces it).
  async function riverNext(token: string) {
    setPlayBusy(true);
    setError(null);
    try {
      // Only the call that actually advanced the round starts the next song
      // (a repeated tap is a no-op and mustn't restart it).
      const { state: next, applied } = await djStrict((g) => nextRiver(g, token));
      const t = next?.status === "playing" ? next.river?.round?.token : null;
      if (applied && t) await playToken(t);
    } catch (e) {
      setError(String(e));
    } finally {
      setPlayBusy(false);
    }
  }

  async function riverHostAnswer(token: string, index: number, year: number | null) {
    const { state, applied } = await djStrict((g) =>
      submitRiverAnswer(g, g.hostId, token, index, year),
    );
    const already = state?.river?.round?.token === token && state.hostId in state.river.round.answers;
    if (!applied && !already) {
      const err = new Error("Too late — that song was already revealed.");
      setError(err.message);
      throw err;
    }
  }

  // ----- render -----
  if (authed === null) {
    return <Centered>Loading…</Centered>;
  }

  if (!authed) {
    return (
      <Centered>
        <div className="max-w-sm space-y-6 text-center">
          <h1 className="text-3xl font-black">Host a game</h1>
          <p className="text-white/60">
            Connect your Spotify (Premium) account. Your listening history becomes the
            deck, and this device becomes the DJ.
          </p>
          {SPOTIFY_CLIENT_ID ? (
            <Button onClick={() => beginLogin()}>Connect Spotify</Button>
          ) : (
            <p className="rounded-lg bg-yellow-500/10 p-3 text-sm text-yellow-300">
              Spotify isn&apos;t configured for this deployment yet
              (NEXT_PUBLIC_SPOTIFY_CLIENT_ID is empty).
            </p>
          )}
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      </Centered>
    );
  }

  // Solo game → its own board.
  if (solo && game) {
    return (
      <SoloBoard
        game={game}
        playing={playing}
        playBusy={playBusy}
        playError={playError}
        error={error}
        onPlay={() => soloPlay(current())}
        onPause={soloPause}
        devicePicker={
          <PlaybackPicker
            devices={devices}
            deviceId={deviceId}
            onPick={(id) => {
              setDeviceId(id);
              localStorage.setItem(SOLO_DEVICE_KEY, id);
            }}
            onRefresh={refreshDevices}
            onUseBrowser={useBrowserAsDevice}
          />
        }
        onLock={soloLock}
        onAdjustYear={fixYear}
        onNext={soloNext}
        onClose={closeRoom}
      />
    );
  }

  // A running river game → river board (FEATURE_RIVER).
  if (code && game && game.status !== "lobby" && isRiver(game)) {
    return (
      <RiverBoard
        game={game}
        online={online}
        playing={playing}
        busy={playBusy}
        error={error}
        onPlay={playMystery}
        onPause={pauseMystery}
        onReveal={riverReveal}
        onNext={riverNext}
        onAdjustYear={(token, y) => dj((g) => adjustRiverYear(g, token, y))}
        onHostAnswer={riverHostAnswer}
        onClose={closeRoom}
        controls={controls}
      />
    );
  }

  // In a running game → DJ board.
  if (code && game && game.status !== "lobby") {
    return (
      <DjBoard
        game={game}
        onPlay={playMystery}
        onPause={pauseMystery}
        onReveal={revealMystery}
        onAdjustYear={fixYear}
        onNext={nextTurn}
        onClose={closeRoom}
        onHostLock={hostLock}
        onHostChallenge={hostChallenge}
        controls={controls}
        playing={playing}
        playBusy={playBusy}
        error={error}
      />
    );
  }

  // Lobby (room created, waiting for players).
  if (code && game && game.status === "lobby") {
    const hostJoins =
      FEATURE_HOST_PLAYS && hostSeat.on && !game.players.some((p) => p.id === game.hostId);
    const seated = game.players.length + (hostJoins ? 1 : 0);
    const joinUrl = `${window.location.origin}${withBase(`/join?code=${code}`)}`;
    return (
      <div className="mx-auto w-full max-w-md space-y-6 p-6">
        <h1 className="text-center text-2xl font-black">Lobby</h1>
        <Panel className="flex flex-col items-center text-center">
          <div className="text-sm text-white/50">Scan to join</div>
          <div className="my-3 bg-white p-2 rounded-xl">
            <QrCode value={joinUrl} />
          </div>
          <div className="text-sm text-white/50">or enter code</div>
          <div className="text-5xl font-black tracking-widest">{code}</div>
          <div className="mt-2 break-all text-xs text-white/40">{joinUrl}</div>
        </Panel>
        <div>
          <div className="mb-2 text-sm text-white/50">
            Players ({seated})
          </div>
          <div className="space-y-2">
            {game.players.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2"
              >
                <span className="h-3 w-3 rounded-full" style={{ background: p.color }} />
                <span className="flex-1">{p.name}</span>
                {controls && (
                  <>
                    <OnlineDot online={online} id={p.id} />
                    <RemovePlayer name={p.name} onRemove={() => removeFromRoom(p.id)} />
                  </>
                )}
              </div>
            ))}
            {hostJoins && (
              <div className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2">
                <span className="h-3 w-3 rounded-full bg-white/30" />
                {hostSeat.name.trim() || "Host"}{" "}
                <span className="text-xs text-white/40">(you, joins at start)</span>
              </div>
            )}
            {seated === 0 && (
              <p className="text-sm text-white/40">Waiting for players to join…</p>
            )}
          </div>
        </div>
        {FEATURE_RIVER && (
          <Panel className="space-y-2">
            <div className="text-sm font-semibold">Game mode</div>
            <div className="grid grid-cols-2 gap-2">
              {(["classic", "river"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => updateGameMode(m)}
                  className={`rounded-lg px-3 py-2 text-sm ${
                    gameMode === m ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
                  }`}
                >
                  {m === "classic" ? "Classic" : "River"}
                </button>
              ))}
            </div>
            <p className="text-xs text-white/50">
              {gameMode === "river"
                ? `One shared timeline. Everyone places every song on their phone; it reveals once all have answered. First to ${FEATURE_GAME_LENGTH ? target : WINNING_CARD_COUNT} ${FEATURE_EXACT_YEAR && exactYear === "scored" ? "points" : "correct"} wins.`
                : `Take turns on your own timelines, with tokens and steals. First to ${FEATURE_GAME_LENGTH ? target : WINNING_CARD_COUNT} cards wins.`}
            </p>
          </Panel>
        )}
        {FEATURE_GAME_LENGTH && (
          <Panel className="space-y-2">
            <TargetPicker value={target} onChange={updateTarget} />
            {(() => {
              // A rough "will the deck last?" check for the chosen length.
              const players = seated || 1;
              const river = FEATURE_RIVER && gameMode === "river";
              const needed = river ? target * 4 + 1 : players * (target * 2 + 1);
              return game.deckTokens.length < needed ? (
                <p className="text-xs text-yellow-300">
                  {game.deckTokens.length} songs may run out before anyone gets to {target}.
                  A shorter game would be safer.
                </p>
              ) : null;
            })()}
          </Panel>
        )}
        {FEATURE_EXACT_YEAR && (
          <Panel>
            <ExactYearPicker
              value={exactYear}
              onChange={updateExactYear}
              mode={FEATURE_RIVER && gameMode === "river" ? "river" : "classic"}
            />
          </Panel>
        )}
        {FEATURE_HOST_PLAYS && (
          <Panel className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                checked={hostSeat.on}
                onChange={(e) => updateHostSeat({ ...hostSeat, on: e.target.checked })}
              />
              I&apos;m playing too
            </label>
            {hostSeat.on && (
              <>
                <input
                  value={hostSeat.name}
                  onChange={(e) => updateHostSeat({ ...hostSeat, name: e.target.value })}
                  placeholder="Your name"
                  maxLength={20}
                  className="w-full rounded-lg bg-white/10 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
                />
                <p className="text-xs text-white/50">
                  You&apos;ll get your own turn panel under the DJ controls. Honour
                  system: this device holds the deck, and the Spotify app / lock screen
                  shows what&apos;s playing — don&apos;t peek.
                </p>
              </>
            )}
          </Panel>
        )}
        <PlaybackPicker
          devices={devices}
          deviceId={deviceId}
          onPick={setDeviceId}
          onRefresh={refreshDevices}
          onUseBrowser={useBrowserAsDevice}
        />
        <Button
          className="w-full"
          disabled={seated < 1 || !deviceId || starting}
          onClick={startRoom}
        >
          {seated < 1
            ? "Waiting for a player to join"
            : !deviceId
              ? "Pick a playback device"
              : "Start game"}
        </Button>
        <button onClick={closeRoom} className="w-full text-center text-xs text-white/40 underline">
          close room
        </button>
        {error && <p className="text-sm text-red-400">{error}</p>}
      </div>
    );
  }

  // Setup: build deck + pick device + create room.
  // Spotify stopped returning `product` to new Development Mode apps (Feb
  // 2026), so only warn when we actually know the account isn't Premium.
  const notPremium = !!profile?.product && profile.product !== "premium";
  return (
    <div className="mx-auto w-full max-w-md space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-black">Set up your game</h1>
        <button onClick={() => { logout(); setAuthed(false); }} className="text-xs text-white/40 underline">
          disconnect
        </button>
      </div>

      {profile && (
        <Panel className="flex items-center gap-3">
          <span className="text-sm">
            Signed in as <strong>{profile.display_name ?? profile.id}</strong>
          </span>
        </Panel>
      )}
      {notPremium && (
        <p className="rounded-lg bg-yellow-500/10 p-3 text-sm text-yellow-300">
          Heads up: this account isn&apos;t Premium, so full-track playback won&apos;t
          work. You can still set up a game, but you&apos;ll need a Premium device to play
          songs.
        </p>
      )}

      <Panel className="space-y-3">
        <div className="font-semibold">1. Build your deck</div>
        {FEATURE_PLAYLIST_DECK && !deck && !progress && (
          <div className="grid grid-cols-2 gap-2">
            {(["history", "playlist"] as const).map((src) => (
              <button
                key={src}
                onClick={() => setDeckSource(src)}
                className={`rounded-lg px-3 py-2 text-sm ${
                  deckSource === src ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
                }`}
              >
                {src === "history" ? "My listening" : "One of my playlists"}
              </button>
            ))}
          </div>
        )}
        {deck ? (
          <>
            <p className="text-sm text-accent">✓ {deck.length} songs ready</p>
            {progress?.detail && <p className="text-xs text-white/50">{progress.detail}</p>}
            {deckNote && <p className="text-xs text-white/50">{deckNote}</p>}
            {FEATURE_PLAYLIST_DECK && (
              <button
                onClick={() => {
                  setDeck(null);
                  setDeckNote(null);
                  setProgress(null);
                  setError(null);
                }}
                className="text-xs text-white/40 underline"
              >
                use a different deck
              </button>
            )}
          </>
        ) : FEATURE_PLAYLIST_DECK && deckSource === "playlist" ? (
          <PlaylistPicker
            profileId={profile?.id ?? null}
            onBuilt={(d, note) => {
              setError(
                d.length < WINNING_CARD_COUNT * 2
                  ? `Only ${d.length} songs in that deck — games may run out before anyone reaches ${WINNING_CARD_COUNT}.`
                  : null,
              );
              setDeck(d);
              setDeckNote(note || null);
            }}
          />
        ) : (
          <>
            <Button className="w-full" onClick={handleBuildDeck} disabled={!!progress && progress.stage !== "Deck ready"}>
              {progress ? progress.stage : "Build my deck from Spotify"}
            </Button>
            {progress && (
              <p className="text-xs text-white/50">
                {progress.stage} — {progress.count} songs so far
              </p>
            )}
          </>
        )}
      </Panel>

      <Panel className="space-y-3">
        <div className="font-semibold">2. Choose where songs play</div>
        <PlaybackPicker
          devices={devices}
          deviceId={deviceId}
          onPick={setDeviceId}
          onRefresh={refreshDevices}
          onUseBrowser={useBrowserAsDevice}
        />
      </Panel>

      <Button className="w-full" disabled={!deck} onClick={handleCreateRoom}>
        Create room
      </Button>
      {FEATURE_SOLO && (
        <div className="space-y-1">
          {FEATURE_GAME_LENGTH && <TargetPicker value={target} onChange={updateTarget} />}
          {FEATURE_EXACT_YEAR && (
            <ExactYearPicker value={exactYear} onChange={updateExactYear} mode="solo" />
          )}
          <Button
            variant="ghost"
            className="w-full"
            disabled={!deck || !deviceId}
            onClick={handleSoloStart}
          >
            {!deck ? "Play solo" : !deviceId ? "Play solo (pick a device first)" : "Play solo"}
          </Button>
          <p className="text-center text-xs text-white/40">
            Just you, on this device — no room or other players needed.
          </p>
        </div>
      )}
      {notice && <p className="text-sm text-yellow-300">{notice}</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}

function PlaybackPicker({
  devices,
  deviceId,
  onPick,
  onRefresh,
  onUseBrowser,
}: {
  devices: Device[];
  deviceId: string | null;
  onPick: (id: string) => void;
  onRefresh: () => void;
  onUseBrowser: () => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-white/50">
        {IS_MOBILE
          ? "Open the Spotify app on this phone and play a song for a second so it appears here, then pick it. Keep the Spotify app running in the background while you play."
          : "Open the Spotify app on this (or any) device so it shows up here, then pick it. On a laptop you can also play in this tab."}
      </p>
      <div className="space-y-2">
        {devices.map((d) => (
          <button
            key={d.id}
            onClick={() => onPick(d.id)}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${
              deviceId === d.id ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
            }`}
          >
            <span>{d.name}</span>
            <span className="text-xs text-white/40">{d.type}</span>
          </button>
        ))}
        {devices.length === 0 && (
          <p className="text-sm text-white/40">No devices found yet.</p>
        )}
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" className="flex-1 text-sm" onClick={onRefresh}>
          Refresh devices
        </Button>
        {!IS_MOBILE && (
          <Button variant="ghost" className="flex-1 text-sm" onClick={onUseBrowser}>
            Use this tab
          </Button>
        )}
      </div>
    </div>
  );
}

function DjBoard({
  game,
  onPlay,
  onPause,
  onReveal,
  onAdjustYear,
  onNext,
  onClose,
  onHostLock,
  onHostChallenge,
  controls,
  playing,
  playBusy,
  error,
}: {
  game: GameState;
  onPlay: () => void;
  onPause: () => void;
  onReveal: () => void;
  onAdjustYear: (year: number) => void;
  onNext: () => void;
  onClose: () => void;
  // The host's own moves, when the host is also a player.
  onHostLock: (token: string, placement: Placement) => Promise<void>;
  onHostChallenge: (token: string, index: number) => Promise<void>;
  // FEATURE_ROOM_CONTROLS: presence, remove, end game, skip a turn.
  controls?: RoomControlsProps;
  playing: boolean;
  playBusy: boolean;
  error: string | null;
}) {
  if (game.status === "finished") {
    const winner = game.winnerId ? playerById(game, game.winnerId) : null;
    return (
      <Centered>
        <div className="space-y-4 text-center">
          <div className="text-5xl">{winner ? "🏆" : "🏁"}</div>
          <h1 className="text-3xl font-black">
            {winner ? `${winner.name} wins!` : "Game over — no winner"}
          </h1>
          {winner && (
            <p className="text-white/60">
              {winner.timeline.length >= gameTarget(game)
                ? `First to ${gameTarget(game)} cards.`
                : "Most cards when the game ended."}
            </p>
          )}
          <Button onClick={onClose}>New game</Button>
        </div>
      </Centered>
    );
  }

  const round = game.round;
  const active = round ? playerById(game, round.activePlayerId) : null;
  const reveal = round?.reveal ?? null;
  // Gated, so a host who also joined via /join in this browser sees no
  // change with the flag off.
  const hostIsPlayer = FEATURE_HOST_PLAYS && !!playerById(game, game.hostId);

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs tracking-widest text-white/40">
          room {game.code}
        </span>
        <span className="flex items-center gap-3">
          {controls && <EndGame onEnd={controls.onEnd} />}
          <button onClick={onClose} className="text-xs text-white/40 underline">
            close room
          </button>
        </span>
      </div>
      <div className="text-center">
        <div className="text-xs uppercase tracking-wider text-white/40">Now playing for</div>
        <div className="text-2xl font-black" style={{ color: active?.color }}>
          {active?.name ?? "—"}
        </div>
      </div>

      <Panel className="flex flex-col items-center gap-3">
        {reveal ? (
          <>
            <SongCard card={reveal.card} />
            {(() => {
              const keeper = reveal.keptBy ? playerById(game, reveal.keptBy) : null;
              const msg = !reveal.keptBy
                ? "Wrong spot — discarded."
                : reveal.stolen
                  ? `Stolen by ${keeper?.name}!`
                  : "Correct — card kept!";
              return (
                <div
                  className={`text-lg font-bold ${reveal.keptBy ? "text-accent" : "text-red-400"}`}
                >
                  {msg}
                </div>
              );
            })()}
            <YearResult
              guess={round?.guessYear}
              actual={reveal.card.year}
              scored={exactYearScored(game)}
              correct={reveal.correct}
              who={active?.name}
            />
            {round?.bettingTitleArtist && (
              <div className="text-sm text-white/60">
                Named the song:{" "}
                {reveal.titleArtistCorrect ? "nailed it (+1 token) 🪙" : "not quite"}
              </div>
            )}
            {/* Year override — album.release_date lies on re-releases/compilations. */}
            <YearOverride key={round?.token} year={reveal.card.year} onSet={onAdjustYear} />
            <Button onClick={onNext}>Next turn →</Button>
          </>
        ) : (
          <>
            <div className="text-6xl">{playing ? "🔊" : "🎵"}</div>
            <div className="flex gap-2">
              <Button onClick={onPlay} disabled={playBusy}>
                {playBusy && !playing ? "…" : "▶ Play"}
              </Button>
              <Button variant="ghost" onClick={onPause} disabled={playBusy || !playing}>
                ⏸ Pause
              </Button>
            </div>
            <div className="text-xs text-white/50">
              {playBusy ? "working…" : playing ? "♪ Playing" : "Paused"}
            </div>
            {controls && round?.phase === "listening" && active && (
              <button onClick={controls.onSkip} className="text-xs text-white/50 underline">
                {active.name} is away? Skip their turn
              </button>
            )}
            {/* Show where the active player locked the card, so it can be contested. */}
            {round?.phase === "challenging" && round.proposedIndex !== null && active && (
              <div className="w-full space-y-1">
                <div className="text-center text-xs text-white/50">
                  {active.name} placed it here{guessedYear(round)} — players can challenge, then
                  reveal:
                </div>
                <PlacementPreview cards={active.timeline} index={round.proposedIndex} />
              </div>
            )}
            {round?.phase === "challenging" && (round?.challenges.length ?? 0) > 0 && (
              <div className="text-xs text-yellow-300">
                {round.challenges.length} challenge
                {round.challenges.length === 1 ? "" : "s"} in 🔥
              </div>
            )}
            <Button
              variant="ghost"
              disabled={round?.phase !== "challenging"}
              onClick={onReveal}
            >
              {round?.phase === "challenging"
                ? `Reveal ${active?.name}'s guess`
                : "Waiting for placement…"}
            </Button>
          </>
        )}
      </Panel>

      {hostIsPlayer && round && (
        <TurnPanel
          key={round.token}
          game={game}
          myId={game.hostId}
          onLock={(p) => onHostLock(round.token, p)}
          onChallenge={(i) => onHostChallenge(round.token, i)}
        />
      )}

      <div className="space-y-3">
        {game.players.map((p) => (
          <div key={p.id}>
            <div className="mb-1 flex items-center gap-2 text-sm">
              <span className="h-3 w-3 rounded-full" style={{ background: p.color }} />
              <span className="font-semibold">{p.name}</span>
              <span className="text-white/40">
                {p.timeline.length}/{gameTarget(game)} · {p.tokens}🪙
                {exactYearScored(game) && ` · ${yearPoints(p)} yr pts`}
              </span>
              {controls && (
                <span className="ml-auto flex items-center gap-2">
                  <OnlineDot online={controls.online} id={p.id} />
                  <RemovePlayer name={p.name} onRemove={() => controls.onRemove(p.id)} />
                </span>
              )}
            </div>
            <Timeline cards={p.timeline} />
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}

// "First to N" chips (FEATURE_GAME_LENGTH): cards in classic and solo,
// correct answers in river.
function TargetPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1">
      <div className="text-sm font-semibold">First to</div>
      <div className="grid grid-cols-4 gap-2">
        {GAME_LENGTHS.map((n) => (
          <button
            key={n}
            onClick={() => onChange(n)}
            className={`rounded-lg px-3 py-2 text-sm tabular-nums ${
              value === n ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
            }`}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

// Exact year (FEATURE_EXACT_YEAR): off, optional (for fun) or required
// (scored).
function ExactYearPicker({
  value,
  onChange,
  mode,
}: {
  value: ExactYearSetting;
  onChange: (v: ExactYearSetting) => void;
  mode: "classic" | "river" | "solo";
}) {
  const choices: [ExactYearSetting, string][] = [
    ["off", "Off"],
    ["optional", "Optional"],
    ["scored", "Required"],
  ];
  const about =
    value === "optional"
      ? "After picking a spot, players can also guess the exact year, just for fun."
      : value === "scored"
        ? mode === "river"
          ? "Everyone also names the exact year. The right spot is 1 point, plus 3 for the exact year or 1 for one year off, so a song is worth up to 4."
          : mode === "solo"
            ? "You also name the exact year: +3 year points for the exact year, +1 for one year off."
            : "The player placing also names the exact year: +3 year points for the exact year, +1 for one year off. Cards still win; year points only decide a tie when the songs run out or the host ends the game."
        : null;
  return (
    <div className="space-y-1">
      <div className="text-sm font-semibold">Exact year</div>
      <div className="grid grid-cols-3 gap-2">
        {choices.map(([v, label]) => (
          <button
            key={v}
            onClick={() => onChange(v)}
            className={`rounded-lg px-3 py-2 text-sm ${
              value === v ? "bg-accent/20 ring-1 ring-accent" : "bg-white/5"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {about && <p className="text-xs text-white/50">{about}</p>}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">{children}</main>
  );
}
