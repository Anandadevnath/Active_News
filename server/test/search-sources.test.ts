import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchJson, fetchText, fetchPublicText, runCli } = vi.hoisted(() => ({ fetchJson: vi.fn(), fetchText: vi.fn(), fetchPublicText: vi.fn(), runCli: vi.fn() }));
vi.mock("../src/sources/http.js", () => ({ fetchJson, fetchText, fetchPublicText, runCli }));
vi.mock("youtubei.js", () => ({ Innertube: { create: async () => { throw new Error("HTTP 403"); } }, Log: { setLevel: () => {}, Level: {} } }));

const { fetchHackerNews, searchHackerNews } = await import("../src/sources/hackernews.js");
const { parseNewsRss, RATE_LIMITED, resetNewsState, searchNews, weekPage } = await import("../src/sources/news.js");
const { fetchDevTo, searchDevTo } = await import("../src/sources/devto.js");
const { fetchGitHub, searchGitHub } = await import("../src/sources/github.js");
const { searchYouTube } = await import("../src/sources/youtube.js");
const { searchBluesky } = await import("../src/sources/bluesky.js");
const { searchLemmy } = await import("../src/sources/lemmy.js");
const { searchProductHunt, searchSubstack } = await import("../src/sources/feeds.js");
const { searchTrends } = await import("../src/sources/trends.js");
const { Searcher } = await import("../src/search.js");
const { NewsStore } = await import("../src/store.js");

const rss = (...titles: string[]) =>
  `<?xml version="1.0"?><rss><channel>${titles
    .map((t, i) => `<item><title>${t} - Reuters</title><link>https://news.google.com/rss/articles/${i}?oc=5</link><pubDate>Thu, 26 Nov 2026 09:35:44 GMT</pubDate><source url="https://www.reuters.com">Reuters</source></item>`)
    .join("")}</channel></rss>`;

beforeEach(() => {
  fetchJson.mockReset();
  fetchText.mockReset();
  fetchPublicText.mockReset().mockRejectedValue(new Error("no article"));
  runCli.mockReset();
  resetNewsState();
});

describe("Hacker News feed", () => {
  it("puts the newest stories, Ask, Show and Job posts on the live page, and keeps the front page's own next cursor", async () => {
    const list = { topstories: [1, 2], askstories: [3], showstories: [4], jobstories: [5], newstories: [6, 1] };
    fetchJson.mockImplementation(async (url: string) => {
      const name = url.split("/").at(-1)!.replace(".json", "");
      if (name === "item") throw new Error("unexpected");
      if (list[name as keyof typeof list]) return list[name as keyof typeof list];
      const id = Number(url.match(/item\/(\d+)\.json/)?.[1]);
      return { id, type: id === 5 ? "job" : "story", title: `T${id}`, by: "u", time: 1, url: id === 3 ? undefined : `https://example.com/${id}` };
    });
    const page = await fetchHackerNews(null);
    expect(page.items.map((i) => i.title)).toEqual(["T1", "T2", "T3", "T4", "T5", "T6"]);
    expect(page.next).toBe("30");
  });

  it("keeps an article's picture on every refresh, reading the article once", async () => {
    fetchJson.mockImplementation(async (url: string) => (url.includes("/item/") ? { id: 90, type: "story", title: "T90", by: "u", time: 1, url: "https://example.com/90" } : [90]));
    fetchPublicText.mockResolvedValue('<head><meta property="og:image" content="https://example.com/p.jpg"></head>');
    await fetchHackerNews(null);
    expect((await fetchHackerNews(null)).items[0]!.thumbnail).toBe("https://example.com/p.jpg");
    expect(fetchPublicText).toHaveBeenCalledTimes(1);
  });

  it("reads the id lists once for the pages a reader scrolls through", async () => {
    const ids = Array.from({ length: 90 }, (_, i) => 1000 + i);
    fetchJson.mockImplementation(async (url: string) => (url.includes("/item/") ? { id: Number(/(\d+)\.json/.exec(url)![1]), type: "story", title: "T", by: "u", time: 1 } : ids));
    const second = await fetchHackerNews("30");
    const third = await fetchHackerNews(second.next);
    expect([second, third].map((p) => p.items[0]!.url)).toEqual(["https://news.ycombinator.com/item?id=1030", "https://news.ycombinator.com/item?id=1060"]);
    expect(fetchJson.mock.calls.filter(([url]) => !(url as string).includes("/item/"))).toHaveLength(6);
  });
});

describe("Google Trends and Product Hunt, which have no search", () => {
  it.each([
    ["Google Trends", searchTrends, 20, "geo=GB"],
    ["Product Hunt", searchProductHunt, 21, "category=games"],
  ] as const)("%s: searches close together share one download of each list, but one that failed is asked again", async (_name, search, lists, failing) => {
    let down = true;
    fetchText.mockImplementation(async (url: string) => {
      if (url.endsWith(failing) && down) throw new Error("HTTP 503");
      const title = url.endsWith(failing) ? "Late storm" : "Early storm";
      const link = `https://example.com/${encodeURIComponent(title)}`; // Trends links a story to the first article behind it
      return `<rss><channel><item><title>${title}</title><link>${link}</link><ht:news_item><ht:news_item_title>${title}</ht:news_item_title><ht:news_item_url>${link}</ht:news_item_url></ht:news_item></item></channel></rss>`;
    });
    expect((await Promise.all([search("storm", 0), search("early", 0), search("sunshine", 0)])).map((found) => found.map((i) => i.title))).toEqual([["Early storm"], ["Early storm"], []]);
    expect(fetchText).toHaveBeenCalledTimes(lists);
    down = false;
    expect((await search("storm", 0)).map((i) => i.title).sort()).toEqual(["Early storm", "Late storm"]);
    expect(fetchText).toHaveBeenCalledTimes(lists + 1);
    expect(await search("storm", 1)).toEqual([]); // one page
  });
});

describe("Hacker News search", () => {
  it("searches every story kind, so jobs and polls are found too", async () => {
    fetchJson.mockResolvedValue({ hits: [], nbPages: 0 });
    await searchHackerNews("is hiring", 0);
    expect(new URL(fetchJson.mock.calls[0]![0] as string).searchParams.get("tags")).toBe("(story,job,poll)");
  });

  it("searches a question's keywords, lets Algolia drop words from the end, and uses search_by_date for latest", async () => {
    fetchJson.mockResolvedValue({ hits: [], nbPages: 0 });
    await searchHackerNews("why is rice price rising", 0);
    const hot = new URL(fetchJson.mock.calls[0]![0] as string);
    expect(hot.pathname).toBe("/api/v1/search");
    expect(hot.searchParams.get("query")).toBe("rice price rising");
    expect(hot.searchParams.get("removeWordsIfNoResults")).toBe("lastWords");
    await searchHackerNews("why is rice price rising", 0, "latest");
    expect(new URL(fetchJson.mock.calls[1]![0] as string).pathname).toBe("/api/v1/search_by_date");
    await searchHackerNews("how to beat malenia", 0);
    expect(new URL(fetchJson.mock.calls[2]![0] as string).searchParams.get("removeWordsIfNoResults")).toBeNull();
    await searchHackerNews("how to make anime website", 0); // Algolia drops "make", not "website"
    expect(new URL(fetchJson.mock.calls[3]![0] as string).searchParams.get("query")).toBe("anime website make");
  });

  it("ranks titles with a short question's small words first, without needing them", async () => {
    fetchJson.mockResolvedValue({ hits: [], nbPages: 0 });
    await searchHackerNews("how to learn rust", 0);
    const { searchParams } = new URL(fetchJson.mock.calls[0]![0] as string);
    expect([searchParams.get("query"), searchParams.get("optionalWords")]).toEqual(["how to learn rust", "how,to"]);
  });

  it("answers a search within about 2 s when the articles' pictures are slow", async () => {
    fetchJson.mockResolvedValue({ hits: [{ objectID: "77", title: "Slow picture", url: "https://slow.example/77", created_at_i: 1 }], nbPages: 1 });
    fetchPublicText.mockReturnValue(new Promise(() => {})); // never answers
    const started = Date.now();
    expect(await searchHackerNews("slow picture", 0)).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(3_500);
  });

  it("drops hits that kept fewer than two of the keywords", async () => {
    const hit = (id: string, title: string) => ({ objectID: id, title, created_at_i: 1 });
    fetchJson.mockResolvedValue({ hits: [hit("1", "Why are rice prices still high?"), hit("2", "Rising stars of 2026")], nbPages: 1 });
    expect((await searchHackerNews("rice price rising stars", 0)).map((i) => i.title)).toEqual(["Why are rice prices still high?"]);
  });

  it("drops Algolia's prefix matches for a one-word query", async () => {
    const hit = (id: string, title: string) => ({ objectID: id, title, created_at_i: 1 });
    fetchJson.mockResolvedValue({ hits: [hit("1", "Ladybird adopts Rust"), hit("2", "Ado tops the Oricon chart")], nbPages: 1 });
    expect((await searchHackerNews("ado", 0)).map((i) => i.title)).toEqual(["Ado tops the Oricon chart"]);
    fetchJson.mockResolvedValue({ hits: [hit("3", "LLMs are not enough"), hit("4", "Pokémon Go update")], nbPages: 1 });
    expect((await searchHackerNews("llm", 1)).map((i) => i.title)).toEqual(["LLMs are not enough"]);
    expect((await searchHackerNews("pokemon", 0)).map((i) => i.title)).toEqual(["Pokémon Go update"]);
  });
});

describe("DEV", () => {
  it("refreshes from the newest articles, today's top ones and the month's, and survives one list failing", async () => {
    const article = (n: string) => ({ title: n, url: `https://dev.to/a/${n}` });
    fetchJson.mockImplementation(async (url: string) => {
      if (url.includes("/latest")) return [article("new")];
      if (url.includes("top=1&")) throw new Error("HTTP 429");
      return [article("month")];
    });
    expect((await fetchDevTo(null)).items.map((i) => i.title)).toEqual(["new", "month"]);
    fetchJson.mockClear();
    await fetchDevTo("2");
    expect(fetchJson).toHaveBeenCalledTimes(1); // deeper pages: the month's list only
  });

  it("searches DEV's own index by relevance or date, and drops articles that only have the words apart", async () => {
    const hit = (title: string, body = "") => ({ title, body, path: "/a/x", published_at: 1_795_687_486, public_reactions_count: 4, user: { name: "Ann" }, tag_list: ["onepiece"] });
    fetchJson.mockResolvedValue({ hits: [hit("One Piece API", "<p>Zoro</p>"), { ...hit("One big piece of advice"), tag_list: [] }] });
    const [first, ...rest] = await searchDevTo("one piece", 0);
    expect(first).toMatchObject({ title: "One Piece API", url: "https://dev.to/a/x", author: "Ann", description: "Zoro", publishedAt: "2026-11-26T10:04:46.000Z", metrics: { score: 4 } });
    expect(rest).toEqual([]);
    await searchDevTo("one piece", 1, "latest");
    expect(fetchJson.mock.calls.map((c) => new URL(c[0] as string).pathname.split("/").at(-1))).toEqual(["Article_production", "Article_timestamp_desc_production"]);
  });
});

describe("GitHub", () => {
  const list = (...repos: string[]) => repos.map((r) => `<article class="Box-row"><h2><a href="/${r}">x</a></h2><span class="d-inline-block float-sm-right">700 stars</span></article>`).join("");

  it("counts a repo by the first list it is on, so a month's stars never read as growth since today's", async () => {
    fetchText.mockResolvedValueOnce(list("a/today")).mockResolvedValueOnce(list("a/today", "b/week"));
    expect((await fetchGitHub(null)).items.map((i) => i.metrics.score)).toEqual([700]);
    expect((await fetchGitHub("1")).items.map((i) => [i.title, i.metrics.score])).toEqual([["b/week", 100]]);
  });

  it("searches by GitHub's own best match, or for the newest repos: each page those made before the last page's", async () => {
    fetchJson.mockResolvedValue({ items: [{ full_name: "a/one-piece", html_url: "https://github.com/a/one-piece", stargazers_count: 1, created_at: "2020-01-01T00:00:00Z" }] });
    await searchGitHub("one piece", 0);
    for (let page = 0; page < 5; page += 1) await searchGitHub("one piece", page, "latest");
    const asked = fetchJson.mock.calls.map((c) => new URL(c[0] as string).searchParams);
    expect(asked.map((p) => p.get("sort"))).toEqual([null, ...Array(5).fill("updated")]);
    const daysAgo = (time: string) => (time === "*" ? "*" : Math.round((Date.now() - Date.parse(time)) / 86_400_000));
    expect(asked.map((p) => p.get("q")!.split(" created:")[1]?.split("..").map(daysAgo))).toEqual([undefined, [1, "*"], [7, 1], [30, 7], [365, 30], ["*", 365]]);
  });
});

describe("Substack", () => {
  it("reads Latest one age window after another: no empty ones, no loose matches, nothing newer on a later page", async () => {
    const post = (title: string, days: number) => ({ title, canonical_url: `https://a.substack.com/p/${encodeURIComponent(title)}`, post_date: new Date(Date.now() - days * 86_400_000).toISOString() });
    const windows: Record<string, unknown[]> = { day: [post("Something else", 0.1)], week: [post("Storm week", 5), post("Storm today", 0.2)], month: [post("Storm late", 2), post("Storm month", 20)], year: [], any: [post("Storm old", 900)] };
    fetchJson.mockImplementation(async (url: string) => {
      const p = new URL(url).searchParams;
      if (p.get("page") === "2") throw new Error("HTTP 429");
      if (p.get("query") === "flood") return { results: Array.from({ length: 12 }, (_, i) => post(`Flood ${p.get("page")} ${i}`, 0.5)) };
      return { results: p.get("page") === "0" ? windows[p.get("dateRange") ?? "any"] : [] };
    });
    vi.useFakeTimers(); // its requests are spaced
    const search = async (query: string, n: number, sort: "latest" | "hot" = "latest") => {
      const found = searchSubstack(query, n, sort);
      await vi.runAllTimersAsync();
      return (await found).map((i) => i.title);
    };
    const page = (n: number) => search("storm", n);
    expect([await page(0), await page(1), await page(2), await page(3)]).toEqual([["Storm week", "Storm today"], ["Storm month"], ["Storm old"], []]);
    expect(fetchJson).toHaveBeenCalledTimes(6); // one a window for a quiet topic
    expect(await search("flood", 0)).toHaveLength(24); // a busy one: on until Substack refuses
    expect(await search("storm", 0, "hot")).toEqual(["Storm old"]); // Hot: Substack's own best matches
    vi.useRealTimers();
  });
});

describe("Top today and Rising in a search", () => {
  it("ask each platform for the last day's posts in its own way", async () => {
    fetchJson.mockResolvedValue({ hits: [], posts: [], items: [], nbPages: 0 });
    const asked = async (search: Promise<unknown>) => (await search, new URL(fetchJson.mock.calls.at(-1)![0] as string).searchParams);
    const seconds = (filter: string | null) => Date.now() / 1000 - Number(/>(\d+)$/.exec(filter ?? "")?.[1]);
    expect(seconds((await asked(searchHackerNews("storm", 0, "top"))).get("numericFilters"))).toBeCloseTo(86_400, -2);
    expect(seconds((await asked(searchDevTo("storm", 0, "top"))).get("numericFilters"))).toBeCloseTo(86_400, -2);
    expect(Date.now() - Date.parse((await asked(searchBluesky("storm", 0, "top"))).get("since")!)).toBeCloseTo(86_400_000, -5);
    expect((await asked(searchGitHub("storm", 0, "top"))).get("q")).toMatch(/^storm created:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\.\.\*$/);
    expect([(await asked(searchLemmy("storm", 0, "top"))).get("sort"), (await asked(searchLemmy("storm", 0, "discussed"))).get("sort"), (await asked(searchLemmy("storm", 0))).get("sort")]).toEqual(["TopDay", "MostComments", "TopAll"]);
  });

  it("read their own order alone where it fills a page, else with the best matches of all time under it", async () => {
    const story = (platform: "hackernews" | "news", title: string, hours: number, score: number) => ({ platform, title, url: `https://${platform}/${encodeURIComponent(title)}`, author: "", description: "", publishedAt: new Date(Date.now() - hours * 3_600_000).toISOString(), discussionUrl: null, video: null, thumbnail: null, metrics: { score } });
    const source = (platform: "hackernews" | "news", orders: ("latest" | "top")[]) => ({
      fetch: async () => ({ items: [], next: null }),
      intervalMs: 1000,
      orders,
      search: vi.fn(async (query: string, page: number, sort: string) => {
        if (query === "busy") return Array.from({ length: 20 }, (_, i) => story(platform, `busy ${sort} ${page} ${i}`, 2, i));
        if (page > 0) return [];
        if (sort === "latest" && platform === "news") throw new Error("refused");
        return sort === "hot" ? [story(platform, "storm classic", 9_000, 900)] : [story(platform, `storm ${sort}`, 2, 5)];
      }),
    });
    const sources = { hackernews: source("hackernews", ["latest", "top"]), news: source("news", ["latest"]) };
    const searcher = new Searcher(new NewsStore(sources), sources);
    const titles = async (filter: "hackernews" | "news", sort: "top" | "rising" | "discussed") => (await searcher.search("storm", filter, 0, sort)).items.map((i) => i.title);
    expect([await titles("hackernews", "top"), await titles("hackernews", "rising"), await titles("hackernews", "discussed")]).toEqual([["storm top", "storm classic"], ["storm latest", "storm classic"], ["storm classic"]]);
    expect(await searcher.search("storm", "news", 0, "top")).toMatchObject({ items: [{ title: "storm classic" }], errors: [{ platform: "news", error: "refused" }] });
    expect(sources.hackernews.search.mock.calls.filter((c) => c[1] === 0 && c[2] === "hot")).toHaveLength(1); // the pills share it
    sources.hackernews.search.mockClear();
    for (const page of [0, 1]) expect((await searcher.search("busy", "hackernews", page, "top")).items.every((i) => i.title.startsWith(`busy top ${page}`))).toBe(true);
    expect(sources.hackernews.search.mock.calls.map((c) => [c[1], c[2]])).toEqual([[0, "top"], [1, "top"], [2, "top"]]); // one request a page, the next one ready
  });
});

describe("YouTube when its web API refuses", () => {
  it("reads newest-first search one upload window at a time through yt-dlp, with dates", async () => {
    const now = Math.floor(Date.now() / 1000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    runCli.mockResolvedValue(JSON.stringify({ entries: [{ id: "aaaaaaaaaaa", title: "Today", timestamp: now - 3_600 }, { id: "bbbbbbbbbbb", title: "Monday", timestamp: now - 3 * 86_400 }] }));
    expect((await searchYouTube("one piece", 0, "latest")).map((i) => i.title)).toEqual(["Today", "Monday"]);
    expect((await searchYouTube("one piece", 1, "latest")).map((i) => i.title)).toEqual(["Monday"]); // today's came on page 0
    expect(runCli.mock.calls.map((c) => /sp=([^&]+)/.exec((c[1] as string[]).at(-1)!)?.[1])).toEqual(["EgQIAhAB", "EgQIAxAB"]);
    expect(console.error).toHaveBeenCalled(); // the log says why the slower way is used
  });

  it("asks for today's uploads in Top today and Rising, with one request a page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    runCli.mockResolvedValue(JSON.stringify({ entries: [] }));
    for (const sort of ["top", "rising", "hot"] as const) await searchYouTube("one piece", 0, sort);
    expect(runCli.mock.calls.map((c) => /sp=([^&]+)/.exec((c[1] as string[]).at(-1)!)?.[1])).toEqual(["CAMSBAgCEAE%253D", "EgQIAhAB", undefined]);
  });
});

describe("News sites (Google News RSS)", () => {
  it("turns an RSS item into a story with the source as author", () => {
    expect(parseNewsRss(rss("Why are rice prices rising?"))).toEqual([
      {
        platform: "news",
        title: "Why are rice prices rising?",
        url: "https://news.google.com/rss/articles/0?oc=5",
        author: "Reuters",
        description: "",
        publishedAt: "2026-11-26T09:35:44.000Z",
        discussionUrl: null,
        video: null,
        thumbnail: null,
        metrics: {},
      },
    ]);
  });

  it("pages back one week at a time and skips empty weeks", async () => {
    fetchText.mockResolvedValueOnce(rss()).mockResolvedValueOnce(rss("Older story"));
    const page = await weekPage("one piece", 1);
    const queries = fetchText.mock.calls.map(([u]) => new URL(u as string).searchParams.get("q"));
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => /^one piece after:\d{4}-\d{2}-\d{2} before:\d{4}-\d{2}-\d{2}$/.test(q!))).toBe(true);
    expect(page).toMatchObject({ next: 3, items: [{ title: "Older story" }] });
  }, 10_000); // two requests, 2 s apart

  it("asks for today's news first when sorting by latest", async () => {
    fetchText.mockResolvedValue(rss("One Piece episode 1150 review"));
    await searchNews("one piece", 0, "latest");
    expect(new URL(fetchText.mock.calls[0]![0] as string).searchParams.get("q")).toBe("one piece when:1d");
  }, 10_000);

  it("skips today's articles on later Latest pages, since page 0 (when:1d) already had them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T12:00:00Z")); // fixture articles are from 09:35 that day
    try {
      fetchText.mockResolvedValue(rss("One Piece news"));
      expect(await searchNews("one piece", 0, "latest")).toHaveLength(1);
      expect(await searchNews("one piece", 1, "latest")).toHaveLength(0);
      expect(await searchNews("one piece", 1, "hot")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  it("asks the edition of the query's language", async () => {
    fetchText.mockResolvedValue(rss("বাংলাদেশের বাজেট"));
    expect(await searchNews("বাংলাদেশ", 0)).toHaveLength(1);
    expect(new URL(fetchText.mock.calls[0]![0] as string).searchParams.get("ceid")).toBe("BD:bn");
  }, 10_000);

  it("drops loosely related headlines that miss the query's keywords", async () => {
    fetchText.mockResolvedValue(rss("Best streaming websites to watch anime", "Crunchyroll Anime Awards 2026: your guide"));
    expect((await searchNews("how to make anime website", 0)).map((i) => i.title)).toEqual(["Best streaming websites to watch anime"]);
  }, 10_000);

  it("pauses after Google answers 429 and fails fast with a readable message", async () => {
    fetchText.mockRejectedValue(new Error("HTTP 429 from news.google.com"));
    await expect(searchNews("x", 0)).rejects.toThrow(RATE_LIMITED);
    await expect(searchNews("y", 0)).rejects.toThrow(RATE_LIMITED);
    expect(fetchText).toHaveBeenCalledTimes(1);
  }, 10_000);
});
