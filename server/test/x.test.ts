import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("../src/sources/http.js", () => ({ fetchJson }));
vi.mock("x-client-transaction-id", () => ({
  fetchXDocument: vi.fn(async () => ({})),
  ClientTransaction: { create: vi.fn(async () => ({ generateTransactionId: async () => "tx-id" })) },
}));
vi.mock("../src/config.js", () => ({ config: { xAuthToken: "auth", xCt0: "ct0", xUserAgent: "" } }));

const { fetchX, parseTimeline, parseTweet, searchX } = await import("../src/sources/x.js");
type XTweet = Parameters<typeof parseTweet>[0];

const tweet = (id: string, text: string, legacy: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): XTweet => ({
  __typename: "Tweet",
  rest_id: id,
  core: { user_results: { result: { core: { screen_name: "rockstar", name: "Rockstar Games" } } } },
  legacy: { full_text: text, created_at: "Tue Dec 08 10:00:00 +0000 2026", favorite_count: 90, retweet_count: 10, reply_count: 7, ...legacy },
  views: { count: "5000" },
  ...extra,
});

const entry = (id: string, result: XTweet) => ({ entryId: `tweet-${id}`, content: { itemContent: { tweet_results: { result } } } });
const cursor = (value: string) => ({ entryId: "cursor-bottom-1", content: { value } });

describe("X parsing", () => {
  it("turns a post into a story: link, handle, date, engagement and views", () => {
    expect(parseTweet(tweet("1", "GTA 6 trailer 3 is out &amp; it looks great"))).toMatchObject({
      platform: "x",
      title: "GTA 6 trailer 3 is out & it looks great",
      url: "https://x.com/rockstar/status/1",
      author: "@rockstar",
      publishedAt: "2026-12-08T10:00:00.000Z",
      metrics: { score: 100, comments: 7, views: 5000 },
    });
  });

  it("expands t.co links, drops the media link, and plays the best mp4", () => {
    const item = parseTweet(
      tweet("2", "Watch https://t.co/a https://t.co/m", {
        entities: { urls: [{ url: "https://t.co/a", expanded_url: "https://rockstargames.com/VI" }], media: [{ url: "https://t.co/m" }] },
        extended_entities: {
          media: [{
            type: "video",
            media_url_https: "https://pbs.twimg.com/thumb.jpg",
            video_info: { variants: [
              { content_type: "video/mp4", bitrate: 256000, url: "https://video.twimg.com/low.mp4" },
              { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/high.mp4" },
              { content_type: "application/x-mpegURL", url: "https://video.twimg.com/pl.m3u8" },
            ] },
          }],
        },
      }),
    );
    expect(item?.title).toBe("Watch https://rockstargames.com/VI");
    expect(item?.video).toEqual({ kind: "file", url: "https://video.twimg.com/high.mp4" });
    expect(item?.thumbnail).toBe("https://pbs.twimg.com/thumb.jpg");
  });

  it("shows a repost as the original post, unwraps limited-visibility posts, and skips sensitive ones", () => {
    const original = tweet("3", "original post");
    expect(parseTweet(tweet("4", "RT @rockstar: original post", { retweeted_status_result: { result: original } }))?.url).toBe("https://x.com/rockstar/status/3");
    expect(parseTweet({ __typename: "TweetWithVisibilityResults", tweet: tweet("5", "limited") })?.title).toBe("limited");
    expect(parseTweet(tweet("6", "nsfw", { possibly_sensitive: true }))).toBeNull();
    expect(parseTweet({ __typename: "TweetTombstone" })).toBeNull();
  });

  it("reads a timeline page: posts and conversations in order, ads skipped, bottom cursor kept", () => {
    const page = parseTimeline([
      {
        type: "TimelineAddEntries",
        entries: [
          entry("1", tweet("1", "first")),
          { entryId: "promoted-tweet-9", content: { itemContent: { tweet_results: { result: tweet("9", "ad") } } } },
          { entryId: "home-conversation-2", content: { items: [{ item: { itemContent: { tweet_results: { result: tweet("2", "reply thread") } } } }] } },
          cursor("NEXT"),
        ],
      },
    ]);
    expect(page.items.map((i) => i.title)).toEqual(["first", "reply thread"]);
    expect(page.next).toBe("NEXT");
  });

  it("takes a later search page's cursor from TimelineReplaceEntry, and ends on a page with no posts", () => {
    expect(parseTimeline([{ type: "TimelineAddEntries", entries: [entry("1", tweet("1", "a"))] }, { type: "TimelineReplaceEntry", entry: cursor("C2") }]).next).toBe("C2");
    expect(parseTimeline([{ type: "TimelineAddEntries", entries: [cursor("C3")] }])).toEqual({ items: [], next: null });
  });
});

describe("X requests", () => {
  const fetchMock = vi.fn();
  const home = (entries: object[]) => ({ data: { home: { home_timeline_urt: { instructions: [{ type: "TimelineAddEntries", entries }] } } } });

  beforeEach(() => {
    fetchJson.mockReset();
    fetchJson.mockResolvedValue({ graphql: { HomeTimeline: { queryId: "HOME", features: { f: true } }, SearchTimeline: { queryId: "SEARCH", features: { f: true } } } });
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads the home timeline with the session cookies, the csrf token and a signed transaction id", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(home([entry("1", tweet("1", "hello")), cursor("NEXT")]))));
    const page = await fetchX("h:1:C1");
    expect(page).toMatchObject({ items: [{ title: "hello" }], next: "h:2:NEXT" });
    const [url, init] = fetchMock.mock.calls[0]!;
    const u = new URL(url as string);
    expect(u.pathname).toBe("/i/api/graphql/HOME/HomeTimeline");
    expect(JSON.parse(u.searchParams.get("variables")!)).toMatchObject({ cursor: "C1", includePromotedContent: false });
    expect(init.headers).toMatchObject({ cookie: "auth_token=auth; ct0=ct0", "x-csrf-token": "ct0", "x-client-transaction-id": "tx-id" });
  });

  it("searches Top for hot and Latest for latest, paging by cursor", async () => {
    const search = (entries: object[]) => ({ data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ type: "TimelineAddEntries", entries }] } } } } });
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(search([entry("1", tweet("1", "gta 6 news")), cursor("S2")]))));
    expect((await searchX("gta 6", 0)).map((i) => i.title)).toEqual(["gta 6 news"]);
    await searchX("gta 6", 1);
    await searchX("gta 6", 0, "latest");
    const vars = fetchMock.mock.calls.map(([url]) => JSON.parse(new URL(url as string).searchParams.get("variables")!));
    expect(vars[0]).toMatchObject({ rawQuery: "gta 6", product: "Top" });
    expect(vars[1]).toMatchObject({ product: "Top", cursor: "S2" });
    expect(vars[2]).toMatchObject({ product: "Latest" });
  });

  it("reads 5 home pages (X repeats itself after that), then each interest's Top search", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(home([entry("1", tweet("1", "hello")), cursor("MORE")]))));
    expect((await fetchX(null)).next).toBe("h:1:MORE");
    expect((await fetchX("h:4:C")).next).toBe("l:0");
  });

  it("after the home timeline, pages each interest's X List (100 posts a request) instead of searching", async () => {
    const list = { data: { list: { tweets_timeline: { timeline: { instructions: [{ type: "TimelineAddEntries", entries: [entry("7", tweet("7", "list post")), cursor("L2")] }] } } } } };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(list)));
    expect(await fetchX("l:0")).toMatchObject({ items: [{ title: "list post" }], next: "l:1" });
    const [url] = fetchMock.mock.calls[0]!;
    const u = new URL(url as string);
    expect(u.pathname).toMatch(/\/ListLatestTweetsTimeline$/);
    expect(JSON.parse(u.searchParams.get("variables")!)).toMatchObject({ listId: expect.any(String), count: 100 });
  });


  it("stops searching once X says the search allowance is used up, and says when it returns", async () => {
    const search = { data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [{ type: "TimelineAddEntries", entries: [entry("1", tweet("1", "a"))] }] } } } } };
    const reset = Math.ceil(Date.now() / 1000) + 600;
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(search), { headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(reset) } }));
    await searchX("budget one", 0);
    await expect(searchX("budget two", 0)).rejects.toThrow(/X rate limit: searches resume in 10 min/);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the second search never reached X
  });

  it("names the cookies to replace when X rejects the login (the web's fix hint matches X_AUTH_TOKEN)", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 401 }));
    await expect(fetchX(null)).rejects.toThrow(/X_AUTH_TOKEN/);
  });
});
