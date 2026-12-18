import assert from "node:assert/strict";
import { test } from "node:test";

import { INSTAGRAM_ACCOUNTS, feedItems, nextFeedCursor, parseFeedCursor, parseIgMedia, profileBody, webTokens } from "./instagram.js";

test("builds a post like the server's parseIgMedia", () => {
  const item = parseIgMedia({
    code: "C8fHk5OOBd6",
    media_type: 1,
    user: { username: "nasa" },
    caption: { text: "A new view of Mars &amp; its moons" },
    taken_at: 1796000000,
    like_count: 1200,
    comment_count: 34,
    image_versions2: { candidates: [{ url: "https://scontent.cdninstagram.com/small.jpg", width: 320, height: 320 }, { url: "https://scontent.cdninstagram.com/big.jpg", width: 1080, height: 1080 }] },
  });
  assert.equal(item.title, "A new view of Mars & its moons");
  assert.equal(item.url, "https://www.instagram.com/p/C8fHk5OOBd6/");
  assert.equal(item.author, "@nasa");
  assert.equal(item.publishedAt, "2026-11-30T00:53:20.000Z");
  assert.equal(item.thumbnail, "https://scontent.cdninstagram.com/big.jpg");
  assert.deepEqual(item.metrics, { score: 1200, comments: 34 });
  const reel = parseIgMedia({ code: "R1", product_type: "clips", user: { username: "natgeo" }, video_versions: [{ url: "https://scontent.cdninstagram.com/v.mp4" }] });
  assert.equal(reel.url, "https://www.instagram.com/reel/R1/");
  assert.deepEqual(reel.video, { kind: "file", url: "https://scontent.cdninstagram.com/v.mp4" });
  assert.equal(parseIgMedia({}), null);
});

test("reads the posts tab answer with its next cursor", () => {
  const page = feedItems({ data: { xdt_api__v1__feed__user_timeline_graphql_connection: { edges: [{ node: { code: "a", user: { username: "nasa" } } }], page_info: { has_next_page: true, end_cursor: "QVFE_x-1=" } } } });
  assert.equal(page.items[0].id, "instagram:https://www.instagram.com/p/a/");
  assert.equal(page.next, "QVFE_x-1=");
});

test("reads the web tokens only from a logged-in start page", () => {
  const html = '"DTSGInitialData",[],{"token":"dt:1"} "LSD",[],{"token":"lsd1"} "IG_USER_EIMU":"123"';
  assert.deepEqual(webTokens(html), { fbDtsg: "dt:1", lsd: "lsd1", av: "123" });
  assert.equal(webTokens("<html>login</html>"), null);
  const body = new URLSearchParams(profileBody({ fbDtsg: "ab", lsd: "l", av: "1" }, "nasa", null));
  assert.equal(JSON.parse(body.get("variables")).username, "nasa");
  assert.equal(body.get("jazoest"), `2${97 + 98}`);
});

test("feed cursors take turns over the accounts, page back, then stop after every account once", () => {
  const first = parseFeedCursor(null, 7);
  const start = 7 % INSTAGRAM_ACCOUNTS.length;
  assert.deepEqual(first, { start, index: start, after: null });
  assert.equal(nextFeedCursor(first, "QVF"), `i:${start}:${start}:QVF`);
  assert.deepEqual(parseFeedCursor(`i:${start}:${start}:QVF`, 0), { start, index: start, after: "QVF" });
  const last = (start + INSTAGRAM_ACCOUNTS.length - 1) % INSTAGRAM_ACCOUNTS.length;
  assert.equal(nextFeedCursor({ start, index: last, after: null }, null), null);
  assert.equal(nextFeedCursor({ start, index: start, after: null }, null), `i:${start}:${(start + 1) % INSTAGRAM_ACCOUNTS.length}:`);
  for (const bad of ["i:0:99:", "i:0:0:a b", "x", 3, "i:0:"]) assert.equal(parseFeedCursor(bad, 0), null, String(bad));
});
