import { afterEach, describe, expect, it, vi } from "vitest";

import { loadProfile } from "../src/sources/profiles.js";

const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("profiles", () => {
  it("asks mastodon.social for another server's account, never that server", async () => {
    const fetch = vi.fn(async (url: string | URL) => answer(String(url).includes("/lookup") ? { id: "7", acct: "jo@other.example", display_name: "Jo" } : []));
    vi.stubGlobal("fetch", fetch);
    const profile = await loadProfile("mastodon", "https://other.example/@jo/123", "Jo", 0);
    expect(profile).toMatchObject({ name: "Jo", items: [], hasMore: false });
    expect(fetch.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual(["mastodon.social", "mastodon.social"]);
    expect(String(fetch.mock.calls[0]![0])).toContain("acct=jo%40other.example");
  });

  it("refuses a link that names no account", async () => {
    await expect(async () => loadProfile("bluesky", "https://example.com/profile/x", "", 0)).rejects.toThrow("no Bluesky account");
    await expect(async () => loadProfile("hackernews", "https://news.ycombinator.com/item?id=1", "a,story_1", 0)).rejects.toThrow("no Hacker News user");
  });
});
