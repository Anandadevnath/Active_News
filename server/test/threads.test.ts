import { describe, expect, it, vi } from "vitest";

const { fetchText } = vi.hoisted(() => ({ fetchText: vi.fn() }));
vi.mock("../src/sources/http.js", () => ({ fetchText }));
const { parseThreadsPage, searchThreads } = await import("../src/sources/threads.js");

const page = (data: unknown) => `<html><script type="application/json" data-sjs>${JSON.stringify(data)}</script></html>`;
const post = { code: "Ab_1", caption: { text: "Hello chess" }, user: { username: "ann.b", is_verified: true }, taken_at: 1_796_000_000, like_count: 7, text_post_app_info: { direct_reply_count: 2 }, carousel_media: [{ image_versions2: { candidates: [{ url: "https://cdn.example/p.jpg" }] } }] };
const results = (...posts: unknown[]) => page({ searchResults: { edges: posts.map((p) => ({ node: { thread: { thread_items: [{ post: p }] } } })) } });

describe("Threads", () => {
  it("reads the posts embedded in a page, once each, and skips one without text", () => {
    const items = parseThreadsPage(results(post, post, { ...post, code: "x2", caption: null }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ platform: "threads", url: "https://www.threads.com/@ann.b/post/Ab_1", author: "@ann.b", verified: true, thumbnail: "https://cdn.example/p.jpg", metrics: { score: 7, comments: 2 } });
  });

  it("tells a search with no matches from a page without posts", () => {
    expect(parseThreadsPage(results())).toEqual([]);
    expect(() => parseThreadsPage("<html>Log in</html>")).toThrow("no posts");
  });

  it("asks for the recent posts, on one page, when the newest are wanted", async () => {
    fetchText.mockReset().mockResolvedValue(results(post));
    expect(await searchThreads("chess", 0, "latest")).toHaveLength(1);
    expect(fetchText.mock.calls[0]![0]).toBe("https://www.threads.com/search?q=chess&serp_type=default&filter=recent");
    expect(await searchThreads("chess", 1, "latest")).toEqual([]);
    expect(fetchText).toHaveBeenCalledTimes(1);
  });

  it("pages a search through its tabs, then ends", async () => {
    fetchText.mockClear();
    fetchText.mockResolvedValue(results(post));
    expect(await searchThreads("chess", 2)).toHaveLength(1);
    expect(fetchText.mock.calls[0]![0]).toBe("https://www.threads.com/search?q=chess&serp_type=tags");
    expect(await searchThreads("chess", 3)).toEqual([]);
    expect(fetchText).toHaveBeenCalledTimes(1);
  });
});
