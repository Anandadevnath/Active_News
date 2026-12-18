import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SUBREDDITS, feedUrl, parseListing, searchUrl, toNewsItems } from "./reddit.js";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const post = (over) => ({ title: "Hi", permalink: "/r/webdev/comments/abc/hi/", subreddit: "webdev", author: "kai", score: 10, num_comments: 2, created_utc: NOW / 1000 - 3600, ...over });
const listing = (...posts) => ({ data: { children: posts.map((data) => ({ data })), after: "t3_next" } });

test("maps a post like the server's parseListing", () => {
  const [item] = parseListing(listing(post({ title: "Tom &amp; Jerry", selftext: "a\n\n b", url: "https://example.com/x", preview: { images: [{ source: { url: "https://i.redd.it/p.jpg?a=1&amp;b=2" } }] } })));
  assert.deepEqual(item, {
    platform: "reddit",
    title: "Tom & Jerry",
    url: "https://example.com/x",
    author: "r/webdev · u/kai",
    description: "a b",
    publishedAt: "2026-12-10T11:00:00.000Z",
    discussionUrl: "https://www.reddit.com/r/webdev/comments/abc/hi/",
    video: null,
    thumbnail: "https://i.redd.it/p.jpg?a=1&b=2",
    metrics: { score: 10, comments: 2 },
  });
});

test("self posts link to the discussion; YouTube links get a video and thumbnail", () => {
  const [self, yt] = parseListing(listing(post({ url: "/r/webdev/comments/abc/hi/" }), post({ url: "https://youtu.be/dQw4w9WgXcQ" })));
  assert.equal(self.url, self.discussionUrl);
  assert.deepEqual(yt.video, { kind: "youtube", id: "dQw4w9WgXcQ" });
  assert.equal(yt.thumbnail, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
});

test("drops stickied, removed and malformed posts", () => {
  const items = parseListing(listing(post({ stickied: true }), post({ removed_by_category: "moderator" }), post({ title: "[deleted]" }), post({ selftext: "[removed]" }), { title: 1 }, post({})));
  assert.equal(items.length, 1);
  assert.deepEqual(parseListing(null), []);
});

test("toNewsItems adds id, rank and heat with the hottest at 100", () => {
  const items = toNewsItems(listing(post({ url: "https://a.com", score: 1 }), post({ url: "https://b.com", score: 500 })), NOW);
  assert.deepEqual(items.map((i) => [i.id, i.rank, i.rising]), [["reddit:https://a.com", 0, false], ["reddit:https://b.com", 1, false]]);
  assert.equal(items[1].heat, 100);
  assert.ok(items[0].heat < 5);
});

test("searchUrl builds only Reddit search URLs and ignores a bad after token", () => {
  const url = new URL(searchUrl("how to make anime website", "hot", "t3_abc123"));
  assert.equal(url.origin + url.pathname, "https://www.reddit.com/search.json");
  assert.equal(url.searchParams.get("q"), "how to make anime website");
  assert.equal(url.searchParams.get("sort"), "relevance");
  assert.equal(url.searchParams.get("after"), "t3_abc123");
  assert.equal(new URL(searchUrl("x", "latest", "&evil=1")).searchParams.get("after"), null);
  assert.equal(new URL(searchUrl("x", "latest", null)).searchParams.get("sort"), "new");
});

test("feedUrl reads every feed subreddit, hot or new, and ignores a bad after token", () => {
  const hot = new URL(feedUrl("hot", "t3_abc123"));
  assert.equal(hot.origin, "https://www.reddit.com");
  assert.equal(hot.pathname, `/r/${SUBREDDITS.join("+")}/hot.json`);
  assert.equal(hot.searchParams.get("after"), "t3_abc123");
  assert.equal(new URL(feedUrl("latest", null)).pathname.endsWith("/new.json"), true);
  assert.equal(new URL(feedUrl("rising", null)).pathname.endsWith("/rising.json"), true);
  const top = new URL(feedUrl("top", null));
  assert.equal(top.pathname.endsWith("/top.json"), true);
  assert.equal(top.searchParams.get("t"), "day");
  assert.equal(new URL(feedUrl("discussed", null)).pathname.endsWith("/hot.json"), true);
  assert.equal(new URL(feedUrl("constructor", null)).pathname.endsWith("/hot.json"), true);
  assert.equal(new URL(feedUrl("hot", "&evil=1")).searchParams.get("after"), null);
});

test("SUBREDDITS matches the server's interests", () => {
  const src = readFileSync(new URL("../server/src/sources/interests.ts", import.meta.url), "utf8");
  const server = [...src.matchAll(/subreddits: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
  assert.deepEqual(SUBREDDITS, server);
});
