import { describe, expect, it } from "vitest";

import { timeAgo } from "../../web/lib/format.js";
import { isAuthor } from "../src/feed.js";
import { decodeEntities } from "../src/media.js";
import { parseMastoStatus } from "../src/sources/mastodon.js";
import { NewsStore } from "../src/store.js";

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

it("leaves an impossible character reference as written instead of throwing", () => {
  expect(decodeEntities("a &#x110000; &#99999999; &#65;")).toBe("a &#x110000; &#99999999; A");
});
