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
