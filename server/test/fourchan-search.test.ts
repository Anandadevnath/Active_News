import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchJson, fetchText } = vi.hoisted(() => ({ fetchJson: vi.fn(), fetchText: vi.fn() }));
vi.mock("../src/sources/http.js", () => ({ fetchJson, fetchText }));

const { fetchFourchan, searchFourchan } = await import("../src/sources/fourchan.js");

const catalog = (threads: object[]) => [{ threads }];

beforeEach(() => {
  fetchJson.mockReset();
  fetchText.mockReset();
});

/** boards.json, then each board's catalog; archive hosts answer with a single post per search. */
function mockSources(threads: object[]) {
  fetchJson.mockImplementation(async (url: string) => {
    if (url.includes("boards.json")) return { boards: [{ board: "a", ws_board: 1 }] };
    if (url.includes("catalog.json")) return threads.length ? catalog(threads) : [];
    if (url.includes("desuarchive.org")) {
      return { 0: { posts: [{ num: "9", thread_num: "9", title: "Archived One Piece thread", timestamp: 1, board: { shortname: "a" } }] } };
    }
    return { error: "No results found." };
  });
}

describe("4chan search", () => {
  it("finds a live thread by words that only appear in its preview replies, not the OP", async () => {
    mockSources([
      { no: 1, sub: "Anime General", com: "what are you watching", replies: 4, last_replies: [{ com: "zoro finally found the one piece" }] },
      { no: 2, sub: "Cooking", com: "bread thread" },
    ]);
    await fetchFourchan();
    const items = await searchFourchan("zoro one piece", 0);
    expect(items.map((i) => i.title)).toContain("Anime General");
    expect(items.map((i) => i.title)).not.toContain("Cooking");
  });

  it("requires every keyword from the archives, and also asks for them in subjects", async () => {
    mockSources([]);
    await searchFourchan("one piece zoro", 0);
    const searches = fetchJson.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.includes("chan/search"));
    expect(searches.some((u) => u.searchParams.get("text") === "+one +piece +zoro" && u.searchParams.get("results") === "thread")).toBe(true);
    expect(searches.some((u) => u.searchParams.get("subject") === "+one +piece +zoro")).toBe(true);
  });

  it("keeps a free-text query whole, and pages archives with the same words", async () => {
    // a full page: the search keeps going on page 2 with the same keywords
    fetchJson.mockResolvedValue({
      0: { posts: Array.from({ length: 25 }, (_, i) => ({ num: String(i), thread_num: String(i), title: `t${i}`, timestamp: 1, board: { shortname: "a" } })) },
    });
    await searchFourchan("when is the next chapter", 0);
    const first = fetchJson.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.includes("chan/search"));
    // question words are dropped, the rest must all match
    expect(first[0]!.searchParams.get("text")).toBe("+next +chapter");
    await searchFourchan("when is the next chapter", 1);
    const second = fetchJson.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.includes("chan/search") && u.searchParams.get("page") === "2");
    // page 2 asks the same archives for the same words, so the offsets do not slide
    expect(second.length).toBeGreaterThan(0);
    expect(second.every((u) => (u.searchParams.get("text") ?? u.searchParams.get("subject")) === "+next +chapter")).toBe(true);
  });

  it("returns an archived clip as a playable video", async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url.includes("chan/search") && url.includes("arch.b4k.dev")) {
        return {
          0: {
            posts: [{
              num: "5",
              thread_num: "5",
              title: "Blender timelapse",
              timestamp: 2,
              board: { shortname: "v" },
              media: { thumb_link: "https://arch.b4k.dev/v/thumb/5s.jpg", media_link: "https://arch.b4k.dev/v/image/5.webm" },
            }],
          },
        };
      }
      return { error: "No results found." };
    });
    await searchFourchan("blender timelapse", 0);
    const items = await searchFourchan("blender timelapse", 0);
    expect(items.find((i) => i.title === "Blender timelapse")).toMatchObject({
      video: { kind: "file", url: "https://arch.b4k.dev/v/image/5.webm" },
      publishedAt: "1970-01-01T00:00:02.000Z",
    });
  });
});
