import { describe, expect, it } from "vitest";

import { parseThread } from "../src/sources/fourchan.js";
import { parseMetaDescription } from "../src/sources/article.js";
import { parseHnItem } from "../src/sources/hackernews.js";
import { parseEntry, relativeToIso, shortDetails, videoToEntry } from "../src/sources/youtube.js";

describe("hacker news", () => {
  it("uses the discussion link when a story has no url", () => {
    const item = parseHnItem({ id: 7, type: "story", title: "Ask HN", by: "pg", score: 5, descendants: 3, time: 0, text: "<p>body</p>" });
    expect(item).toMatchObject({ url: "https://news.ycombinator.com/item?id=7", description: "body", metrics: { score: 5, comments: 3 } });
  });

  it("keeps jobs and polls, like the site itself lists them", () => {
    expect(parseHnItem({ id: 1, type: "job", title: "Acme is hiring", by: "acme", time: 0 })).toMatchObject({
      title: "Acme is hiring",
      url: "https://news.ycombinator.com/item?id=1",
    });
    expect(parseHnItem({ id: 2, type: "poll", title: "Poll: tabs or spaces?", by: "pg", score: 3, time: 0 })).toMatchObject({ title: "Poll: tabs or spaces?" });
    expect(parseHnItem({ id: 3, type: "comment", title: "reply" })).toBeNull();
    expect(parseHnItem(null)).toBeNull();
  });

  it("reads the item kind from an Algolia hit's tags and its text from job_text", async () => {
    const { parseAlgoliaHit } = await import("../src/sources/hackernews.js");
    expect(parseAlgoliaHit({ objectID: "9", title: "Acme is hiring", author: "acme", created_at_i: 1, _tags: ["job", "author_acme"], job_text: "<p>Role</p>" })).toMatchObject({
      title: "Acme is hiring",
      description: "Role",
    });
    expect(parseAlgoliaHit({ objectID: "10", title: "Poll: tabs?", _tags: ["poll"] })).not.toBeNull();
  });

  it("reads og:description before the plain one", () => {
    const html = '<meta name="description" content="plain"><meta property="og:description" content="OG &amp; co">';
    expect(parseMetaDescription(html)).toBe("OG & co");
    expect(parseMetaDescription("<p>none</p>")).toBe("");
  });
});

describe("4chan", () => {
  it("turns webm into video and images into thumbnails", () => {
    const clipItem = parseThread({ no: 2, sub: "Clip", com: "Big <b>news</b>", replies: 3, time: 1, tim: 99, ext: ".webm" }, "news");
    const imageItem = parseThread({ no: 3, com: "image only", tim: 5, ext: ".jpg" }, "news");
    expect(clipItem).toMatchObject({ title: "Clip", description: "Big news", video: { kind: "file", url: "https://i.4cdn.org/news/99.webm" } });
    expect(imageItem).toMatchObject({ video: null, thumbnail: "https://i.4cdn.org/news/5s.jpg", description: "" });
  });
});

describe("youtube", () => {
  it("builds an embeddable item and rejects bad entries", () => {
    const item = parseEntry({ id: "dQw4w9WgXcQ", title: "T", channel: "C", description: "D", view_count: 9 });
    expect(item).toMatchObject({ author: "C", video: { kind: "youtube", id: "dQw4w9WgXcQ" }, metrics: { views: 9 } });
    expect(parseEntry({ title: "no id" })).toBeNull();
    expect(parseEntry({ id: "dQw4w9WgXcQ", title: "T", timestamp: 1_795_687_486 })!.publishedAt).toBe("2026-11-26T10:04:46.000Z"); // yt-dlp's own date
  });

  it("turns YouTube's relative upload times into dates", () => {
    const now = Date.parse("2026-11-26T12:00:00Z");
    expect(relativeToIso("3 hours ago", now)).toBe("2026-11-26T09:00:00.000Z");
    expect(relativeToIso("Streamed 2 days ago", now)).toBe("2026-11-24T12:00:00.000Z");
    expect(relativeToIso("5 minutes ago", now)).toBe("2026-11-26T11:55:00.000Z");
    expect(relativeToIso("1 month ago", now)).toBe("2026-10-27T12:00:00.000Z");
    expect(relativeToIso("2y ago", now)).toBe("2024-11-26T12:00:00.000Z");
    expect(relativeToIso("2mo ago", now)).toBe("2026-09-27T12:00:00.000Z");
    expect(relativeToIso("Streamed 57 min ago", now)).toBe("2026-11-26T11:03:00.000Z");
    expect(relativeToIso(undefined, now)).toBeNull();
  });

  it("maps a youtubei.js video into an entry with numeric views", () => {
    const text = (s: string) => ({ toString: () => s });
    const entry = videoToEntry({ id: "dQw4w9WgXcQ", title: text("T"), author: { name: "C" }, view_count: text("4,196,544 views"), published: text("2y ago") });
    expect(entry).toMatchObject({ id: "dQw4w9WgXcQ", title: "T", channel: "C", view_count: 4196544, published: "2y ago" });
  });

  it("tells the channel's picture and tick, the length, or that a video is on air and how many watch", () => {
    const text = (s: string) => ({ toString: () => s });
    const video = { id: "dQw4w9WgXcQ", title: text("T"), author: { name: "C", is_verified: true, best_thumbnail: { url: "https://yt3.ggpht.com/c" } } };
    expect(parseEntry(videoToEntry({ ...video, duration: { seconds: 1604 }, view_count: text("13,204 views") }))).toMatchObject({ avatar: "https://yt3.ggpht.com/c", verified: true, duration: 1604, live: undefined, metrics: { views: 13204 } });
    expect(parseEntry(videoToEntry({ ...video, duration: { seconds: 0 }, badges: [{ style: "BADGE_STYLE_TYPE_LIVE_NOW" }], view_count: text("714 watching") }))).toMatchObject({ duration: undefined, live: true, metrics: { views: 714 } });
    const ytDlp = { id: "dQw4w9WgXcQ", title: "T", channel_is_verified: null };
    expect(parseEntry({ ...ytDlp, live_status: "is_live", duration: null, concurrent_view_count: 714 })).toMatchObject({ verified: undefined, duration: undefined, live: true, metrics: { views: 714 } });
    expect(parseEntry({ ...ytDlp, live_status: "was_live", duration: 60, view_count: 9 })).toMatchObject({ duration: 60, live: undefined, metrics: { views: 9 } });
  });

  it("reads who posted a Short, when, and its length from the Short's own answer", () => {
    const header = { videoDescriptionHeaderRenderer: { channel: { simpleText: "Rankrushtier " }, channelThumbnail: { thumbnails: [{ url: "https://yt3.ggpht.com/r" }] } } };
    const engagementPanels = [{}, { engagementPanelSectionListRenderer: { content: { structuredDescriptionContentRenderer: { items: [{}, header] } } } }];
    const playerResponse = { videoDetails: { author: "Rankrushtier", lengthSeconds: "65" }, microformat: { playerMicroformatRenderer: { publishDate: "2026-09-19T06:00:19-07:00" } } };
    expect(shortDetails({ playerResponse, engagementPanels })).toEqual({ author: "Rankrushtier", avatar: "https://yt3.ggpht.com/r", duration: 65, publishedAt: "2026-09-19T13:00:19.000Z" });
    expect(shortDetails({ engagementPanels })).toEqual({ author: "Rankrushtier", avatar: "https://yt3.ggpht.com/r" }); // no player: the listed age stays
    expect(() => shortDetails({})).toThrow("names no channel"); // asked for again later, not remembered
  });
});

describe("article preview image", () => {
  it("reads og:image as an absolute https URL and rejects http", async () => {
    const { parseMetaImage } = await import("../src/sources/article.js");
    expect(parseMetaImage('<meta property="og:image" content="/img/a.jpg">', "https://site.com/post")).toBe("https://site.com/img/a.jpg");
    expect(parseMetaImage('<meta name="twitter:image" content="http://x.com/b.png">', "https://site.com/")).toBeNull();
    expect(parseMetaImage("<p>none</p>", "https://site.com/")).toBeNull();
  });
});

describe("search matching", () => {
  it("drops question words and needs names as a whole phrase", async () => {
    const { filterByQuery, keywords } = await import("../src/feed.js");
    const matchesQuery = (text: string, query: string) => filterByQuery([text], (t) => t, query).length > 0;
    expect(keywords("Why is the rice price rising?")).toEqual(["rice", "price", "rising"]);
    expect(keywords("what is it")).toEqual(["what", "is", "it"]); // only stop words: keep them all
    expect(matchesQuery("Elden Ring general - Nightreign DLC thread", "elden ring")).toBe(true);
    expect(matchesQuery("ring elden", "elden ring")).toBe(false);
    expect(matchesQuery("One  Piece!", "one piece")).toBe(true);
    expect(matchesQuery("one big piece of cake", "one piece")).toBe(false);
    expect(matchesQuery("one of the best pieces of tech", "one piece")).toBe(false);
    expect(matchesQuery("【Ado】シンカ (Shinka) MV", "【Ado】シンカ")).toBe(true); // words split by punctuation, not spaces
    expect(matchesQuery("Ado - シンカ (bass backing track)", "ado シンカ")).toBe(true);
    expect(matchesQuery("Ladybird adopts Rust", "ado")).toBe(false);
    expect(matchesQuery("Without further ado, the Ado concert", "ado")).toBe(true);
    expect(matchesQuery("one 日本語のテキスト piece", "one piece")).toBe(false); // letters of any script are not a separator
    expect(matchesQuery("I picked the last one. Piece by piece", "one piece")).toBe(false); // nor a sentence break
  });

  it.each([
    // names keep their small words, or go without them
    ["game of thrones", "Game of Thrones creator speaks", true],
    ["the last of us", "The Last of Us season 3", true],
    ["the last of us", "The last bus for us", false],
    // a question's words, or two subjects joined by a small word, count in any order
    ["how to learn rust", "Rust in 10 minutes: learning the borrow checker", true],
    ["how to learn rust", "How to learn Go", false],
    ["war in ukraine", "Ukraine: day 1,400 of the war", true],
    // letters of other scripts stay whole, with their marks; Latin accents and apostrophes are optional
    ["বাংলাদেশ", "বাংলাদেশের বাজেট", true],
    ["বাংলাদেশ", "বাংলা গান", false],
    ["pokemon go", "Pokémon GO update", true],
    ["assassins creed", "Assassin’s Creed Hexe", true],
    // typed punctuation, and numbers written with or without a gap
    ["node.js", "Node.js 26 is out", true],
    ["c++", "What C++26 brings", true],
    ["c++", "Learn C in a week", false],
    ["gta 6", "GTA6 trailer 3", true],
    ["gta6", "GTA 6 trailer 3", true],
    ["gta 6", "GTA 60 FPS mod", false],
    ["spider-man", "Spiderman 4", true],
  ])("search for %j: %j is a match: %s", async (query, title, expected) => {
    const { filterByQuery } = await import("../src/feed.js");
    expect(filterByQuery([title], (t) => t, query).length > 0).toBe(expected);
  });

  it("matches every keyword of a question in any order, then drops keywords from the end when nothing does", async () => {
    const { filterByQuery } = await import("../src/feed.js");
    const matchesQuery = (text: string, query: string) => filterByQuery([text], (t) => t, query).length > 0;
    expect(matchesQuery("Rice prices keep rising in Japan", "why is rice price rising")).toBe(true);
    expect(matchesQuery("Coal prices rising", "why is rice price rising")).toBe(false);
    const titles = ["Why are rice prices still high?", "Coal prices rising"];
    expect(filterByQuery(titles, (t) => t, "rice price rising")).toEqual(["Why are rice prices still high?"]);
    expect(filterByQuery(["Rice prices rising fast", ...titles], (t) => t, "rice price rising")).toEqual(["Rice prices rising fast"]);
  });

  it("gives up generic words like 'make' before topic words, and ranks titles by keywords matched", async () => {
    const { dropOrder, filterByQuery, keywords, relevance } = await import("../src/feed.js");
    const query = "how to make anime website";
    expect(dropOrder(keywords(query))).toEqual(["anime", "website", "make"]);
    const titles = ["Studio Ghibli makes 38 albums of anime music", "Show HN: an anime websites directory", "Make a website in 10 minutes"];
    expect(filterByQuery(titles, (t) => t, query)).toEqual(["Show HN: an anime websites directory"]);
    expect(titles.map((t) => relevance(t, query))).toEqual([2, 2, 2]);
    expect(relevance("How I made my anime website", query)).toBe(2); // "made" is not "make"
    expect(relevance("Make an anime website with React", query)).toBe(3);
  });

  it("tells a name ('Ado') from the same word in lower case ('without further ado')", async () => {
    const { namedMatch } = await import("../src/feed.js");
    expect(namedMatch("Ado tops the chart", "ado")).toBe(1);
    expect(namedMatch("ADO brings LIDAR to e-bikes", "ado")).toBe(1);
    expect(namedMatch("Without further ado...", "ado")).toBe(0);
    expect(namedMatch("Adopt Me! Roblox update", "ado")).toBe(0);
  });
});

describe("refresh rotation", () => {
  it("covers every index before repeating", async () => {
    const { rotation } = await import("../src/sources/interests.js");
    const next = rotation(5, 2);
    expect([next(), next(), next()]).toEqual([[0, 1], [2, 3], [4, 0]]);
  });
});

describe("YouTube repeats", () => {
  it("keeps one video per channel and title, ignoring hashtags", async () => {
    const { dropRepeats } = await import("../src/sources/youtube.js");
    const v = (id: string, title: string, author = "Paji") => parseEntry({ id: id.repeat(11), title, channel: author })!;
    const kept = dropRepeats([v("a", "GTA 5 LIVE #gta5 #shorts"), v("b", "GTA 5 LIVE #gta5 #pajiislive"), v("c", "GTA 5 LIVE", "Other"), v("d", "Elden Ring tips")]);
    expect(kept.map((i) => i.url.slice(-11))).toEqual(["aaaaaaaaaaa", "ccccccccccc", "ddddddddddd"]);
  });
});

describe("YouTube newest-first windows", () => {
  it("reads each upload window in one page, continues only the last one, and drops uploads of earlier windows", async () => {
    const { nextWindow, windowNewest, LATEST_WINDOWS } = await import("../src/sources/youtube.js");
    const continuation = { videos: [], has_continuation: true, getContinuation: async () => continuation };
    const last = LATEST_WINDOWS.length - 1;
    expect(nextWindow({ window: 0, start: 1 }, continuation)).toEqual({ window: 1, start: 1 });
    expect(nextWindow({ window: last, start: 1 }, continuation)).toEqual({ window: last, start: 1, search: continuation });
    expect(nextWindow({ window: last, start: 1 }, null)).toBeNull();
    expect(windowNewest({ window: 0, start: 0 })).toBe(Infinity);
    expect(windowNewest({ window: 1, start: 86_400_000 })).toBe(0); // "this week" starts where "today" ended
  });
});

describe("Hacker News date windows", () => {
  it("pages inside a window, then opens an older window past Algolia's 1,000-hit limit", async () => {
    const { nextHnCursor } = await import("../src/sources/hackernews.js");
    const hits = [{ objectID: "1", created_at_i: 500 }, { objectID: "2", created_at_i: 300 }];
    expect(nextHnCursor({ page: 0, before: null }, { hits, nbPages: 5 }, 50)).toEqual({ page: 1, before: null });
    expect(nextHnCursor({ page: 19, before: null }, { hits, nbPages: 20 }, 50)).toEqual({ page: 0, before: 300 });
    expect(nextHnCursor({ page: 0, before: 300 }, { hits: [], nbPages: 0 }, 50)).toBeNull();
  });
});

describe("4chan archive posts", () => {
  it("links to the archived thread, strips reply links, and keeps only https thumbnails", async () => {
    const { parseArchivePost } = await import("../src/sources/fourchan.js");
    const item = parseArchivePost(
      { num: "12", thread_num: "10", title: null, comment: ">>11 One Piece is peak", timestamp: 1795687486, board: { shortname: "a" }, media: { thumb_link: "http://x/t.jpg" } },
      "desuarchive.org",
    );
    expect(item).toMatchObject({ title: "One Piece is peak", url: "https://desuarchive.org/a/thread/10/#12", author: "/a/", thumbnail: null });
    expect(parseArchivePost({ num: "1", comment: "no thread" }, "desuarchive.org")).toBeNull();
  });

  it("plays clips the archive kept even after 4chan pruned the thread", async () => {
    const { parseArchivePost } = await import("../src/sources/fourchan.js");
    const item = parseArchivePost(
      { num: "10", thread_num: "10", title: "Clip", board: { shortname: "v" }, media: { thumb_link: "https://a.4cdn.org/x.jpg", media_link: "https://arch.b4k.dev/v/image/1.webm" } },
      "arch.b4k.dev",
    );
    expect(item).toMatchObject({ video: { kind: "file", url: "https://arch.b4k.dev/v/image/1.webm" }, thumbnail: "https://a.4cdn.org/x.jpg" });
  });
});

describe("4chan warosu search", () => {
  it("reads OP rows, keeps the subject and date, and turns webm attachments into video", async () => {
    const { parseWarosuSearch } = await import("../src/sources/fourchan.js");
    const html = `<div class="content"><table><tr><td class="doubledash">&gt;&gt;</td><td class=" comment reply">
      <label><span class="filetitle">One Piece | chapter 1201</span>
      <span class="postername">Anonymous</span><span class="posttime" title="1795766908000">date</span></label>
      <a href="/jp/thread/51427273">No.51427273</a><br>
      <span class="fileinfo">File: 444 KB, 960x540, clip.webm</span>
      <a href="https://i.warosu.org/data/jp/img/1/clip.webm"><img class="thumb" src="https://i.warosu.org/data/jp/thumb/1/clips.jpg"></a>
      <blockquote><p>new chapter</p></blockquote></td></tr></table></div>`;
    const [item] = parseWarosuSearch(html, "jp");
    expect(item).toMatchObject({
      title: "One Piece | chapter 1201",
      url: "https://warosu.org/jp/thread/51427273",
      author: "/jp/",
      publishedAt: "2026-11-27T08:08:28.000Z",
      video: { kind: "file", url: "https://i.warosu.org/data/jp/img/1/clip.webm" },
      thumbnail: "https://i.warosu.org/data/jp/thumb/1/clips.jpg",
      description: "new chapter",
    });
  });

  it("keeps a reply match pointing at that reply and falls back to its text for the title", async () => {
    const { parseWarosuSearch } = await import("../src/sources/fourchan.js");
    const html = `<div class="content"><table><tr><td class=" comment reply">
      <a href="/jp/thread/51#p52">No.52</a>
      <blockquote><p><a href="/jp/post/1">&gt;&gt;1</a><br>zoro is lost</p></blockquote></td></tr></table></div>`;
    expect(parseWarosuSearch(html, "jp")[0]).toMatchObject({ title: "zoro is lost", url: "https://warosu.org/jp/thread/51#p52" });
  });
});

