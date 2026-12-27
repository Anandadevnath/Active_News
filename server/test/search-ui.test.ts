import { afterEach, describe, expect, it, vi } from "vitest";

import { clock, timeAgo } from "../../web/lib/format.js";
import { placeInOrder, postOrder, rescored, searchFailure, sortsFor } from "../../web/lib/types.js";
import { isAuthor, orderOf } from "../src/feed.js";
import { scoreItems } from "../src/heat.js";
import { decodeEntities } from "../src/media.js";
import { parseMastoStatus } from "../src/sources/mastodon.js";
import { NewsStore } from "../src/store.js";
import type { NewsItem, Platform, RawItem } from "../src/types.js";

describe("search and card text", () => {
  it("keeps Mastodon links and hashtags whole, and leaves links out of titles", () => {
    const item = parseMastoStatus({
      url: "https://mastodon.social/@a/1",
      content: '<p><a href="https://www.x.com/a"><span class="invisible">https://www.</span><span>x.com/a</span></a> Ado sings <a href="#">#<span>AI</span></a></p>',
      created_at: "2026-12-01T00:00:00Z",
      account: { acct: "a", display_name: "A" },
      media_attachments: [],
      card: null,
      replies_count: 0,
      favourites_count: 0,
      sensitive: false,
      spoiler_text: "",
    } as never);
    expect(item?.title).toBe("Ado sings #AI");
  });

  it("suggests short titles only, those starting with the typed words first", async () => {
    const item = (url: string, title: string, score: number) => ({ platform: "hackernews" as const, title, url, author: "", description: "", publishedAt: null, discussionUrl: null, video: null, thumbnail: null, metrics: { score } });
    const items = [item("https://1", "The new Ado album", 90), item("https://2", "Ado tour", 1), item("https://4", "Adobe news", 500), item("https://3", `Ado ${"x".repeat(100)}`, 99)];
    const store = new NewsStore({ hackernews: { intervalMs: 1000, fetch: async () => ({ items, next: null }) } });
    await store.refresh("hackernews");
    expect(store.suggest("ado", "all").map((s) => s.title)).toEqual(["Ado tour", "The new Ado album", "Adobe news"]);
  });

  it("knows the query's own account", () => {
    expect(isAuthor("@Ado", "ado")).toBe(true);
    expect(isAuthor("Ado Fan", "ado")).toBe(false);
  });

  it("says months and years instead of many weeks", () => {
    const now = Date.parse("2026-12-23T00:00:00Z");
    expect(timeAgo("2026-12-09T00:00:00Z", now)).toBe("2w ago");
    expect(timeAgo("2026-09-23T00:00:00Z", now)).toBe("3mo ago");
    expect(timeAgo("2025-06-23T00:00:00Z", now)).toBe("1y ago");
  });
});

it("writes a video's length as YouTube does", () => {
  expect([9, 65, 600, 1604, 3600, 11231, 71617.4].map(clock)).toEqual(["0:09", "1:05", "10:00", "26:44", "1:00:00", "3:07:11", "19:53:37"]);
});

it("leaves an impossible character reference as written instead of throwing", () => {
  expect(decodeEntities("a &#x110000; &#99999999; &#65;")).toBe("a &#x110000; &#99999999; A");
});

const HOUR = 3_600_000;
const post = (platform: Platform, name: string, hoursAgo: number, metrics: RawItem["metrics"] = {}): RawItem => ({
  platform, title: name, url: `https://${platform}.example/${name}`, author: "", description: "", publishedAt: new Date(Date.now() - hoursAgo * HOUR).toISOString(), discussionUrl: null, video: null, thumbnail: null, metrics,
});
const scored = (items: RawItem[]): NewsItem[] => scoreItems(items, new Map(), Date.now());
const names = (items: readonly { title: string }[]) => items.map((i) => i.title).join(" ");

describe("pills in the browser", () => {
  const raw = [post("x", "a", 30, { score: 900 }), post("x", "b", 2, { score: 40, comments: 90 }), post("x", "c", 0.2, { score: 9 }), post("x", "d", 5, { views: 90_000 }), post("x", "e", 20, { score: 300, comments: 4 })];

  it("orders posts exactly as the server does", () => {
    const items = scored(raw);
    const read = rescored(raw.map((i, rank) => ({ ...i, id: `x:${i.url}`, rank, heat: 100, rising: false })), Date.now());
    for (const sort of ["latest", "rising", "top", "discussed"] as const) expect(names([...read].sort(postOrder(sort, Date.now()))), sort).toBe(names([...items].sort(orderOf(sort, Date.now()))));
  });

  it("puts the reader's own posts among a page by that order, and leaves earlier pages alone", () => {
    const [first, page] = [scored([post("news", "old", 40)]), scored([post("news", "n1", 1), post("news", "n5", 5)])];
    const mixed = placeInOrder([...first, ...page], page, scored([post("x", "x9", 9), post("x", "x0", 0.5), post("x", "x3", 3)]), postOrder("latest", Date.now()));
    expect(names(mixed)).toBe("old x0 n1 x3 n5 x9");
  });

  it("offers only the orders a platform has data for", () => {
    expect(sortsFor("instagram", false)).toEqual(["hot", "latest", "rising", "top", "discussed"]);
    expect(sortsFor("youtube", false)).not.toContain("discussed");
    expect([sortsFor("substack", false).includes("top"), sortsFor("substack", true).includes("top")]).toEqual([false, true]);
  });

  it("tells a page left empty by a refusal from the end of the results", () => {
    const page = { items: [], hasMore: true, errors: [{ platform: "news" as const, error: "HTTP 429 from Google News" }] };
    expect([searchFailure(page, "news", 0), searchFailure(page, "all", 3)]).toEqual(Array(2).fill(expect.stringContaining("Google News is limiting")));
    expect([searchFailure(page, "all", 0), searchFailure({ ...page, errors: [] }, "news", 3), searchFailure({ ...page, items: scored(raw) }, "news", 3)]).toEqual([null, null, null]);
  });
});

describe("the page and the extension", () => {
  afterEach(() => vi.unstubAllGlobals());

  type Request = { type: string; platform: Platform; sort: string; kind?: string; after: string | null; query?: string; fresh?: boolean };
  /** The page's own client, with a scripted extension at the other end. */
  async function client(answer: (request: Request) => { items?: NewsItem[]; after?: string | null; error?: string }) {
    const asked: Request[] = [];
    const window = Object.assign(new EventTarget(), {
      location: { origin: "http://localhost:3000" },
      postMessage(request: Request & { id: string }) {
        if (request.type === "active-news:status") return;
        asked.push(request);
        const data = { type: "active-news:result", id: request.id, ...answer(request) };
        queueMicrotask(() => window.dispatchEvent(Object.assign(new Event("message"), { source: window, data })));
      },
    });
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", { visibilityState: "visible", documentElement: { dataset: { activeNewsExtension: "1" } } });
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    const load = (name: string) => import(new URL(`../../web/lib/${name}.ts`, import.meta.url).href); // not a literal: web's own TypeScript settings check these files
    return { asked, extension: await load("extension"), api: await load("api") };
  }

  it("shows the reader's own Threads and Twitch posts first, then leaves each to the server on its own", async () => {
    const { asked, extension } = await client(({ platform }) => (platform === "twitch" ? { error: "unsupported platform: twitch" } : { items: scored([post("threads", "mine", 1)]), after: null }));
    expect(await extension.extensionOwnPage("twitch", 1, "hot", 30)).toBeNull(); // signed out, or an older extension
    expect(await extension.extensionOwnPage("threads", 1, "latest", 30)).toBeNull();
    const first = await extension.extensionOwnPage("threads", 1, "hot", 30);
    expect([names(first.items), first.hasMore, extension.readingOwn("threads")]).toEqual(["mine", true, true]);
    expect(await extension.extensionOwnPage("threads", 1, "hot", 30)).toBeNull(); // the one batch is used up
    expect(extension.readingOwn("threads")).toBe(false);
    expect(asked.map((a) => a.platform)).toEqual(["twitch", "threads"]);
  });

  it("shows every pill from the posts already read, and X's own newest-first feed for Latest", async () => {
    const usual = [post("x", "talk", 3, { comments: 50 }), post("x", "liked", 9, { score: 5000 }), post("x", "fast", 0.1, { score: 60 })];
    const { asked, extension } = await client(({ sort, after }) => (sort === "latest" ? { items: scored([post("x", "newest", 0), post("x", "newer", 1)]), after: null } : { items: after ? [] : scored(usual), after: null }));
    const page = async (seed: number, sort: string) => names((await extension.extensionFeedPage("x", seed, sort, 30)).items);
    expect(await page(1, "hot")).toBe("talk liked fast");
    expect([await page(2, "discussed"), await page(3, "top"), await page(4, "rising")]).toEqual(["talk liked fast", "liked talk fast", "fast talk liked"]);
    expect(asked.length).toBe(1);
    expect(await page(5, "latest")).toBe("newest newer");
    expect(asked.map((a) => a.sort)).toEqual(["hot", "latest"]);
    expect(names(extension.alreadyRead("x"))).toBe("talk liked fast");
  });

  it("orders over a few pages where a platform has no such feed, hands each post out once, and says why it stopped", async () => {
    const pages = [[post("facebook", "a", 9), post("facebook", "b", 1)], [post("facebook", "b", 1), post("facebook", "c", 5)], [post("facebook", "d", 0)]];
    const { asked, extension } = await client(({ after }) => (after === "3" ? { error: "Facebook answered 503" } : { items: scored(pages[Number(after ?? 0)]!), after: String(Number(after ?? 0) + 1) }));
    const first = await extension.extensionFeedPage("facebook", 1, "latest", 30);
    expect([names(first.items), first.hasMore, asked.slice(0, 3).map((a) => a.sort)]).toEqual(["d b c a", true, ["hot", "hot", "hot"]]);
    await expect(extension.extensionFeedPage("facebook", 1, "latest", 30)).rejects.toThrow("Facebook answered 503");
    expect(names((await extension.extensionFeedPage("facebook", 2, "hot", 30)).items)).toBe("a b c d"); // the next pill still has them all
    expect(asked.length).toBe(4);
  });

  it("drops stories of a platform this build does not know", async () => {
    const { api } = await client(() => ({ items: [], after: null }));
    vi.stubGlobal("fetch", async () => Response.json({ items: [post("instagram", "kept", 1), { platform: "gone" }] }));
    const page = await api.getFeed("all", 0, 30, 1, "hot");
    expect([names(page.items), page.dropped]).toEqual(["kept", 1]);
  });

  it("keeps the platform's own order for Hot, page after page, without repeats", async () => {
    const pages = [[post("reddit", "a", 9), post("reddit", "b", 1)], [post("reddit", "b", 1), post("reddit", "c", 0)]];
    const { extension } = await client(({ after }) => ({ items: scored(pages[after ? 1 : 0]!), after: after ? null : "1" }));
    const page = async () => names((await extension.extensionFeedPage("reddit", 1, "hot", 30)).items);
    expect([await page(), await page(), await page()]).toEqual(["a b", "c", ""]);
  });

  it("reads two answers ahead in a platform's own tab, where one can bring two posts, and one for All", async () => {
    const pair = ({ after }: { after: string | null }) => {
      const n = Number(after ?? 0);
      return { items: scored([post("facebook", `a${n}`, n), post("facebook", `b${n}`, n)]), after: String(n + 1) };
    };
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const tab = await client(pair);
    expect(names((await tab.extension.extensionFeedPage("facebook", 1, "hot", 30)).items)).toBe("a0 b0");
    await settle();
    expect(tab.asked.length).toBe(3);
    expect(names((await tab.extension.extensionFeedPage("facebook", 1, "hot", 30)).items)).toBe("a1 b1 a2 b2"); // at once
    await settle(); // it reads on: let it finish before the next client takes the window
    const all = await client(pair);
    await all.extension.extensionExtras("facebook", 1, "hot");
    await settle();
    expect(all.asked.length).toBe(2);
    const start = await client(({ after }) => ({ items: after ? [] : scored([1, 2, 3, 4, 5, 6].map((n) => post("instagram", `s${n}`, n))), after: after ? null : "1" }));
    await start.extension.extensionExtras("instagram", 1, "hot");
    await settle();
    expect(start.asked.length).toBe(2); // Instagram's start page brings few posts: its tab must not open with only those
  });

  it("reads Facebook's own list of videos for its Videos pill, apart from the posts", async () => {
    const { asked, extension } = await client(({ kind, after }) => ({ items: scored([post("facebook", `${kind ?? "post"}${after ?? 0}`, 1)]), after: String(Number(after ?? 0) + 1) }));
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const page = async (kind?: string) => names((await extension.extensionFeedPage("facebook", 1, "hot", 30, kind)).items);
    extension.prefetchLive("facebook", 1, "hot", [], new Set(), "video");
    expect([await page("video"), asked.every((a) => a.kind === "video")]).toEqual(["video0", true]); // the posts are not read for it
    await settle();
    expect([await page(), await page("post")]).toEqual(["post0", expect.stringMatching(/^post1/)]); // the other pills share the posts
    await settle();
    expect(names(extension.alreadyRead("facebook"))).toMatch(/^post0 post1/);
    expect(names(extension.alreadyRead("facebook", "https://facebook.example/video1"))).toMatch(/^video0 video1/); // beside an open reel: the reels
    const before = asked.length;
    await Promise.all([page(), page("video")]); // on to the videos at once: the posts are not read ahead, which would hold them up
    await settle();
    expect(asked.slice(before).filter((a) => !a.kind).length).toBeLessThan(2);
  });

  it("reads one page at most for All, without the posts already seen, and turns YouTube over to the server when it fails", async () => {
    const { asked, extension } = await client(({ platform, after }) => (platform === "youtube" ? { error: "Log in to youtube.com in this browser" } : { items: after ? [] : scored([post("quora", "q1", 1), post("quora", "q2", 2), post("quora", "q3", 3)]), after: after ? null : "1" }));
    extension.prefetchLive("all", 1, "hot", ["x", "instagram", "facebook", "reddit"], new Set(["quora:https://quora.example/q1"]));
    expect(names(await extension.extensionExtras("quora", 1, "hot"))).toBe("q2 q3");
    expect(await extension.extensionOwnPage("youtube", 2, "hot", 30)).toBe(null);
    expect(asked.some((a) => ["x", "instagram", "facebook", "reddit"].includes(a.platform))).toBe(false); // hidden: not read
  });

  it("searches on: X's Top carries into Latest, a failure keeps what was found, and pages continue", async () => {
    const { asked, extension } = await client(({ platform, sort, after }) => {
      if (platform === "x") return sort === "latest" ? { items: scored([post("x", "late", 0)]), after: null } : { items: scored([post("x", "best", 9)]), after: null };
      return after ? { error: "Quora answered 503" } : { items: scored([post("quora", "old", 900), post("quora", "new", 2)]), after: "c1" };
    });
    const pages = [await extension.extensionSearch("x", "ai", 0, "hot"), await extension.extensionSearch("x", "ai", 1, "hot")];
    expect(pages.map((p) => [names(p.items), p.hasMore])).toEqual([["best", true], ["late", false]]);
    const quora = await extension.extensionSearch("quora", "ai", 0, "latest");
    expect([names(quora.items), quora.hasMore]).toEqual(["new old", true]);
    await expect(extension.extensionSearch("quora", "ai", 1, "latest")).rejects.toThrow("Quora answered 503");
    expect(asked.at(-1)).toMatchObject({ query: "ai", after: "c1" });
    await expect(extension.extensionSearch("quora", "ai", 7, "latest")).rejects.toThrow("not reached");
  });

  it("takes only YouTube's best matches from the reader's account: the pills about dates are the server's", async () => {
    const { asked, api } = await client(() => ({ items: scored([post("youtube", "own", 900)]), after: null }));
    vi.stubGlobal("fetch", async () => Response.json({ items: scored([post("youtube", "today", 2)]), hasMore: false, errors: [] }));
    const found = [];
    for (const sort of ["hot", "top", "rising", "latest"]) found.push(names((await api.searchNews("ai", "youtube", 0, sort)).items));
    expect([found, asked.length]).toEqual([["own", "today", "today", "today"], 1]);
  });

  it("pages a Threads search through the reader's own account past the first page, in any order", async () => {
    const { asked, api } = await client(({ after }) => ({ items: scored([post("threads", after ?? "first", 1)]), after: "c:next" }));
    for (const sort of ["hot", "latest"] as const) {
      await api.searchNews("ai", "threads", 0, sort);
      await api.searchNews("ai", "threads", 1, sort);
    }
    expect(asked.map((a) => a.after)).toContain("c:next");
    expect(asked.at(-1)).toMatchObject({ platform: "threads", after: "c:next" });
  });

  it("keeps a search of All newest first across pages: an older post of the reader's waits for the page it belongs on", async () => {
    const { api } = await client(({ platform }) => (platform === "quora" ? { items: scored([post("quora", "q2", 2), post("quora", "q9", 9), post("quora", "q99", 99)]), after: null } : { error: `${platform} rests` }));
    const server = [[post("news", "n1", 1), post("news", "n5", 5)], [post("news", "n8", 8), post("news", "n20", 20)]];
    vi.stubGlobal("fetch", async (url: string) => {
      const page = Number(new URL(url).searchParams.get("page"));
      return Response.json({ items: scored(server[page]!), hasMore: page === 0, errors: [{ platform: "x", error: "needs cookies" }] });
    });
    const first = await api.searchNews("ai", "all", 0, "latest");
    expect([names(first.items), first.errors.length]).toEqual(["n1 q2 n5", 4]); // the four own searches that failed, not the server's word on X
    expect(names((await api.searchNews("ai", "all", 1, "latest")).items)).toBe("n8 q9 n20 q99");
    expect(names((await api.searchNews("ai", "all", 0, "discussed")).items).split(" ").sort().join(" ")).toBe("n1 n5 q2 q9 q99");
  });
});
