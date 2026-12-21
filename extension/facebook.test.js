import assert from "node:assert/strict";
import { test } from "node:test";

import { feedBody, feedItems, firstLine, parseCursor, parseStory, searchBody, searchItems, webTokens } from "./facebook.js";

const story = (over = {}) => ({
  __typename: "Story",
  post_id: "123",
  creation_time: 1_700_000_000,
  attachments: [{ styles: { attachment: { media: { image: { uri: "https://scontent.fbcdn.net/a.jpg" } } } } }],
  comet_sections: { content: { story: { wwwURL: "https://www.facebook.com/page/posts/pfbid1", actors: [{ name: "Page", url: "https://www.facebook.com/page" }], message: { text: "Hello AI world" } } } },
  feedback: { reaction_count: { count: 12 }, comment_rendering_instance: { comments: { total_count: 3 } } },
  ...over,
});

test("a story: author, text, link, picture, time and counts", () => {
  const item = parseStory(story());
  assert.equal(item.platform, "facebook");
  assert.deepEqual([item.title, item.author, item.url, item.thumbnail], ["Hello AI world", "Page", "https://www.facebook.com/page/posts/pfbid1", "https://scontent.fbcdn.net/a.jpg"]);
  assert.deepEqual(item.metrics, { score: 12, comments: 3 });
  assert.equal(item.publishedAt, new Date(1_700_000_000_000).toISOString());
});

test("ads, suggestions and posts with no id are dropped; a post with no link gets its id link", () => {
  const ad = story({ attachments: [{ styles: { __typename: "StoryAttachmentShareAdStyleRenderer" } }] });
  const page = feedItems({ data: { viewer: { news_feed: { edges: [{ node: story() }, { node: ad }, { node: { __typename: "PeopleYouMayKnowFeedUnit" } }, { node: story({ post_id: "123" }) }], page_info: { has_next_page: true, end_cursor: "CUR/1=" } } } } });
  assert.equal(page.items.length, 1); // the ad, the suggestion and the repeat are gone
  assert.equal(page.next, "f:CUR/1=");
  assert.equal(parseStory({ post_id: "77", message: { text: "x" } }).url, "https://www.facebook.com/77");
  assert.equal(parseStory({ nothing: true }), null);
});

test("search results: every result is a post, and the cursor is Facebook's own text", () => {
  const cursor = '{"page_number":0,"x":"y"}';
  const page = searchItems({ data: { serpResponse: { results: { edges: [{ rendering_strategy: { view_model: { click_model: { story: story() } } } }], page_info: { has_next_page: true, end_cursor: cursor } } } } });
  assert.equal(page.items.length, 1);
  assert.equal(page.next, `s:${cursor}`);
  assert.equal(searchItems({ data: { serpResponse: { results: { edges: [], page_info: { has_next_page: false } } } } }).next, null);
});

test("cursors, tokens, request bodies and the first answer line", () => {
  assert.equal(parseCursor(null, "f"), null);
  assert.equal(parseCursor("f:abc", "f"), "abc");
  for (const bad of ["s:abc", "f:", "x", 4, "f:\u0001"]) assert.equal(parseCursor(bad, "f"), undefined, String(bad));
  assert.deepEqual(webTokens('["DTSGInitialData",[],{"token":"DT"}];["LSD",[],{"token":"LS"}]'), { fbDtsg: "DT", lsd: "LS" });
  assert.equal(webTokens("<html>logged out</html>"), null);
  const tokens = { fbDtsg: "ab", lsd: "l" };
  const feed = new URLSearchParams(feedBody(tokens, "9", null, "Q"));
  assert.equal(feed.get("doc_id"), "29125085703859895");
  assert.equal(JSON.parse(feed.get("variables")).cursor, null);
  const search = JSON.parse(new URLSearchParams(searchBody(tokens, "9", "ai", "C", "S")).get("variables"));
  assert.deepEqual([search.args.text, search.cursor, search.args.context.bsid], ["ai", "C", "S"]);
  assert.deepEqual(firstLine('for (;;);{"data":{"a":1}}\n{"label":"x"}'), { data: { a: 1 } });
  assert.throws(() => firstLine('{"errors":[{"message":"boom"}]}'), /Facebook: boom/);
});
