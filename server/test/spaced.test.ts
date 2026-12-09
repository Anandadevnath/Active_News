import { describe, expect, it } from "vitest";

import { spaced, urgently } from "../src/sources/spaced.js";

describe("spaced queue", () => {
  it("runs one task at a time, at least gapMs apart", async () => {
    const queue = spaced(30);
    const starts: number[] = [];
    const task = () => queue(async () => void starts.push(Date.now()));
    await Promise.all([task(), task(), task()]);
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(25);
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(25);
  });

  it("lets a reader's search go ahead of background work already waiting", async () => {
    const queue = spaced(10);
    const order: string[] = [];
    const job = (name: string) => queue(async () => void order.push(name));
    const done = [job("feed 1"), job("feed 2"), job("feed 3"), urgently(() => job("search"))];
    await Promise.all(done);
    expect(order).toEqual(["feed 1", "search", "feed 2", "feed 3"]); // feed 1 had already started
  });

  it("keeps going after a task fails", async () => {
    const queue = spaced(1);
    await expect(queue(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await queue(async () => "ok")).toBe("ok");
  });
});

describe("limiter", () => {
  it("runs at most max tasks at once and lets urgent tasks skip waiting background ones", async () => {
    const { limiter, urgently } = await import("../src/sources/spaced.js");
    const run = limiter(2);
    let active = 0;
    let peak = 0;
    const order: string[] = [];
    const releases: (() => void)[] = [];
    const task = (name: string) => () =>
      new Promise<void>((done) => {
        active += 1;
        peak = Math.max(peak, active);
        order.push(name);
        releases.push(() => {
          active -= 1;
          done();
        });
      });
    const all = [run(task("a")), run(task("b")), run(task("bg")), urgently(() => run(task("reader")))];
    while (order.length < 4) {
      await new Promise((r) => setTimeout(r, 0));
      releases.shift()?.();
    }
    releases.forEach((r) => r());
    await Promise.all(all);
    expect(peak).toBe(2);
    expect(order).toEqual(["a", "b", "reader", "bg"]);
  });
});
