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
    const found = items.find((i) => i.title === "Anime General");
    // the card shows the reply that matched, not an OP that never names the topic
    expect(found?.description).toBe("zoro finally found the one piece");
    expect(items.map((i) => i.title)).not.toContain("Cooking");
  });

  it("requires every keyword from the archives, and also asks for them in subjects", async () => {
    mockSources([]);
    await searchFourchan("one piece zoro", 0);
    const searches = fetchJson.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.includes("chan/search"));
    expect(searches.some((u) => u.searchParams.get("text") === "+one +piece +zoro" && !u.searchParams.has("results"))).toBe(true);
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

  it("drops archive posts that only have the words apart, and shows the matching reply itself", async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (!url.includes("chan/search") || !url.includes("desuarchive.org") || !url.includes("text=")) return { error: "No results found." };
      return {
        0: {
          posts: [
            { num: "7", thread_num: "1", comment: "Where Winds Meet patch is out", timestamp: 3, board: { shortname: "v" } },
            { num: "8", thread_num: "2", comment: "will they even meet in Winds of Winter", timestamp: 2, board: { shortname: "lit" } },
          ],
        },
      };
    });
    const items = await searchFourchan("where winds meet", 0);
    expect(items.map((i) => i.title)).toEqual(["Where Winds Meet patch is out"]);
    expect(items[0]!.url).toContain("/v/thread/1/#7"); // the reply, inside its thread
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

describe("4chan Latest", () => {
  it("keeps a quiet archive's old posts back until the busy one has been read that far", async () => {
    const posts = (board: string, ...hours: number[]) => hours.map((h) => ({ num: String(h), thread_num: String(h), title: `storm ${board} ${h}`, timestamp: Math.floor(Date.now() / 1000) - h * 3_600, board: { shortname: board } }));
    const hours = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
    fetchJson.mockImplementation(async (url: string) => {
      const { hostname, searchParams: p } = new URL(url);
      const found = !p.has("text") ? [] : hostname === "desuarchive.org" ? posts("g", ...(p.get("page") === "1" ? hours(1, 25) : hours(26, 5))) : hostname === "arch.b4k.dev" && p.get("page") === "1" ? posts("v", 20, 5_000) : [];
      return found.length > 0 ? { 0: { posts: found } } : { error: "No results found." };
    });
    const old = async (page: number, sort: "latest" | "hot") => (await searchFourchan("storm", page, sort)).map((i) => i.title).filter((t) => t.startsWith("storm v"));
    expect([await old(0, "latest"), await old(1, "latest")]).toEqual([["storm v 20"], ["storm v 5000"]]);
    expect(await old(0, "hot")).toEqual(["storm v 20", "storm v 5000"]);
  });
});

describe("threadTitle", () => {
  it("drops a general's board tag and replaces a bare tag with the post text", async () => {
    const { threadTitle } = await import("../src/sources/fourchan.js");
    expect(threadTitle("/spg/ - Silver Palace General #3", "")).toBe("Silver Palace General #3");
    expect(threadTitle("/nfl/", "Week 14 thread")).toBe("Week 14 thread");
    expect(threadTitle("What is this?", "x")).toBe("What is this?");
  });
});
