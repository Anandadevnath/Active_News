import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourceDef } from "../src/sources/index.js";
import { NewsStore } from "../src/store.js";
import type { Page, Platform, RawItem } from "../src/types.js";
import { item, pagedSource } from "./fake-sources.js";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("NewsStore pool", () => {
  it("refresh merges new stories and reports how many were added", async () => {
    let batch = [item("https://a"), item("https://b")];
    const store = new NewsStore({ hackernews: { intervalMs: 1000, fetch: async () => ({ items: batch, next: null }) } });
    const added: number[] = [];
    store.on("new", ({ added: n }) => added.push(n));
    await store.refresh("hackernews");
    batch = [item("https://c"), item("https://a")];
    await store.refresh("hackernews");
    expect(store.items("hackernews").map((i) => i.url).sort()).toEqual(["https://a", "https://b", "https://c"]);
    expect(added).toEqual([1]); // first load is not "new"
  });

  it("replaceOnRefresh drops stories the platform no longer lists", async () => {
    let batch = [item("https://a"), item("https://b")];
    const store = new NewsStore({ "4chan": { intervalMs: 1000, replaceOnRefresh: true, fetch: async () => ({ items: batch, next: null }) } });
    await store.refresh("4chan");
    batch = [item("https://b")];
    await store.refresh("4chan");
    expect(store.items("4chan").map((i) => i.url)).toEqual(["https://b"]);
  });

  it("keeps the last good stories when a refresh fails", async () => {
    let fail = false;
    const store = new NewsStore({
      hackernews: { intervalMs: 1000, fetch: async () => { if (fail) throw new Error("down"); return { items: [item("https://a")], next: null }; } },
    });
    await store.refresh("hackernews");
    fail = true;
    await store.refresh("hackernews");
    expect(store.statuses()[0]).toMatchObject({ error: "down", count: 1, refreshing: false });
    expect(store.items()).toHaveLength(1);
  });

  it("feed pulls deeper pages as the reader scrolls, until the source is exhausted", async () => {
    const source = pagedSource(3, 20);
    const store = new NewsStore({ hackernews: source });
    const first = await store.feed("all", 0, 30);
    expect(first.items).toHaveLength(30);
    expect(first.hasMore).toBe(true);
    const second = await store.feed("all", 30, 30);
    expect(second.items).toHaveLength(30);
    expect(second.hasMore).toBe(false);
    expect(source.calls).toEqual([null, "1", "2"]);
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(60);
  });

  it("reads past deep pages it already holds (restored from a snapshot) instead of answering an empty page", async () => {
    const source = pagedSource(6, 20);
    const before = new NewsStore({ hackernews: source });
    await before.refresh("hackernews");
    await before.loadMore("hackernews");
    await before.loadMore("hackernews"); // pages 0-2 collected
    const snap = JSON.parse(JSON.stringify(before.snapshot()));
    const after = new NewsStore({ hackernews: pagedSource(6, 20) });
    after.restore(snap); // 60 stories, but the cursor starts over at the top
    const deep = await after.feed("hackernews", 60, 20);
    expect(deep.items).toHaveLength(20);
    expect(deep.items.every((i) => !snap.pools.hackernews.some((r: RawItem) => r.url === i.url))).toBe(true);
  });

  it("keeps deep scrolling mixed: a small platform pages in even when another has a big pool", async () => {
    const big = { intervalMs: 1000, fetch: async (): Promise<Page> => ({ items: Array.from({ length: 150 }, (_, i) => item(`https://4chan/${i}`, 1, "4chan")), next: null }) };
    const paged = pagedSource(10, 20, "youtube");
    const store = new NewsStore({ "4chan": big, youtube: paged });
    await store.refresh("4chan");
    await store.refresh("youtube");
    const deep = await store.feed("all", 90, 30);
    expect(deep.items.some((i) => i.platform === "youtube")).toBe(true);
    expect(paged.calls.length).toBeGreaterThan(1);
  });

  it("starts a slow platform's next page earlier when it reads further ahead", async () => {
    const plain = pagedSource(10, 20, "bluesky");
    const ahead = { ...pagedSource(10, 20, "bluesky"), readAhead: 60 };
    for (const source of [plain, ahead]) {
      const store = new NewsStore({ bluesky: source });
      await store.refresh("bluesky");
      await store.loadMore("bluesky");
      await store.loadMore("bluesky"); // 60 stories collected
      source.calls.length = 0;
      await store.feed("bluesky", 0, 10); // reader is 50 stories from the end
    }
    expect(plain.calls).toEqual([]);
    expect(ahead.calls).toEqual(["3"]);
  });

  it("answers a page the quick platforms filled without waiting for a slow one", async () => {
    const slow = { intervalMs: 1000, fetch: () => new Promise<Page>(() => {}) }; // never answers
    const store = new NewsStore({ hackernews: pagedSource(1, 40), bluesky: slow });
    const started = Date.now();
    const page = await store.feed("all", 0, 30);
    expect(page.items).toHaveLength(30);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("holds a filled deeper page only briefly for a slow platform, so scrolling does not stall", async () => {
    const slow = { intervalMs: 1000, fetch: () => new Promise<Page>(() => {}) }; // never answers
    const store = new NewsStore({ hackernews: pagedSource(1, 90), bluesky: slow });
    await store.refresh("hackernews");
    const started = Date.now();
    const page = await store.feed("all", 30, 30);
    expect(page.items).toHaveLength(30);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("serves a recent snapshot after a restart and ignores an old or outdated one", async () => {
    let t = 1_000_000_000;
    const sources = { hackernews: pagedSource(1, 3), mastodon: pagedSource(1, 2, "mastodon") };
    const before = new NewsStore(sources, () => t);
    await before.refresh("hackernews");
    const snap = JSON.parse(JSON.stringify(before.snapshot()));
    t += 5 * 60_000;
    const after = new NewsStore(sources, () => t);
    after.restore(snap);
    expect(after.items("hackernews")).toHaveLength(3);
    expect(after.statuses().find((s) => s.platform === "hackernews")?.count).toBe(3);
    expect(sources.hackernews.calls).toEqual([null]); // served from the snapshot, not fetched again
    const stale = new NewsStore(sources, () => t + 25 * 60 * 60_000);
    stale.restore(snap);
    stale.restore({ ...snap, at: t, version: 0 });
    stale.restore(null);
    expect(stale.items()).toHaveLength(0);
  });

  it("retries an empty platform after 30 s when its refresh fails, instead of waiting its full interval", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const flaky: SourceDef = { intervalMs: 60 * 60_000, fetch: async () => (calls += 1) === 1 ? Promise.reject(new Error("down")) : { items: [item("https://hn/1")], next: null } };
      const store = new NewsStore({ hackernews: flaky });
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.statuses().find((s) => s.platform === "hackernews")?.error).toBe("down");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(calls).toBe(2);
      expect(store.statuses().find((s) => s.platform === "hackernews")).toMatchObject({ error: null, count: 1 });
      store.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one retry chain per failing empty platform and clears it on stop", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const down: SourceDef = { intervalMs: 5 * 60_000, fetch: async () => ((calls += 1), Promise.reject(new Error("down"))) };
      const store = new NewsStore({ hackernews: down });
      store.start();
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      const firstHour = calls;
      expect(firstHour).toBeLessThanOrEqual(1 + 120 + 12); // initial + 30 s retries + 5 min intervals
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(calls - firstHour).toBeLessThanOrEqual(120 + 12); // not growing hour over hour
      store.stop();
      const stopped = calls;
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(calls).toBe(stopped);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds a live stream's stories at once, announces them, and closes the stream on stop", async () => {
    let push: (items: RawItem[]) => void = () => {};
    const stopLive = vi.fn();
    const source: SourceDef = { ...pagedSource(1, 5), live: (p) => ((push = p), stopLive) };
    const store = new NewsStore({ hackernews: source });
    const added: number[] = [];
    store.on("new", (e: { added: number }) => added.push(e.added));
    store.start();
    await vi.waitFor(() => expect(store.statuses()[0]!.count).toBe(5));
    push([item("https://hn/live", 1)]);
    expect(store.statuses()[0]!.count).toBe(6);
    expect(added).toEqual([1]);
    store.stop();
    expect(stopLive).toHaveBeenCalled();
  });

  it("runs one fetch per platform at a time", async () => {
    const source = pagedSource(1, 5);
    const store = new NewsStore({ hackernews: source });
    await Promise.all([store.refresh("hackernews"), store.refresh("hackernews"), store.loadMore("hackernews")]);
    expect(source.calls).toEqual([null]);
  });

  it("detects rising stories across refreshes", async () => {
    let t = 0;
    let score = 10;
    const store = new NewsStore(
      { hackernews: { intervalMs: 1000, fetch: async () => ({ items: [item("https://a", 500), item("https://b", score)], next: null }) } },
      () => t,
    );
    await store.refresh("hackernews");
    t += 3_600_000;
    score = 100;
    await store.refresh("hackernews");
    const byUrl = Object.fromEntries(store.items().map((i) => [i.url, i]));
    expect(byUrl["https://b"]!.rising).toBe(true);
    expect(byUrl["https://a"]!.rising).toBe(false);
  });

  it("keeps a story rising when a deeper page or a live push comes in after the refresh", async () => {
    let t = 0;
    let score = 10;
    let push: (items: RawItem[]) => void = () => {};
    const store = new NewsStore(
      {
        hackernews: {
          intervalMs: 1000,
          fetch: async (cursor) => (cursor ? { items: [item("https://deep", 5)], next: null } : { items: [item("https://a", 500), item("https://b", score)], next: "1" }),
          live: (p) => ((push = p), () => {}),
        },
      },
      () => t,
    );
    store.start();
    await vi.waitFor(() => expect(store.items()).toHaveLength(2));
    t += 3_600_000;
    score = 100;
    await store.refresh("hackernews");
    await store.loadMore("hackernews");
    push([item("https://live", 1)]);
    store.stop();
    expect(store.items()).toHaveLength(4);
    expect(store.items().filter((i) => i.rising).map((i) => i.url)).toEqual(["https://b"]);
  });

  it("schedules and stops timers", () => {
    vi.useFakeTimers();
    const source = pagedSource(1, 1);
    const store = new NewsStore({ hackernews: source });
    store.start();
    vi.advanceTimersByTime(1000);
    store.stop();
    vi.advanceTimersByTime(5000);
    expect(source.calls.length).toBeLessThanOrEqual(2);
    vi.useRealTimers();
  });
});

describe("Latest sort", () => {
  it("orders every platform's stories newest first, undated last", async () => {
    const at = (url: string, platform: Platform, iso: string | null) => ({ ...item(url, 1, platform), publishedAt: iso });
    const sources = {
      hackernews: { intervalMs: 1000, fetch: async () => ({ items: [at("https://h-old", "hackernews", "2026-11-01T00:00:00Z"), at("https://h-none", "hackernews", null)], next: null }) },
      mastodon: { intervalMs: 1000, fetch: async () => ({ items: [at("https://r-new", "mastodon", "2026-11-26T00:00:00Z")], next: null }) },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    await store.refresh("mastodon");
    const page = await store.feed("all", 0, 10, undefined, "latest");
    expect(page.items.map((i) => i.url)).toEqual(["https://r-new", "https://h-old", "https://h-none"]);
  });
});

describe("Latest sort across platforms", () => {
  it("takes the newest story of each platform per round so a huge platform cannot bury the rest", async () => {
    const at = (url: string, platform: Platform, minute: number) => ({ ...item(url, 1, platform), publishedAt: new Date(Date.UTC(2026, 10, 26, 0, minute)).toISOString() });
    const sources = {
      "4chan": { intervalMs: 1000, fetch: async () => ({ items: [at("https://c1", "4chan", 59), at("https://c2", "4chan", 58), at("https://c3", "4chan", 57)], next: null }) },
      mastodon: { intervalMs: 1000, fetch: async () => ({ items: [at("https://r1", "mastodon", 10)], next: null }) },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("4chan");
    await store.refresh("mastodon");
    const page = await store.feed("all", 0, 10, undefined, "latest");
    expect(page.items.map((i) => i.url)).toEqual(["https://c1", "https://r1", "https://c2", "https://c3"]);
  });
});

describe("Top, discussed and rising sorts", () => {
  it("orders by comments, by today's engagement, and puts fresh stories first for rising", async () => {
    const now = Date.now();
    const at = (url: string, score: number, comments: number, hoursAgo: number) => ({
      ...item(url, score),
      metrics: { score, comments },
      publishedAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
    });
    const sources = {
      hackernews: { intervalMs: 1000, fetch: async () => ({ items: [at("https://old-big", 900, 1, 48), at("https://chatty", 5, 300, 20), at("https://fresh", 50, 2, 1)], next: null }) },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const urls = async (sort: "top" | "discussed" | "rising") => (await store.feed("hackernews", 0, 10, 7, sort)).items.map((i) => i.url);
    expect(await urls("discussed")).toEqual(["https://chatty", "https://fresh", "https://old-big"]);
    expect(await urls("top")).toEqual(["https://chatty", "https://fresh", "https://old-big"]); // 48 h old drops behind today's
    expect((await urls("rising"))[0]).toBe("https://fresh");
  });
});

describe("feed by kind", () => {
  it("returns only that kind and does not read deeper where a platform has none of it", async () => {
    const news = pagedSource(3, 5, "news");
    const reels: SourceDef = { intervalMs: 1000, fetch: async () => ({ items: [item("https://www.instagram.com/reel/a/", 1, "instagram")], next: null }) };
    const store = new NewsStore({ news, instagram: reels });
    await store.refresh("news");
    await store.refresh("instagram");
    const page = await store.feed("all", 0, 30, 1, "hot", "video");
    expect(page.items.map((i) => i.url)).toEqual(["https://www.instagram.com/reel/a/"]);
    expect(page.hasMore).toBe(false);
    expect(news.calls).toEqual([null]);
  });
});

describe("feed by kind after a refresh", () => {
  it("shows stories that arrived since the last filtered read", async () => {
    let batch = [item("https://www.youtube.com/shorts/a")];
    const store = new NewsStore({ hackernews: { intervalMs: 1000, fetch: async () => ({ items: batch, next: null }) } });
    await store.refresh("hackernews");
    expect((await store.feed("all", 0, 30, 1, "hot", "video")).total).toBe(1);
    batch = [item("https://www.youtube.com/shorts/b")];
    await store.refresh("hackernews");
    expect((await store.feed("all", 0, 30, 1, "hot", "video")).total).toBe(2);
  });
});
