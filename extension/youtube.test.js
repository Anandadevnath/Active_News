import assert from "node:assert/strict";
import { test } from "node:test";

import { youtubeFeed } from "./youtube-net.js";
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

test("a card tells the channel, its picture and tick, the length or that it is live, in every way YouTube lays it out", () => {
  const icon = { accessibilityLabel: "Verified" };
  const part = (content, accessibilityLabel, more) => ({ text: { content }, accessibilityLabel, ...more });
  const badge = (text, kind = "DEFAULT") => ({ thumbnailBadgeViewModel: { text, badgeStyle: `THUMBNAIL_OVERLAY_BADGE_STYLE_${kind}` } });
  const image = { decoratedAvatarViewModel: { avatar: { avatarViewModel: { image: { sources: [{ url: "https://yt3.ggpht.com/c" }] } } }, rendererContext: { commandContext: { onTap: { url: "/@c" } } } } };
  const home = (rows, ...badges) => ({
    lockupViewModel: {
      contentId: "eeeeeeeeeee",
      contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
      contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges } }] } },
      metadata: { lockupMetadataViewModel: { title: { content: "T" }, image, metadata: { contentMetadataViewModel: { metadataRows: rows.map((metadataParts) => ({ metadataParts })) } } } },
    },
  });
  const search = (more) => ({ videoRenderer: { ...video, channelThumbnailSupportedRenderers: { channelThumbnailWithLinkRenderer: { navigationEndpoint: { url: "/@c" }, thumbnail: { thumbnails: [{ url: "https://yt3.ggpht.com/c" }] } } }, ...more } });
  const read = (card) => {
    const { author, verified, duration, live, avatar, publishedAt, metrics } = videoItems([card], NOW).items[0];
    assert.equal(avatar, "https://yt3.ggpht.com/c");
    return [author, verified, duration, live, metrics.views, publishedAt?.slice(0, 13)];
  };
  // home: everything in one row; two channels: the first is the one hidden or shown as the author
  assert.deepEqual(read(home([[part("JavaScript Mastery", undefined, { icon }), part("214K", "214 thousand views"), part("1y ago", "1 year ago")]], badge("New", "SPECIAL"), badge("3:07:11"))), ["JavaScript Mastery", true, 11231, undefined, 214000, "2025-12-24T00"]);
  assert.deepEqual(read(home([[part("CINEMAWALA", undefined, { icon, hideDelimiter: true }), part("and CINEMAWALA natok", undefined, { icon }), part("3.1M", "3.1 million views"), part("7h ago", "7 hours ago")]], badge("31:44"))), ["CINEMAWALA", true, 1904, undefined, 3100000, "2026-12-23T17"]);
  // beside a video: the channel in a row of its own; its name is not its view count
  assert.deepEqual(read(home([[part("Window View Melody ")], [part("28", "28 views"), part("4h ago", "4 hours ago")]], badge("2:09:38"))), ["Window View Melody", undefined, 7778, undefined, 28, "2026-12-23T20"]);
  assert.deepEqual(read(home([[part("Jamuna TV", undefined, { icon }), part("2.2K watching", "2.2 thousand watching")]], badge("LIVE", "LIVE"))), ["Jamuna TV", true, undefined, true, 2200, undefined]);
  // search results
  assert.deepEqual(read(search({ lengthText: { simpleText: "26:44" }, ownerBadges: [{}] })), ["Chan", true, 1604, undefined, 167727, "2026-12-16T00"]);
  assert.equal(read(search({ publishedTimeText: { simpleText: "8mo ago" } })).at(-1), "2026-04-28T00");
  assert.equal(read(search({ publishedTimeText: { simpleText: "Streamed 57 min ago" } })).at(-1), "2026-12-23T23");
  assert.deepEqual(read(search({ badges: [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW" } }], viewCountText: { runs: [{ text: "8,107" }, { text: " watching" }] }, publishedTimeText: undefined })), ["Chan", undefined, undefined, true, 8107, undefined]);
});

test("a Short's channel, picture, age and length are asked for without the reader's login; one that fails stays as listed", async (t) => {
  const store = () => {
    const data = {};
    return { get: async (key) => (key in data ? { [key]: data[key] } : {}), set: async (o) => Object.assign(data, o), remove: async () => {} };
  };
  globalThis.chrome = { cookies: { get: async () => ({ value: "secret" }) }, storage: { session: store(), local: store() } };
  t.after(() => delete globalThis.chrome);
  const other = structuredClone(short);
  other.onTap.innertubeCommand.reelWatchEndpoint.videoId = "fffffffffff";
  const answer = {
    playerResponse: { videoDetails: { author: "Rankrushtier", lengthSeconds: "65" }, microformat: { playerMicroformatRenderer: { publishDate: "2026-09-19T06:00:19-07:00" } } },
    engagementPanels: [{}, { items: [{}, { videoDescriptionHeaderRenderer: { channel: { simpleText: "Rankrushtier " }, channelThumbnail: { thumbnails: [{ url: "https://yt3.ggpht.com/r" }] } } }] }],
  };
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const videoId = init.body && JSON.parse(init.body).playerRequest.videoId;
    asked.push([videoId, init.credentials, JSON.stringify(init).includes("secret")]);
    if (videoId === "fffffffffff") throw new TypeError("Failed to fetch");
    if (videoId) return { json: async () => answer };
    return { ok: true, status: 200, url, text: async () => `"LOGGED_IN":true,"INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"2.1","visitorData":"secret"}} var ytInitialData = ${JSON.stringify({ contents: [{ videoRenderer: video }, { shortsLockupViewModel: short }, { shortsLockupViewModel: other }] })};</script>` };
  });
  const { items } = await youtubeFeed({});
  assert.deepEqual(items.map((i) => [i.author, i.avatar, i.duration]), [["Chan", undefined, undefined], ["Rankrushtier", "https://yt3.ggpht.com/r", 65], ["", undefined, undefined]]);
  assert.equal(items[1].publishedAt, "2026-09-19T13:00:19.000Z");
  assert.deepEqual(asked, [[undefined, "include", false], ["ccccccccccc", "omit", false], ["fffffffffff", "omit", false]]);
});

test("the page's data and login state are read, braces inside strings included", () => {
  const html = `x "LOGGED_IN":true,"SESSION_INDEX":"1","INNERTUBE_CONTEXT":{"client":{"a":"}"}} var ytInitialData = {"t":"{\\"<"};</script>`;
  const page = readPageHtml(html);
  assert.deepEqual([page.loggedIn, page.data, page.config.authUser, page.config.context], [true, { t: '{"<' }, "1", { client: { a: "}" } }]);
  assert.equal(jsonAfter("nothing", "var ytInitialData = "), null);
  const answer = (value) => ({ responseContext: { serviceTrackingParams: [{ params: [{ key: "logged_in", value }] }] } });
  assert.deepEqual([answeredSignedOut(answer("0")), answeredSignedOut(answer("1")), answeredSignedOut({})], [true, false, false]);
});
