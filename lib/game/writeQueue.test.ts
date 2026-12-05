import { describe, expect, it } from "vitest";
import { SkippedWrite, createWriteQueue } from "./writeQueue";

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createWriteQueue", () => {
  it("runs writes one at a time, in order", async () => {
    const enqueue = createWriteQueue();
    const log: string[] = [];
    const first = deferred();
    const a = enqueue(async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
    });
    const b = enqueue(async () => {
      log.push("b");
    });
    await Promise.resolve();
    expect(log).toEqual(["a start"]);
    first.resolve();
    await Promise.all([a, b]);
    expect(log).toEqual(["a start", "a end", "b"]);
  });

  it("skips writes queued behind a failure, but not later ones", async () => {
    const enqueue = createWriteQueue();
    const fix = deferred();
    const ran: string[] = [];
    const yearFix = enqueue(() => fix.promise);
    const next = enqueue(async () => {
      ran.push("next");
    });
    fix.reject(new Error("network"));
    await expect(yearFix).rejects.toThrow("network");
    await expect(next).rejects.toBeInstanceOf(SkippedWrite);
    const retry = enqueue(async () => {
      ran.push("retry");
      return 42;
    });
    await expect(retry).resolves.toBe(42);
    expect(ran).toEqual(["retry"]);
  });
});
