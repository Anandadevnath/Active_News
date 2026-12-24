import { beforeEach, describe, expect, it, vi } from "vitest";

import { Searcher } from "../src/search.js";
import type { SourceDef } from "../src/sources/index.js";
import { NewsStore } from "../src/store.js";
import type { Platform, RawItem } from "../src/types.js";
import { item } from "./fake-sources.js";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Searcher", () => {
  it("combines collected matches with live platform search and caches the result", async () => {
    const live = vi.fn(async () => [item("https://live/1", 5, "youtube", "Mars landing live")]);
    const sources = {
      hackernews: { intervalMs: 1000, fetch: async () => ({ items: [item("https://pool/1", 9, "hackernews", "Mars rover news"), item("https://pool/2", 9, "hackernews", "Other")], next: null }) },
      youtube: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: live },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const searcher = new Searcher(store, sources);

    const result = await searcher.search("mars", "all", 0);
    expect(result.items.map((i) => i.url)).toEqual(["https://pool/1", "https://live/1"]);
    await searcher.search("MARS", "all", 0);
    expect(live.mock.calls.filter((c: unknown[]) => c[1] === 0)).toHaveLength(1);
    expect(live).toHaveBeenCalledWith("mars", 1, "hot"); // the next page is built in the background
  });

  it("asks a failed platform again on the next search instead of serving the cached error", async () => {
    const live = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue([item("https://live/1", 5, "youtube", "Mars live")]);
    const sources = { youtube: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: live } } satisfies Partial<Record<Platform, SourceDef>>;
    const searcher = new Searcher(new NewsStore(sources), sources);
    expect((await searcher.search("mars", "all", 0)).errors).toEqual([{ platform: "youtube", error: "busy" }]);
    const again = await searcher.search("mars", "all", 0);
    expect(again.errors).toEqual([]);
    expect(again.items.map((i) => i.url)).toEqual(["https://live/1"]);
  });

  it("keeps a search that outran the 25s limit running, so the same search next time answers from it", async () => {
    let finish = (_: RawItem[]) => {};
    const live = vi.fn((_q: string, page: number) => (page === 0 ? new Promise<RawItem[]>((r) => (finish = r)) : Promise.resolve([])));
    const sources = { mastodon: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: live } } satisfies Partial<Record<Platform, SourceDef>>;
    const searcher = new Searcher(new NewsStore(sources), sources);
    vi.useFakeTimers();
    try {
      const first = searcher.search("mars", "mastodon", 0);
      await vi.advanceTimersByTimeAsync(25_000);
      expect((await first).errors).toEqual([{ platform: "mastodon", error: "timed out after 25s" }]);
      finish([item("https://mastodon/1", 5, "mastodon", "Mars late")]);
      await vi.advanceTimersByTimeAsync(2 * 60_000 + 1); // past the page cache, so the platform is asked again
      const again = await searcher.search("mars", "mastodon", 0);
      expect(again.items.map((i) => i.url)).toEqual(["https://mastodon/1"]);
      expect(live.mock.calls.filter((c) => c[1] === 0)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers a fast request with what quick platforms found, then the full page on the next ask", async () => {
    let finishSlow = (_: RawItem[]) => {};
    const sources = {
      hackernews: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: async () => [item("https://hn/1", 5, "hackernews", "Mars quick")] },
      bluesky: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: (_q: string, page: number) => (page === 0 ? new Promise<RawItem[]>((r) => (finishSlow = r)) : Promise.resolve([])) },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const searcher = new Searcher(new NewsStore(sources), sources);
    vi.useFakeTimers();
    try {
      for (const sort of ["hot", "latest"] as const) {
        const quick = searcher.search("mars", "all", 0, sort, true);
        await vi.advanceTimersByTimeAsync(1_500);
        expect(await quick).toMatchObject({ partial: true, pending: ["bluesky"] });
        expect((await quick).items.map((i) => i.url)).toEqual(["https://hn/1"]);
        const full = searcher.search("mars", "all", 0, sort);
        finishSlow([item("https://x/1", 5, "bluesky", "Mars slow")]);
        const page = await full;
        expect(page.partial).toBeUndefined();
        expect(page.items.map((i) => i.url).sort()).toEqual(["https://hn/1", "https://x/1"]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps old live results like the platform's own search, ranked below newer ones", async () => {
    const old = { ...item("https://old", 1, "mastodon", "storm"), publishedAt: "2020-01-01T00:00:00Z" };
    const undated = item("https://undated", 1, "mastodon", "storm");
    const sources = {
      mastodon: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: async () => [old, undated] },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const result = await new Searcher(new NewsStore(sources), sources).search("storm", "all", 0);
    expect(result.items.map((i) => i.url)).toEqual(["https://undated", "https://old"]);
  });

  it("orders newest first for latest, passes the sort to the platform, and caches each sort separately", async () => {
    const live = vi.fn(async () => [
      { ...item("https://old-hot", 90, "mastodon", "storm"), publishedAt: "2026-01-01T00:00:00Z" },
      { ...item("https://new-cold", 1, "mastodon", "storm"), publishedAt: "2026-06-01T00:00:00Z" },
    ]);
    const sources = {
      mastodon: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: live },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const searcher = new Searcher(new NewsStore(sources), sources);
    const latest = await searcher.search("storm", "all", 0, "latest");
    expect(latest.items.map((i) => i.url)).toEqual(["https://new-cold", "https://old-hot"]);
    expect(live).toHaveBeenCalledWith("storm", 0, "latest");
    await searcher.search("storm", "all", 0, "hot");
    expect(live.mock.calls.filter((c: unknown[]) => c[1] === 0 && c[2] === "hot")).toHaveLength(1);
  });

  it("ranks hot results by how many keywords they match, then by heat", async () => {
    const live = async () => [item("https://hot-loose", 90, "mastodon", "anime website"), item("https://cold-exact", 1, "mastodon", "make an anime website")];
    const sources = {
      mastodon: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: live },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const result = await new Searcher(new NewsStore(sources), sources).search("how to make anime website", "all", 0);
    expect(result.items.map((i) => i.url)).toEqual(["https://cold-exact", "https://hot-loose"]);
  });

  it("finds questions in the collected pool by their keywords", async () => {
    const sources = {
      hackernews: { intervalMs: 1000, fetch: async () => ({ items: [item("https://pool/rice", 9, "hackernews", "Why are rice prices still high?")], next: null }) },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const result = await new Searcher(store, sources).search("why is rice price rising", "all", 0);
    expect(result.items.map((i) => i.url)).toEqual(["https://pool/rice"]);
  });

  it("finds a story collected after the same search was made before", async () => {
    let t = 0;
    let batch = [item("https://pool/1", 9, "hackernews", "Mars rover news")];
    const sources = { hackernews: { intervalMs: 1000, fetch: async () => ({ items: batch, next: null }) } } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const searcher = new Searcher(store, sources, () => t);
    expect((await searcher.search("mars", "all", 0)).items).toHaveLength(1);
    batch = [item("https://pool/2", 9, "hackernews", "Mars landing")];
    await store.refresh("hackernews");
    t += 2 * 60_000; // past the page cache
    expect((await searcher.search("mars", "all", 0)).items.map((i) => i.url).sort()).toEqual(["https://pool/1", "https://pool/2"]);
  });

  it("reports a failing platform without failing the search", async () => {
    const sources = {
      bluesky: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: async () => { throw new Error("NEED_LOGIN"); } },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const result = await new Searcher(new NewsStore(sources), sources).search("x", "all", 0);
    expect(result).toEqual({ items: [], hasMore: true, errors: [{ platform: "bluesky", error: "NEED_LOGIN" }] }); // asked again, it may have some
  });
});
