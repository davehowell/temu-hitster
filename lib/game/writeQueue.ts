// Runs async writes one after another, in the order they were queued. If a
// write fails, anything that was queued while it was in flight is skipped
// (it was meant to build on the failed change — e.g. "Next song" right after
// a year fix that didn't save). Writes queued after the failure run normally.
export class SkippedWrite extends Error {
  constructor() {
    super("An earlier change didn't save, so this was skipped — try again.");
  }
}

export function createWriteQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  let failures = 0;
  return <T>(task: () => Promise<T>): Promise<T> => {
    const seen = failures;
    const run = chain.then(() => {
      if (failures !== seen) throw new SkippedWrite();
      return task();
    });
    chain = run.catch((e) => {
      if (!(e instanceof SkippedWrite)) failures++;
    });
    return run;
  };
}
