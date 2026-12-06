// Keeps one device's view of a room up to date, and only ever moving forward.
//
// Realtime alone isn't enough: a phone's socket dies in the background (iOS
// especially) and missed changes are never replayed, so a screen can sit on a
// round that ended long ago. The feed merges four sources, each tagged with
// the row's version (`updated_at`, bumped by a trigger on every write):
// - realtime echoes;
// - a cheap poll of just the version every few seconds while the page is
//   visible, fetching the full row only when it has changed;
// - an immediate poll when the page becomes visible again or comes back online;
// - this device's own writes (offer), shown at once instead of waiting for
//   their echo.
// A state is applied only if its version is newer than the last one shown, so
// a slow read can never put an older state back on screen.
// Plain class (no React), so it can be unit-tested.
import type { GameState } from "./types";

export interface FeedIO {
  load(): Promise<{ state: GameState; version: string } | null>;
  loadVersion(): Promise<string | null>;
  subscribe(onChange: (state: GameState, version?: string) => void): () => void;
}

// `updated_at` as exact microseconds since the epoch. Postgres trims trailing
// zeros from the fraction and Date.parse drops microseconds, so neither string
// order nor Date.parse alone orders two writes in the same millisecond.
export function parseVersion(ts: string | null | undefined): number {
  const m =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
      (ts ?? "").trim(),
    );
  if (!m) return Number.NaN;
  const [, date, time, frac = "", rawOffset = "Z"] = m;
  const offset =
    rawOffset.toUpperCase() === "Z"
      ? "Z"
      : rawOffset.length === 3
        ? `${rawOffset}:00`
        : rawOffset.includes(":")
          ? rawOffset
          : `${rawOffset.slice(0, 3)}:${rawOffset.slice(3)}`;
  const seconds = Date.parse(`${date}T${time}${offset}`) / 1000;
  if (!Number.isFinite(seconds)) return Number.NaN;
  return seconds * 1e6 + Number(frac.padEnd(6, "0").slice(0, 6));
}

export class RoomFeed {
  private last = Number.NEGATIVE_INFINITY;
  private active = false;
  private polling = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly io: FeedIO,
    private readonly onState: (state: GameState) => void,
    private readonly pollMs = 4000,
    // A request stuck across sleep or a dead network gives up after this, so
    // it can't block later checks.
    private readonly timeoutMs = 8000,
  ) {}

  start(): () => void {
    this.active = true;
    const unsub = this.io.subscribe((s, v) => this.offer(s, v));
    void this.poll();
    this.schedule();
    const onWake = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void this.poll();
      }
    };
    if (typeof window !== "undefined") {
      document.addEventListener("visibilitychange", onWake);
      window.addEventListener("online", onWake);
      window.addEventListener("focus", onWake);
    }
    return () => {
      this.active = false;
      if (this.timer) clearTimeout(this.timer);
      unsub();
      if (typeof window !== "undefined") {
        document.removeEventListener("visibilitychange", onWake);
        window.removeEventListener("online", onWake);
        window.removeEventListener("focus", onWake);
      }
    };
  }

  // A state with its version: shown if it's newer than what's on screen.
  offer(state: GameState, version?: string): void {
    if (!this.active) return;
    const v = parseVersion(version);
    if (Number.isNaN(v) || v <= this.last) return;
    this.last = v;
    this.onState(state);
  }

  // Check now. One check at a time: asking while one runs queues one more
  // (it may have started before the change being asked about).
  async poll(): Promise<void> {
    if (!this.active) return;
    if (this.polling) {
      this.again = true;
      return;
    }
    this.polling = true;
    try {
      const version = await this.timed(this.io.loadVersion());
      if (version && parseVersion(version) > this.last) {
        const row = await this.timed(this.io.load());
        if (row) this.offer(row.state, row.version);
      }
    } catch {
      /* offline, paused or timed out: the next poll or wake-up tries again */
    } finally {
      this.polling = false;
      if (this.again && this.active) {
        this.again = false;
        void this.poll();
      }
    }
  }

  private timed<T>(p: Promise<T>): Promise<T> {
    if (!this.timeoutMs) return p;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), this.timeoutMs);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }

  private schedule(): void {
    if (!this.pollMs || !this.active) return;
    this.timer = setTimeout(async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        await this.poll();
      }
      this.schedule();
    }, this.pollMs);
  }
}
