import assert from "node:assert/strict";
import { test } from "node:test";

import { INSTAGRAM_ACCOUNTS, feedItems, firstScreen, homeBody, homeItems, onTopic, parseHomeCursor, keywordItems, keywordRequest, parseKeywordCursor, parseSearchCursor, searchAccounts, searchBody, nextFeedCursor, parseFeedCursor, parseIgMedia, profileBody, webTokens } from "./instagram.js";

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

test("home feed: posts and those Instagram suggests, no ads or account cards, and a cursor for the next page", () => {
  const post = { code: "a", user: { username: "nasa" }, caption: { text: "Mars" } };
  const data = { data: { xdt_api__v1__feed__timeline__connection: { edges: [{ node: { media: post } }, { node: { media: { ...post, code: "ad" }, ad: {} } }, { node: { suggested_users: {} } }, { node: { media: null, explore_story: { media: { ...post, code: "b" } } } }], page_info: { has_next_page: true, end_cursor: "QVF_x-1=" } } } };
  const page = homeItems(data);
  assert.deepEqual(page.items.map((i) => i.url), ["https://www.instagram.com/p/a/", "https://www.instagram.com/p/b/"]);
  assert.equal(page.next, "h:QVF_x-1=");
  assert.equal(homeItems({ data: { xdt_api__v1__feed__timeline__connection: { edges: [], page_info: { has_next_page: false } } } }).next, null);
  assert.deepEqual(parseHomeCursor(null), { after: null, variant: "home" });
  assert.deepEqual(parseHomeCursor("h:QVF_x-1="), { after: "QVF_x-1=", variant: "home" });
  assert.deepEqual(parseHomeCursor(null, "latest"), { after: null, variant: "following" }); // Latest: Instagram's own newest-first view
  assert.equal(homeItems(data, "following").next, "n:QVF_x-1=");
  assert.deepEqual(parseHomeCursor("n:QVF_x-1=", "hot"), { after: "QVF_x-1=", variant: "following" });
  const long = "A".repeat(4000); // cursors grow with every page: well past 1500 characters by page 3
  assert.deepEqual(parseHomeCursor(`h:${long}`), { after: long, variant: "home" });
  assert.equal(homeItems({ data: { xdt_api__v1__feed__timeline__connection: { edges: [], page_info: { has_next_page: true, end_cursor: long } } } }).next, `h:${long}`);
  for (const bad of ["h:a b", "i:0:0:", "x", 3]) assert.equal(parseHomeCursor(bad), undefined, String(bad));
  const body = new URLSearchParams(homeBody({ fbDtsg: "ab", lsd: "l", av: "1" }, parseHomeCursor(null), "ID"));
  assert.equal(body.get("doc_id"), "41037008622611514");
  assert.equal(JSON.parse(body.get("variables")).variant, "home");
});

test("the first posts come out of the start page, when it holds them", () => {
  const start = (conn) => `<script type="application/json">{"other":1}</script><script type="application/json" data-sjs>${JSON.stringify({ require: [["ScheduledServerJS", "handle", null, [{ __bbox: { require: [["RelayPrefetchedStreamCache", "next", [], ["adp", { __bbox: { result: { data: { xdt_api__v1__feed__timeline__connection: conn } } } }]]] } }]]] })}</script>`;
  const edges = [{ node: { media: { code: "a", user: { username: "nasa" } } } }];
  assert.deepEqual(firstScreen(start({ edges })).map((i) => i.url), ["https://www.instagram.com/p/a/"]);
  for (const html of [start({ edges: [] }), start(null), '<script type="application/json">{"xdt_api__v1__feed__timeline__connection": broken}</script>', "<html></html>"]) assert.deepEqual(firstScreen(html), []);
});

test("views count toward heat, as on the server: a reel with hidden likes is not last", () => {
  const reel = { node: { media: { code: "reel", play_count: 2_000_000, taken_at: 1 } } };
  const photo = { node: { media: { code: "photo", like_count: 50, taken_at: 1 } } };
  const { items } = homeItems({ data: { xdt_api__v1__feed__timeline__connection: { edges: [photo, reel] } } });
  assert.deepEqual(items.map((i) => i.heat), [0, 100]);
});

test("topic search: top accounts, and only on-topic posts from unofficial ones", () => {
  const user = (username, is_verified) => ({ user: { username, is_verified } });
  const accounts = searchAccounts({ data: { xdt_api__v1__fbsearch__topsearch_connection: { users: [user("spacex", true), user("fan.page", false), user("bad name", false), user("a", false), user("b", false)] } } });
  assert.deepEqual(accounts, [{ username: "spacex", verified: true }, { username: "fan.page", verified: false }, { username: "a", verified: false }, { username: "b", verified: false }]);
  assert.deepEqual([null, "s:2", "s:10"].map(parseSearchCursor), [0, 2, 10]);
  for (const bad of ["s:", "s:x", "h:1", 4]) assert.equal(parseSearchCursor(bad), undefined, String(bad));
  assert.deepEqual(searchAccounts({}), []);
  assert.equal(onTopic({ title: "Launch day", description: "" }, "space", true), true);
  assert.equal(onTopic({ title: "Space walk", description: "" }, "space", false), true);
  assert.equal(onTopic({ title: "My lunch", description: "" }, "space", false), false);
  const body = new URLSearchParams(searchBody({ fbDtsg: "ab", lsd: "l", av: "1" }, "space", "S"));
  assert.equal(body.get("doc_id"), "27706427925724183");
  assert.equal(JSON.parse(body.get("variables")).data.query, "space");
});

test("post search: media grids only, a cursor for the next page, and a request per page kind", () => {
  const post = (code) => ({ code, user: { username: "u" }, caption: { text: "AI news" } });
  const data = { data: { xdt_fbsearch__top_serp_graphql: { edges: [{ node: { __typename: "XDTTopSerpHeaderUnit" } }, { node: { items: [post("a"), post("b")] } }, { node: { items: [post("c")] } }], page_info: { has_next_page: true, end_cursor: "eJw+/=" } } } };
  const page = keywordItems(data);
  assert.deepEqual(page.items.map((i) => i.url), ["a", "b", "c"].map((c) => `https://www.instagram.com/p/${c}/`));
  assert.equal(page.next, "k:eJw+/=");
  assert.equal(keywordItems({ data: { xdt_fbsearch__top_serp_graphql: { edges: [], page_info: { has_next_page: false } } } }).next, null);
  assert.deepEqual(parseKeywordCursor(null), { after: null });
  assert.deepEqual(parseKeywordCursor("k:eJw+/="), { after: "eJw+/=" });
  for (const bad of ["k:", "k:a b", "s:2", "x", 3]) assert.equal(parseKeywordCursor(bad), undefined, String(bad));
  const tokens = { fbDtsg: "ab", lsd: "l", av: "1" };
  const first = keywordRequest(tokens, "ai", null, "S");
  assert.equal(new URLSearchParams(first.body).get("doc_id"), "29404914069173580");
  assert.equal(JSON.parse(new URLSearchParams(first.body).get("variables")).query, "ai");
  const next = keywordRequest(tokens, "ai", "CUR", "S");
  assert.equal(next.friendly, "PolarisKeywordSearchExplorePageRelayPaginationQuery");
  assert.deepEqual(JSON.parse(new URLSearchParams(next.body).get("variables")), { after: "CUR", first: 24, query: "ai", search_session_id: "S", serp_session_id: "S" });
});
