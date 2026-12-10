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

  it("keeps the archives' error when monid finds nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(searchReddit("zzzz", 0)).rejects.toThrow(/did not answer/);
  });
});
