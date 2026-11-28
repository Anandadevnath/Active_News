import { describe, expect, it, vi } from "vitest";

const { runReach } = vi.hoisted(() => ({ runReach: vi.fn() }));
vi.mock("../src/sources/reach.js", () => ({ runReach }));

import { fetchFacebook, searchFacebook } from "../src/sources/facebook.js";
import type { RawItem } from "../src/types.js";

const reachItem = (url: string, title = url, description = ""): RawItem => ({
  platform: "facebook",
  title,
  url,
  author: "",
  description,
  publishedAt: null,
  discussionUrl: null,
  video: null,
  thumbnail: null,
  metrics: {},
});

describe("facebook fetch", () => {
  it("keeps only video and reel results, dropping posts, photos, pages and profiles", async () => {
    runReach.mockResolvedValueOnce([
      reachItem("https://www.facebook.com/watch/?v=456", "2:44", "Cooking stir fried eggs yummy"),
      reachItem("https://www.facebook.com/watch/?v=999", "12:58Live news broadcast", "card text"),
      reachItem("https://www.facebook.com/NASA/posts/123", "a text post"),
      reachItem("https://www.facebook.com/Crunchyroll/videos/420257352218107/", "a page video"),
      reachItem("https://www.facebook.com/reel/789/", "a reel"),
      reachItem("https://www.facebook.com/watch/?ref=search&v=10156087309556772&external_log_id=x", "a search video"),
      reachItem("https://www.facebook.com/photo/?fbid=123&set=gm.1", "a photo post"),
      reachItem("https://www.facebook.com/stories/1584/abc/", "a story"),
      reachItem("https://www.facebook.com/NASA"),
      reachItem("https://www.facebook.com/groups/123/", "a group"),
      reachItem("https://www.facebook.com/profile.php?id=9", "a profile"),
    ]);
    const page = await fetchFacebook(null);
    expect(runReach).toHaveBeenCalledWith("facebook", ["facebook", "search", expect.any(String), "--limit", "30"]);
    expect(page.items.map((i) => i.url)).toEqual([
      "https://www.facebook.com/watch/?v=456",
      "https://www.facebook.com/watch/?v=999",
      "https://www.facebook.com/Crunchyroll/videos/420257352218107/",
      "https://www.facebook.com/reel/789/",
      "https://www.facebook.com/watch/?ref=search&v=10156087309556772&external_log_id=x",
    ]);
    expect(page.items[0]!.title).toBe("Cooking stir fried eggs yummy"); // duration-only title replaced with the card text
    expect(page.items[1]!.title).toBe("Live news broadcast"); // leading duration badge stripped
    expect(page.next).toBe("1");
  });

  it("searches the next interest for deeper pages", async () => {
    runReach.mockResolvedValueOnce([]);
    await fetchFacebook("2");
    expect(runReach).toHaveBeenLastCalledWith("facebook", ["facebook", "search", "artificial intelligence", "--limit", "30"]);
  });
});

describe("facebook search", () => {
  it("answers page 0 live with video results only and leaves later pages to the pool", async () => {
    runReach.mockResolvedValueOnce([
      reachItem("https://www.facebook.com/Crunchyroll/videos/1/", "one piece fan video"),
      reachItem("https://www.facebook.com/NASA/posts/2/", "one piece text post"),
    ]);
    const items = await searchFacebook("one piece", 0);
    expect(items.map((i) => i.title)).toEqual(["one piece fan video"]);
    expect(await searchFacebook("one piece", 1)).toEqual([]);
    expect(runReach).toHaveBeenCalledTimes(1);
  });
});
