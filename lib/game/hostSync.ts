// Host-side reconciliation between local writes and the realtime echo.
// Plain class (no React) so it can be unit-tested.
//
// Rules:
// - save(next) applies `next` locally at once, then writes it. Writes are
//   chained, so they reach the server in the order they were made.
// - An echo that equals one of our pending writes *other than the newest* is
//   an old copy of our own state: ignored (we're already past it).
// - Any other echo is the server's latest state (the newest own write, or a
//   player's write): applied, and pending writes up to it are cleared.
// - A failed write is dropped; if nothing newer was made since, the local view
//   falls back to the last state the server confirmed.
// - The initial load only applies if nothing (echo or save) got there first.
// - refresh() (a device waking up, coming back online) re-reads the row in
//   case echoes were missed; it applies only if nothing happened meanwhile
//   and no write of ours is pending.
import type { GameState } from "./types";

export interface GameIO {
  load(code: string): Promise<GameState | null>;
  save(state: GameState): Promise<void>;
  subscribe(code: string, onChange: (state: GameState) => void): () => void;
}

// Postgres jsonb reorders object keys, so compare states canonically.
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
      : v,
  );
}

export class HostSync {
  private latest: GameState | null = null;
  private confirmed: GameState | null = null;
  private pending: { key: string; state: GameState }[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private active = false;
  private epoch = 0; // bumps on every echo, save, adopt and refresh request

  constructor(
    readonly code: string,
    private readonly io: GameIO,
    private readonly onState: (state: GameState) => void,
  ) {}

  start(): () => void {
    this.active = true;
    this.io
      .load(this.code)
      .then((s) => {
        if (s && this.active && this.latest === null) {
          this.confirmed = s;
          this.set(s);
        }
      })
      .catch(() => {
        /* the subscription (or the next save) will catch up */
      });
    const unsub = this.io.subscribe(this.code, (s) => this.onEcho(s));
    return () => {
      this.active = false;
      unsub();
    };
  }

  current(): GameState | null {
    return this.latest;
  }

  refresh(): void {
    if (!this.active || this.pending.length) return;
    const seen = ++this.epoch; // a later refresh supersedes this one too
    this.io
      .load(this.code)
      .then((s) => {
        if (s && this.active && this.epoch === seen && this.pending.length === 0) {
          this.confirmed = s;
          this.set(s);
        }
      })
      .catch(() => {
        /* still offline: the next wake-up or echo will catch up */
      });
  }

  // Take a state that's already on the server (written by someone else's
  // code path, e.g. a compare-and-swap update) without writing it again.
  adopt(state: GameState): void {
    if (state.code !== this.code) return;
    this.epoch++;
    this.pending = [];
    this.confirmed = state;
    this.set(state);
  }

  save(next: GameState): Promise<void> {
    const entry = { key: canonical(next), state: next };
    this.epoch++;
    this.pending.push(entry);
    this.set(next);
    const write = this.chain.then(() => this.io.save(next));
    this.chain = write.catch(() => undefined);
    return write.then(
      () => {
        if (this.pending.includes(entry)) this.confirmed = next;
      },
      (err) => {
        const wasNewest = this.pending[this.pending.length - 1] === entry;
        this.pending = this.pending.filter((p) => p !== entry);
        if (wasNewest && this.latest === next) {
          const fallback = this.pending.at(-1)?.state ?? this.confirmed;
          if (fallback) this.set(fallback);
        }
        throw err;
      },
    );
  }

  private onEcho(s: GameState): void {
    if (!this.active) return;
    this.epoch++;
    const key = canonical(s);
    const idx = this.pending.findIndex((p) => p.key === key);
    if (idx !== -1 && idx < this.pending.length - 1) {
      // An older copy of our own write: we're already past it.
      this.pending.splice(0, idx + 1);
      return;
    }
    if (idx !== -1) this.pending = [];
    this.confirmed = s;
    this.set(s);
  }

  private set(s: GameState): void {
    this.latest = s;
    if (this.active) this.onState(s);
  }
}
