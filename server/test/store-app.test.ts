import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { Searcher } from "../src/search.js";
import type { SourceDef } from "../src/sources/index.js";
import { NewsStore } from "../src/store.js";
import type { Page, Platform, RawItem } from "../src/types.js";

const item = (url: string, score = 1, platform: Platform = "hackernews", title = url): RawItem => ({
  platform,
  title,
  url,
  author: "",
  description: "",
  publishedAt: null,
  discussionUrl: null,
  video: null,
  thumbnail: null,
  metrics: { score },
});

/** A source with `pages` deep pages of `size` items each. */
function pagedSource(pages: number, size: number, platform: Platform = "hackernews"): SourceDef & { calls: (string | null)[] } {
  const calls: (string | null)[] = [];
  return {
    calls,
    intervalMs: 1000,
    fetch: async (cursor): Promise<Page> => {
      calls.push(cursor);
      const n = Number(cursor ?? 0);
      return {
        items: Array.from({ length: size }, (_, i) => item(`https://${platform}/${n}-${i}`, 100 - n * size - i, platform)),
        next: n + 1 < pages ? String(n + 1) : null,
      };
    },
  };
}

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

  it("reports a failing platform without failing the search", async () => {
    const sources = {
      bluesky: { intervalMs: 1000, fetch: async () => ({ items: [], next: null }), search: async () => { throw new Error("NEED_LOGIN"); } },
    } satisfies Partial<Record<Platform, SourceDef>>;
    const result = await new Searcher(new NewsStore(sources), sources).search("x", "all", 0);
    expect(result).toEqual({ items: [], hasMore: true, errors: [{ platform: "bluesky", error: "NEED_LOGIN" }] }); // asked again, it may have some
  });
});

describe("HTTP API", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  async function start(store: NewsStore, sources: Partial<Record<Platform, SourceDef>>, behindProxy = false): Promise<string> {
    server = createApp(store, new Searcher(store, sources), "http://localhost:3000", behindProxy).listen(0, "127.0.0.1");
    await new Promise((r) => server!.once("listening", r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it("pages the feed with CORS for the web app only and validates input", async () => {
    const sources = { hackernews: pagedSource(2, 20) };
    const store = new NewsStore(sources);
    const base = await start(store, sources);
    const resp = await fetch(`${base}/api/feed?offset=0&limit=10`, { headers: { Origin: "http://localhost:3000" } });
    expect(resp.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    const body = await resp.json();
    expect(body.items).toHaveLength(10);
    expect(body.hasMore).toBe(true);
    expect((await fetch(`${base}/api/feed?platform=myspace`)).status).toBe(400);
    expect((await fetch(`${base}/api/feed?limit=999`)).status).toBe(400);
    expect((await fetch(`${base}/api/feed?kind=podcast`)).status).toBe(400);
    expect((await fetch(`${base}/api/search?q=`)).status).toBe(400);
    expect((await fetch(`${base}/api/search?q=a&sort=bad`)).status).toBe(400);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it("suggests collected titles that match the typed words", async () => {
    const sources = { hackernews: { intervalMs: 1000, fetch: async () => ({ items: [item("https://a", 1, "hackernews", "One Piece season 2 trailer"), item("https://b", 1, "hackernews", "Rust 2.0")], next: null }) } };
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const base = await start(store, sources);
    const body = await (await fetch(`${base}/api/suggest?q=one%20pie`)).json();
    expect(body).toEqual({ suggestions: [{ title: "One Piece season 2 trailer", platform: "hackernews" }] });
    expect((await fetch(`${base}/api/suggest?q=`)).status).toBe(400);
  });

  it("rate limits search", async () => {
    const sources = { hackernews: pagedSource(1, 1) };
    const base = await start(new NewsStore(sources), sources);
    const statuses = [];
    for (let i = 0; i < 121; i += 1) statuses.push((await fetch(`${base}/api/search?q=a${i}`)).status);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
  });

  it("behind a proxy, limits each visitor separately by X-Forwarded-For", async () => {
    const sources = { hackernews: pagedSource(1, 1) };
    const base = await start(new NewsStore(sources), sources, true);
    const as = (ip: string, i: number) => fetch(`${base}/api/search?q=a${i}`, { headers: { "X-Forwarded-For": ip } });
    for (let i = 0; i < 120; i += 1) await as("203.0.113.1", i);
    expect((await as("203.0.113.1", 120)).status).toBe(429);
    expect((await as("203.0.113.2", 31)).status).toBe(200);
  });

  it("streams status and new-story events", async () => {
    let batch = [item("https://a")];
    const sources = { hackernews: { intervalMs: 1000, fetch: async () => ({ items: batch, next: null }) } };
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const base = await start(store, sources);
    const resp = await fetch(`${base}/api/stream`);
    expect(resp.headers.get("content-type")).toBe("text/event-stream");
    const reader = resp.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    batch = [item("https://b")];
    void store.refresh("hackernews");
    while (!text.includes("event: new")) text += decoder.decode((await reader.read()).value);
    expect(text).toContain("event: status");
    expect(text).toContain('"added":1');
    await reader.cancel();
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
