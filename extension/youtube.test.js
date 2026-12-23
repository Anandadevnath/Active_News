import assert from "node:assert/strict";
import { test } from "node:test";

import { answeredSignedOut, jsonAfter, parseCursor, readPageHtml, videoItems } from "./youtube.js";

const NOW = Date.parse("2026-12-24T00:00:00Z");
const video = { videoId: "aaaaaaaaaaa", title: { runs: [{ text: "A video" }] }, ownerText: { runs: [{ text: "Chan" }] }, publishedTimeText: { simpleText: "8d ago" }, viewCountText: { simpleText: "167,727 views" } };
const lockup = {
  contentId: "bbbbbbbbbbb",
  contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
  metadata: { lockupMetadataViewModel: { title: { content: "Home video" }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Ch" } }] }, { metadataParts: [{ text: { content: "396K" }, accessibilityLabel: "396 thousand views" }, { text: { content: "1d ago" }, accessibilityLabel: "1 day ago" }] }] } } } },
};
const short = { onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: "ccccccccccc" } } }, overlayMetadata: { primaryText: { content: "A short" } }, accessibilityText: "1 million views of space, 1.1 million views, 3 months ago - play Short" };
const data = {
  contents: [
    { videoRenderer: video },
    { richItemRenderer: { content: { lockupViewModel: lockup } } },
    { shortsLockupViewModel: short },
    { videoRenderer: video },
    { lockupViewModel: { ...lockup, contentId: "PLxxxxxxxxx", contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST" } },
    { adSlotRenderer: { videoRenderer: { ...video, videoId: "ddddddddddd" } } },
    { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: "Ev%3D-_abc", request: "CONTINUATION_REQUEST_TYPE_BROWSE" } } } },
    { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: "comments", request: "CONTINUATION_REQUEST_TYPE_WATCH_NEXT" } } } },
  ],
};

test("videos, home cards and Shorts become stories; repeats, playlists and ads are dropped", () => {
  const { items, next } = videoItems(data, NOW);
  assert.deepEqual(items.map((i) => [i.title, i.author, i.metrics.views]), [["A video", "Chan", 167727], ["Home video", "Ch", 396000], ["A short", "", 1100000]]);
  assert.equal(items[0].id, "youtube:https://www.youtube.com/watch?v=aaaaaaaaaaa");
  assert.equal(items[2].url, "https://www.youtube.com/shorts/ccccccccccc");
  assert.equal(items[0].publishedAt, "2026-12-16T00:00:00.000Z");
  assert.equal(next, "c:Ev%3D-_abc");
  assert.equal(parseCursor(next), "Ev%3D-_abc");
  assert.deepEqual([parseCursor(null), parseCursor("c:<x>"), parseCursor(3)], [null, undefined, undefined]);
});

test("the page's data and login state are read, braces inside strings included", () => {
  const html = `x "LOGGED_IN":true,"SESSION_INDEX":"1","INNERTUBE_CONTEXT":{"client":{"a":"}"}} var ytInitialData = {"t":"{\\"<"};</script>`;
  const page = readPageHtml(html);
  assert.deepEqual([page.loggedIn, page.data, page.config.authUser, page.config.context], [true, { t: '{"<' }, "1", { client: { a: "}" } }]);
  assert.equal(jsonAfter("nothing", "var ytInitialData = "), null);
  const answer = (value) => ({ responseContext: { serviceTrackingParams: [{ params: [{ key: "logged_in", value }] }] } });
  assert.deepEqual([answeredSignedOut(answer("0")), answeredSignedOut(answer("1")), answeredSignedOut({})], [true, false, false]);
});
