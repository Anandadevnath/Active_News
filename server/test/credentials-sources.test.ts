import { afterEach, describe, expect, it, vi } from "vitest";

import { config } from "../src/config.js";
import { redditApiGet } from "../src/sources/reddit-api.js";

afterEach(() => vi.unstubAllGlobals());

describe("Reddit official API", () => {
  it("gets an app-only token once and sends it as a bearer", async () => {
    Object.assign(config, { redditClientId: "id", redditClientSecret: "secret" });
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("access_token")
        ? new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }))
        : new Response(JSON.stringify({ data: { children: [] } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    await redditApiGet("/r/news/hot");
    await redditApiGet("/r/news/hot?after=x");
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.filter(([u]) => u.includes("access_token"))).toHaveLength(1);
    expect(calls[1]![0]).toBe("https://oauth.reddit.com/r/news/hot");
    expect((calls[1]![1].headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });
});

describe("Reddit logged-in search", () => {
  it("searches Reddit itself with the session cookie, page after page by its `after`", async () => {
    Object.assign(config, { redditClientId: "", redditClientSecret: "", redditSession: "sess" });
    const { searchReddit } = await import("../src/sources/reddit.js");
    const post = (id: string) => ({ data: { id, title: `Post ${id}`, permalink: `/r/x/comments/${id}/`, url: `https://reddit.com/r/x/comments/${id}/`, subreddit: "x", created_utc: 1_800_000_000 } });
    const fetchMock = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.includes("after=t3_b") ? { data: { children: [post("c")], after: null } } : { data: { children: [post("a"), post("b")], after: "t3_b" } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect((await searchReddit("anime website", 0)).map((i) => i.title)).toEqual(["Post a", "Post b"]);
      expect((await searchReddit("anime website", 1)).map((i) => i.title)).toEqual(["Post c"]);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toMatch(/^https:\/\/www\.reddit\.com\/search\.json\?q=anime\+website/);
      expect((init.headers as Record<string, string>).Cookie).toBe("reddit_session=sess");
    } finally {
      Object.assign(config, { redditSession: "" });
    }
  });

  it("says the login expired when Reddit redirects to its login page", async () => {
    Object.assign(config, { redditSession: "old" });
    const { redditCookieGet } = await import("../src/sources/reddit-api.js");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { Location: "/login" } })));
    try {
      await expect(redditCookieGet("/search.json?q=x")).rejects.toThrow(/login expired/);
    } finally {
      Object.assign(config, { redditSession: "" });
    }
  });
});
