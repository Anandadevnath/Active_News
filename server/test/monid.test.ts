import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config.js", () => ({ config: { monidApiKey: "test-key", redditClientId: "", redditClientSecret: "" } }));
vi.mock("../src/sources/http.js", () => ({
  fetchJson: vi.fn(async () => {
    throw new Error("HTTP 403"); // reddit.com blocked
  }),
}));
vi.mock("../src/sources/arctic.js", () => ({
  ARCTIC_CURSOR: "arctic:",
  arcticRefresh: vi.fn(),
  arcticStep: vi.fn(),
  arcticSearchPage: vi.fn(async () => {
    throw new Error("Reddit search: Arctic Shift and PullPush did not answer");
  }),
}));

const { toRedditPost } = await import("../src/sources/monid.js");
const { parseListing, searchReddit } = await import("../src/sources/reddit.js");

const monidPost = {
  id: "1yfdly4",
  url: "https://www.reddit.com/r/formula1/comments/1yfdly4/this_years_champion/",
  title: "This year's champion is younger than the F2 champion",
  subreddit: "formula1",
  author: { handle: "someone" },
  text: null,
  likes: 1199,
  comments: 27,
  postedAt: "2026-12-07T20:23:05.647Z",
  thumbnailUrl: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("monid Reddit search", () => {
  it("turns a monid post into a Reddit card with its subreddit, score and date", () => {
    const [item] = parseListing({ data: { children: [{ data: toRedditPost(monidPost) }] } });
    expect(item).toMatchObject({
      platform: "reddit",
      author: "r/formula1 · u/someone",
      discussionUrl: "https://www.reddit.com/r/formula1/comments/1yfdly4/this_years_champion/",
      publishedAt: "2026-12-07T20:23:05.647Z",
      metrics: { score: 1199, comments: 27 },
    });
  });

  it("answers Reddit search from monid when both archives are down", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "COMPLETED", output: { posts: [monidPost] } })));
    vi.stubGlobal("fetch", fetchMock);
    const items = await searchReddit("formula 1", 0);
    expect(items.map((i) => i.title)).toEqual([monidPost.title]);
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ endpoint: "/free/reddit/search", input: { body: { query: "formula 1" } } });
  });

  it("asks a question that finds few posts once more without its weakest word, over all time", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      JSON.parse(String(init.body)).input.body.query.includes("make")
        ? new Response("", { status: 404 }) // monid needs every word: "make" matches nothing
        : new Response(JSON.stringify({ output: { posts: [monidPost] } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchReddit("how to make anime website", 0)).toHaveLength(1);
    expect(fetchMock.mock.calls.map((c) => JSON.parse(String(c[1].body)).input.body)).toEqual([
      { query: "anime website make", limit: 10, postedWithin: "all-time" },
      { query: "anime website", limit: 10, postedWithin: "all-time" },
    ]);
  });

  it("asks monid when the archives keep the reader waiting, without waiting for them", async () => {
    const { arcticSearchPage } = await import("../src/sources/arctic.js");
    vi.mocked(arcticSearchPage).mockImplementationOnce(() => new Promise(() => {})); // PullPush hanging
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ output: { posts: [monidPost] } }))));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const items = searchReddit("slow question here", 0);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await items).map((i) => i.title)).toEqual([monidPost.title]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the subreddits monid's posts came from on the next pages", async () => {
    const { arcticSearchPage } = await import("../src/sources/arctic.js");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ output: { posts: [monidPost] } }))));
    const more = { ...parseListing({ data: { children: [{ data: { ...toRedditPost(monidPost), title: "More F1 talk", permalink: "/r/formula1/comments/other/" } }] } })[0]! };
    vi.mocked(arcticSearchPage)
      .mockRejectedValueOnce(new Error("archives down")) // the question search itself
      .mockResolvedValueOnce({ items: [more], next: { subs: {}, filtered: { formula1: 5 }, page: 1, pullpush: null } })
      .mockResolvedValueOnce({ items: [{ ...more, title: "Page two" }], next: null });
    expect((await searchReddit("led question", 0)).map((i) => i.title)).toEqual([monidPost.title]);
    expect((await searchReddit("led question", 1)).map((i) => i.title)).toEqual(["More F1 talk"]);
    expect(vi.mocked(arcticSearchPage).mock.calls[1]![1]).toEqual({ subs: {}, filtered: { formula1: 0 }, page: 0, pullpush: null });
    expect((await searchReddit("led question", 2)).map((i) => i.title)).toEqual(["Page two"]);
  });

  it("keeps the archives' error when monid finds nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(searchReddit("zzzz", 0)).rejects.toThrow(/did not answer/);
  });
});
