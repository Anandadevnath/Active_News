import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { X_LISTS, feedRequest, nextFeedCursor, parseFeedCursor, parseSearchCursor, parseTimeline, queryId, parseTweet, searchRequest, timelineItems, timelineOf, conversation, repliesRequest } from "./x.js";

const tweet = (id, text, legacy = {}, extra = {}) => ({
  __typename: "Tweet",
  rest_id: id,
  core: { user_results: { result: { core: { screen_name: "rockstar", name: "Rockstar Games" } } } },
  legacy: { full_text: text, created_at: "Tue Dec 08 10:00:00 +0000 2026", favorite_count: 90, retweet_count: 10, reply_count: 7, ...legacy },
  views: { count: "5000" },
  ...extra,
});
const entry = (id, result) => ({ entryId: `tweet-${id}`, content: { itemContent: { tweet_results: { result } } } });

test("turns a post into a story like the server's parseTweet", () => {
  const item = parseTweet(tweet("1", "GTA 6 trailer 3 is out &amp; it looks great"));
  assert.equal(item.title, "GTA 6 trailer 3 is out & it looks great");
  assert.equal(item.url, "https://x.com/rockstar/status/1");
  assert.equal(item.author, "@rockstar");
  assert.equal(item.publishedAt, "2026-12-08T10:00:00.000Z");
  assert.deepEqual(item.metrics, { score: 100, comments: 7, views: 5000 });
});

test("reposts become the original, sensitive posts and tombstones are dropped", () => {
  assert.equal(parseTweet(tweet("4", "RT", { retweeted_status_result: { result: tweet("3", "original post") } })).url, "https://x.com/rockstar/status/3");
  assert.equal(parseTweet({ __typename: "TweetWithVisibilityResults", tweet: tweet("5", "limited") }).title, "limited");
  assert.equal(parseTweet(tweet("6", "nsfw", { possibly_sensitive: true })), null);
  assert.equal(parseTweet({ __typename: "TweetTombstone" }), null);
});

test("a timeline page keeps posts in order, skips ads and keeps the bottom cursor", () => {
  const page = parseTimeline([{ entries: [entry("1", tweet("1", "first")), { entryId: "promoted-tweet-9", content: { itemContent: { tweet_results: { result: tweet("9", "ad") } } } }, { entryId: "cursor-bottom-1", content: { value: "NEXT" } }] }]);
  assert.deepEqual(page.items.map((i) => i.title), ["first"]);
  assert.equal(page.next, "NEXT");
  assert.equal(parseTimeline([{ entries: [{ entryId: "cursor-bottom-1", content: { value: "NEXT" } }] }]).next, null);
  assert.equal(timelineItems([{ entries: [entry("1", tweet("1", "first"))] }]).items[0].id, "x:https://x.com/rockstar/status/1");
});

test("feed cursors: For you pages, then each topic list once; anything else is refused", () => {
  const top = parseFeedCursor(null);
  assert.deepEqual(top, { kind: "home", page: 0, cursor: null });
  assert.equal(feedRequest(top).op, "HomeTimeline");
  assert.equal(nextFeedCursor(top, "DAAB-c_1="), "h:1:DAAB-c_1=");
  assert.equal(nextFeedCursor({ kind: "home", page: 2, cursor: "x" }, "more"), "l:0");
  assert.equal(nextFeedCursor(top, null), "l:0");
  const list = parseFeedCursor("l:3");
  assert.deepEqual(feedRequest(list).variables.listId, X_LISTS[3]);
  assert.equal(nextFeedCursor({ kind: "list", step: X_LISTS.length - 1 }, "x"), null);
  const following = parseFeedCursor(null, "latest"); // Latest: the reader's own newest-first timeline, then the lists
  assert.deepEqual([following.kind, feedRequest(following).op, feedRequest(following).variables.requestContext], ["following", "HomeLatestTimeline", "launch"]);
  assert.equal(nextFeedCursor(following, "DAAB-c_1="), "n:DAAB-c_1=");
  assert.equal(feedRequest(parseFeedCursor("n:DAAB-c_1=", "latest")).variables.cursor, "DAAB-c_1=");
  assert.equal(nextFeedCursor(following, null), "l:0");
  assert.equal(timelineOf("HomeLatestTimeline", { data: { home: { home_timeline_urt: { instructions: "i" } } } }), "i");
  for (const bad of ["n:", "n:a b", "h:9:abc", "h:1:a b", "l:999", "x", 5, "h:1:", `l:${X_LISTS.length}`]) assert.equal(parseFeedCursor(bad), null, String(bad));
});

test("X_LISTS matches the server's interests", () => {
  const src = readFileSync(new URL("../server/src/sources/interests.ts", import.meta.url), "utf8");
  assert.deepEqual(X_LISTS, [...src.matchAll(/xList: "(\d+)"/g)].map((m) => m[1]));
});

test("search: Top or Latest by sort, a cursor for the next page, and its own timeline path", () => {
  assert.deepEqual(parseSearchCursor(null), { cursor: null });
  assert.deepEqual(parseSearchCursor("c:DAAB-c_1="), { cursor: "DAAB-c_1=" });
  assert.equal(parseSearchCursor(`c:${"A".repeat(3000)}`).cursor.length, 3000); // cursors grow with every page
  for (const bad of ["c:", "c:a b", "h:1:x", "x", 4]) assert.equal(parseSearchCursor(bad), undefined, String(bad));
  const top = searchRequest("ai", null, "hot");
  assert.equal(top.op, "SearchTimeline");
  assert.deepEqual([top.variables.rawQuery, top.variables.product, "cursor" in top.variables], ["ai", "Top", false]);
  assert.deepEqual([searchRequest("ai", "CUR", "latest").variables.product, searchRequest("ai", "CUR", "latest").variables.cursor], ["Latest", "CUR"]);
  const now = Date.parse("2026-12-24T09:00:00Z");
  assert.deepEqual(["top", "rising"].map((sort) => [searchRequest("ai", null, sort, now).variables.rawQuery, searchRequest("ai", null, sort, now).variables.product]), [["ai since:2026-12-23", "Top"], ["ai", "Latest"]]);
  const instructions = [{ type: "TimelineAddEntries", entries: [] }];
  assert.equal(timelineOf("SearchTimeline", { data: { search_by_raw_query: { search_timeline: { timeline: { instructions } } } } }), instructions);
});

test("a query id from the API document is used only when it looks like one", () => {
  assert.equal(queryId("Ab-_9", "f"), "Ab-_9");
  for (const bad of ["../../logout?", "a/b", "", 4, undefined]) assert.equal(queryId(bad, "f"), "f");
});

test("a conversation nests replies under the post and keeps its photos", () => {
  const tweet = (id, up, text) => ({ item: { itemContent: { tweet_results: { result: { rest_id: id, core: { user_results: { result: { core: { screen_name: "u" + id } } } }, legacy: { full_text: text, in_reply_to_status_id_str: up, favorite_count: 2, ...(id === "1" ? { extended_entities: { media: [{ type: "photo", media_url_https: "https://pbs.twimg.com/a.jpg" }] } } : {}) } } } } } });
  const long = "first line " + "word ".repeat(200) + "\n\nlast   line";
  const items = [tweet("1", undefined, long), tweet("2", "1", "@u1 first"), tweet("3", "2", "@u2 @u1 nested"), tweet("4", "99", "elsewhere")];
  const body = { data: { threaded_conversation_with_injections_v2: { instructions: [{ entries: [{ content: { items } }] }] } } };
  const { text, comments, images } = conversation(body, "1");
  assert.ok(text.length > 900 && text.endsWith("word \n\nlast line"), text.slice(-20));
  assert.deepEqual(images, ["https://pbs.twimg.com/a.jpg"]);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].text, "first");
  assert.equal(comments[0].replies[0].text, "nested");
  assert.equal(repliesRequest("https://x.com.evil.test/a/status/1"), null);
  assert.equal(repliesRequest("https://x.com/a/status/12").id, "12");
});
