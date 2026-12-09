import { describe, expect, it, vi } from "vitest";

import { SearchCache } from "../src/search-cache.js";

describe("SearchCache (one platform's search results, shared by every reader)", () => {
  const setup = (opts: { ttlMs?: number; staleMs?: number; max?: number } = {}) => {
    let now = 0;
    const cache = new SearchCache<string[]>({ ttlMs: 1000, staleMs: 10_000, max: 3, ...opts }, () => now);
    return { cache, tick: (ms: number) => (now += ms) };
  };

  it("makes one upstream call for identical searches at the same time", async () => {
    const { cache } = setup();
    let resolve!: (v: string[]) => void;
    const load = vi.fn(() => new Promise<string[]>((r) => (resolve = r)));
    const a = cache.get("x\0gta 6", load);
    const b = cache.get("x\0gta 6", load);
    resolve(["post"]);
    expect(await a).toEqual(["post"]);
    expect(await b).toEqual(["post"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("serves results until they expire, then asks again", async () => {
    const { cache, tick } = setup();
    const load = vi.fn(async () => ["post"]);
    await cache.get("k", load);
    tick(999);
    await cache.get("k", load);
    expect(load).toHaveBeenCalledTimes(1);
    tick(2);
    await cache.get("k", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never keeps an error: the next search tries again", async () => {
    const { cache } = setup();
    const load = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce(["post"]);
    await expect(cache.get("k", load)).rejects.toThrow("busy");
    expect(await cache.get("k", load)).toEqual(["post"]);
  });

  it("answers with expired results when the platform fails, up to staleMs", async () => {
    const { cache, tick } = setup();
    await cache.get("k", async () => ["old"]);
    tick(5000);
    expect(await cache.get("k", async () => Promise.reject(new Error("X rate limit")))).toEqual(["old"]);
    tick(6000);
    await expect(cache.get("k", async () => Promise.reject(new Error("X rate limit")))).rejects.toThrow("X rate limit");
  });

  it("keeps at most `max` entries, dropping the least recently used", async () => {
    const { cache } = setup();
    const load = vi.fn(async () => ["v"]);
    for (const k of ["a", "b", "c"]) await cache.get(k, load);
    await cache.get("a", load); // a is now the most recent
    await cache.get("d", load); // drops b
    load.mockClear();
    await cache.get("a", load);
    await cache.get("b", load);
    expect(load).toHaveBeenCalledTimes(1); // only b was gone
  });
});
