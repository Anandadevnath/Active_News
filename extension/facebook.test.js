import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { feedBody, feedItems, firstLine, parseCursor, parseStory, reelItems, reelsBody, searchBody, searchItems, webTokens } from "./facebook.js";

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

test("the reels row between the posts: its videos become posts, one without a link or a file is left out", () => {
  // the player's fields as Facebook's public reel page has them; what else the row says is not known
  const reel = (id, over = {}) => ({ attachment: { media: { id, permalink_url: `https://www.facebook.com/reel/${id}/`, videoDeliveryLegacyFields: { browser_native_sd_url: `https://video.fbcdn.net/${id}.mp4` }, preferred_thumbnail: { image: { uri: "https://scontent.fbcdn.net/r.jpg" } }, ...over } } });
  const told = { message: { text: "A goal" }, creation_time: 1_700_000_000, short_form_video_context: { video_owner: { name: "Page" } }, ...reel("6") };
  const row = { __typename: "ShowcaseFeedUnit", showcase_item: [reel("5"), told, reel("7", { videoDeliveryLegacyFields: null }), reel("8", { permalink_url: null })] };
  const { items } = feedItems({ data: { viewer: { news_feed: { edges: [{ node: story() }, { node: row }] } } } });
  assert.deepEqual(items.map((i) => [i.title, i.author, i.url]), [
    ["Hello AI world", "Page", "https://www.facebook.com/page/posts/pfbid1"],
    ["Facebook video", "", "https://www.facebook.com/reel/5/"],
    ["A goal", "Page", "https://www.facebook.com/reel/6/"],
  ]);
  assert.deepEqual([items[1].video, items[1].thumbnail], [{ kind: "file", url: "https://video.fbcdn.net/5.mp4" }, "https://scontent.fbcdn.net/r.jpg"]);
});

test("the Reels tab: the videos of the first line get their author, text, date and counts from the later ones", () => {
  const video = (id, url = `https://www.facebook.com/reel/${id}/`) => ({
    cursor: "x",
    node: { __typename: "Story", attachments: [{ media: { __typename: "Video", id, permalink_url: url, videoDeliveryLegacyFields: { browser_native_hd_url: `https://scontent.fbcdn.net/${id}.mp4` }, preferred_thumbnail: { image: { uri: "https://scontent.fbcdn.net/r.jpg" } } } }] },
  });
  const line = (n, data, ...rest) => ({ label: "later", path: ["viewer", "video_feed_unit_feed", "edges", n, "node", ...rest], data });
  const footer = (post, name, over = {}) => ({ post_id: post, sponsored_data: null, actors: [{ name }], message: { text: `Reel by ${name}` }, creation_time: 1_700_000_000, ...over });
  const text = [
    { data: { viewer: { video_feed_unit_feed: { edges: [video("11"), video("22"), video("33"), video("44", "https://www.facebook.com/page/videos/44/")], page_info: { has_next_page: true, end_cursor: "NEXT=" } } } } },
    line(1, footer("902", "B")),
    line(0, footer("901", "A")),
    line(0, { feedback: { total_comment_count: 52 }, fb_reel_react_button: { story: { feedback: { unified_reactors: { count: 2900 } } } } }),
    line(0, { message: { text: "an ad break" } }, "attachments", 0, "media"),
    line(2, footer("903", "Shop", { sponsored_data: { ad_id: "1" } })),
    line(9, footer("909", "nobody")),
  ].map((l) => JSON.stringify(l)).join("\r\n");
  const page = reelItems(`${text}\r\n`);
  // the ad is gone; the last one's later lines never came, and it is shown all the same
  assert.deepEqual(page.items.map((i) => [i.title, i.author, i.url]), [
    ["Reel by A", "A", "https://www.facebook.com/reel/11/"],
    ["Reel by B", "B", "https://www.facebook.com/reel/22/"],
    ["Facebook video", "", "https://www.facebook.com/page/videos/44/"],
  ]);
  assert.deepEqual(page.items[0].metrics, { score: 2900, comments: 52 });
  assert.deepEqual([page.items[0].video, page.items[0].thumbnail, page.items[0].publishedAt], [{ kind: "file", url: "https://scontent.fbcdn.net/11.mp4" }, "https://scontent.fbcdn.net/r.jpg", new Date(1_700_000_000_000).toISOString()]);
  assert.equal(page.next, "r:NEXT=");
  assert.throws(() => reelItems('{"errors":[{"message":"boom"}]}'), /Facebook: boom/);
});

test("videos play in the app: Facebook's referer goes on the files its pages load, and only on those", async (t) => {
  const manifest = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url), "utf8"));
  let rules;
  globalThis.chrome = { runtime: { id: "me", getManifest: () => manifest, onMessage: { addListener() {} } }, declarativeNetRequest: { updateSessionRules: (r) => (rules = r) } };
  t.after(() => delete globalThis.chrome);
  await import("./background.js");
  assert.deepEqual(rules.addRules.map((r) => r.id), rules.removeRuleIds); // a rule left over from the last version would refuse the update
  const media = rules.addRules.filter((r) => r.condition.resourceTypes.includes("media"));
  assert.equal(media.length, 1);
  assert.deepEqual(media[0].condition.initiatorDomains, ["localhost", "active-news.vercel.app"]);
  assert.deepEqual(media[0].action.requestHeaders, [{ header: "referer", operation: "set", value: "https://www.facebook.com/" }]);
  // Chrome applies the rule only with a permission for both ends
  for (const site of [...manifest.content_scripts[0].matches, ...media[0].condition.requestDomains.map((d) => `https://*.${d}/*`)]) assert.ok(manifest.host_permissions.includes(site), site);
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
  for (const bad of ["s:abc", "r:abc", "f:", "x", 4, "f:\u0001"]) assert.equal(parseCursor(bad, "f"), undefined, String(bad));
  assert.deepEqual(webTokens('["DTSGInitialData",[],{"token":"DT"}];["LSD",[],{"token":"LS"}]'), { fbDtsg: "DT", lsd: "LS" });
  assert.equal(webTokens("<html>logged out</html>"), null);
  const tokens = { fbDtsg: "ab", lsd: "l" };
  const feed = new URLSearchParams(feedBody(tokens, "9", null, "Q"));
  assert.equal(feed.get("doc_id"), "29125085703859895");
  assert.equal(JSON.parse(feed.get("variables")).cursor, null);
  const reels = new URLSearchParams(reelsBody(tokens, "9", "C", "S"));
  const asks = JSON.parse(reels.get("variables"));
  assert.deepEqual([reels.get("doc_id"), asks.cursor, asks.video_feed_context_data.surface_type, asks.video_feed_context_data.client_viewer_session_id], ["29461920476811591", "C", "TAB", "S"]);
  const search = JSON.parse(new URLSearchParams(searchBody(tokens, "9", "ai", "C", "S")).get("variables"));
  assert.deepEqual([search.args.text, search.cursor, search.args.context.bsid], ["ai", "C", "S"]);
  assert.deepEqual(firstLine('for (;;);{"data":{"a":1}}\n{"label":"x"}'), { data: { a: 1 } });
  assert.throws(() => firstLine('{"errors":[{"message":"boom"}]}'), /Facebook: boom/);
});

test("the author's picture comes from the header's copy of the same name, not anyone else's", () => {
  const pic = (name) => ({ name, profile_picture: { uri: `https://scontent.fbcdn.net/${name}.jpg` } });
  const post = (header) => parseStory({ post_id: "1", content: { actors: [{ name: "Page" }] }, header: { actors: [header] } });
  assert.equal(post(pic("Page")).avatar, "https://scontent.fbcdn.net/Page.jpg");
  assert.equal(post(pic("Sharer")).avatar, undefined);
});

test("a reel in the News Feed's row takes its owner's picture", () => {
  const uri = "https://scontent.fbcdn.net/o.jpg";
  const media = { id: "9", permalink_url: "https://www.facebook.com/reel/9/", videoDeliveryLegacyFields: { browser_native_sd_url: "https://video.fbcdn.net/9.mp4" } };
  const row = { __typename: "ShowcaseFeedUnit", showcase_item: [{ attachment: { media }, video_owner: { name: "Page", displayPicture: { uri } } }] };
  const { items } = feedItems({ data: { viewer: { news_feed: { edges: [{ node: row }] } } } });
  assert.equal(items[0].avatar, uri);
});

test("the whole post is kept, line breaks and all", () => {
  const text = `${"word ".repeat(100)}\n\nhttps://example.com #tag`;
  assert.equal(parseStory({ post_id: "1", message: { text } }).description, text);
});
