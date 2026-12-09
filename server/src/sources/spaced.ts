import { AsyncLocalStorage } from "node:async_hooks";

const urgent = new AsyncLocalStorage<boolean>();

/** Runs `fn` as a reader's request: its tasks on every spaced queue go ahead of background work (feed polling) waiting there. */
export function urgently<T>(fn: () => Promise<T>): Promise<T> {
  return urgent.run(true, fn);
}

interface Waiting {
  run: () => Promise<unknown>;
  urgent: boolean;
}

/**
 * A one-at-a-time queue: each task starts at least `gapMs` after the previous one finished (for sites with request
 * limits). Tasks queued inside urgently() start before waiting background tasks, in the order they came.
 */
export function spaced(gapMs: number): <T>(task: () => Promise<T>) => Promise<T> {
  const waiting: Waiting[] = [];
  let busy = false;

  const next = async (): Promise<void> => {
    const job = waiting.shift();
    if (!job) {
      busy = false;
      return;
    }
    await job.run().catch(() => undefined); // the caller gets the error; the queue carries on
    setTimeout(() => void next(), gapMs);
  };

  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const isUrgent = urgent.getStore() === true;
      const job: Waiting = { run: () => task().then(resolve, (err: unknown) => (reject(err), Promise.reject(err))), urgent: isUrgent };
      const firstBackground = isUrgent ? waiting.findIndex((w) => !w.urgent) : -1;
      if (firstBackground === -1) waiting.push(job);
      else waiting.splice(firstBackground, 0, job);
      if (!busy) {
        busy = true;
        void next();
      }
    });
}

/**
 * A semaphore: at most `max` tasks run at once, the rest wait. Tasks queued inside urgently() start before waiting
 * background tasks, so a reader's search never waits behind a feed refresh of hundreds of links.
 */
export function limiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: { start: () => void; urgent: boolean }[] = [];
  return async (task) => {
    if (active < max) active += 1;
    else {
      const isUrgent = urgent.getStore() === true;
      // a finishing task hands its slot straight over, so `active` never goes past max
      await new Promise<void>((start) => {
        const firstBackground = isUrgent ? waiting.findIndex((w) => !w.urgent) : -1;
        waiting.splice(firstBackground === -1 ? waiting.length : firstBackground, 0, { start, urgent: isUrgent });
      });
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next.start();
      else active -= 1;
    }
  };
}
