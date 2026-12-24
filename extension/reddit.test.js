import assert from "node:assert/strict";
import { test } from "node:test";

import { feedItems, feedUrl, isLoggedIn, isSecurityCheck, searchItems, searchUrl } from "./reddit.js";

const esc = (v) => String(v).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const post = (over = {}, inner = "") => {
  const attrs = { permalink: "/r/news/comments/1abc/a_post/", "content-href": "https://i.redd.it/a.png", "post-type": "image", "post-title": 'A "post" & more', score: 12, "comment-count": 3, "created-timestamp": "2026-12-20T04:01:40.862000+0000", "subreddit-prefixed-name": "r/news", author: "jo", ...over };
  return `<shreddit-post ${Object.entries(attrs).filter(([, v]) => v !== null).map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}>${inner}</shreddit-post>`;
};
const page = (body) => `<html><body><shreddit-app user-logged-in="true">${body}</shreddit-app></body></html>`;
const more = (src) => `<faceplate-partial src="${esc(src)}"></faceplate-partial>`;

test("a feed card: title, community, link, picture, time and counts", () => {
  const [item] = feedItems(page(post({}, '<img src="https://preview.redd.it/snoovatar/x.png"><img src="https://preview.redd.it/a.png?width=640&amp;s=1"><div slot="text-body"> Some\n text </div>'))).items;
  assert.deepEqual([item.platform, item.title, item.author, item.description], ["reddit", 'A "post" & more', "r/news · u/jo", "Some text"]);
  assert.deepEqual([item.url, item.discussionUrl, item.thumbnail], ["https://www.reddit.com/r/news/comments/1abc/a_post/", "https://www.reddit.com/r/news/comments/1abc/a_post/", "https://preview.redd.it/a.png?width=640&s=1"]);
  assert.equal(item.publishedAt, "2026-12-20T04:01:40.862Z");
  assert.deepEqual(item.metrics, { score: 12, comments: 3 });
});

test("link posts open the article, and YouTube and Reddit videos play", () => {
  const media = { playbackMp4s: { permutations: [{ source: { url: "https://packaged-media.redd.it/v/small.mp4" } }, { source: { url: "https://packaged-media.redd.it/v/big.mp4?s=1" } }] } };
  const { items } = feedItems(page([
    post({ "post-type": "link", "content-href": "https://example.com/story" }),
    post({ permalink: "/r/a/comments/2/x/", "post-type": "link", "content-href": "https://www.youtube.com/watch?v=abcdefghijk" }),
    post({ permalink: "/r/a/comments/3/x/", "post-type": "video" }, `<shreddit-player packaged-media-json="${esc(JSON.stringify(media))}"></shreddit-player>`),
    post({ permalink: "/r/a/comments/4/x/", "post-type": "link", "content-href": "javascript:alert(1)" }),
  ].join("")));
  assert.equal(items[0].url, "https://example.com/story");
  assert.deepEqual([items[1].video, items[1].thumbnail], [{ kind: "youtube", id: "abcdefghijk" }, "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"]);
  assert.deepEqual(items[2].video, { kind: "file", url: "https://packaged-media.redd.it/v/big.mp4?s=1" });
  assert.equal(items[3].url, "https://www.reddit.com/r/a/comments/4/x/");
});

test("ads, adult, removed, foreign and repeated posts are dropped, and the cursor makes the next address", () => {
  const body = [post(), post(), post({ permalink: "/r/a/comments/2/x/", nsfw: "" }), post({ permalink: "/r/a/comments/3/x/", "post-title": "[removed]" }), post({ permalink: "https://evil.example/" }), "<shreddit-ad-post></shreddit-ad-post>"].join("");
  const got = feedItems(page(body + more(`/svc/shreddit/feeds/interest-home-feed?after=${encodeURIComponent(btoa("t3_1xyz"))}&distance=4&feed=for-you`)));
  assert.equal(got.items.length, 1);
  assert.equal(got.next, "f:4:t3_1xyz");
  assert.equal(new URL(feedUrl(got.next)).searchParams.get("after"), btoa("t3_1xyz"));
  assert.equal(feedItems(page(post())).next, null);
});

test("search results in both card layouts, with the next cursor", () => {
  const unit = (kind, id, about = {}) => `<div data-testid="${kind}"><search-telemetry-tracker data-faceplate-tracking-context="${esc(JSON.stringify({ post: { title: `Post ${id}`, nsfw: false }, subreddit: { name: "Cricket", nsfw: false }, search: { snippet: "A snippet" }, ...about }))}"><a data-testid="post-title" href="/r/Cricket/comments/${id}/x/"></a></search-telemetry-tracker><faceplate-timeago ts="2026-05-16T17:42:04.027000+0000"></faceplate-timeago><faceplate-img data-testid="search_post_thumbnail" src="https://preview.redd.it/t.jpg?width=140&amp;s=1"></faceplate-img><div data-testid="search-counter-row"><faceplate-number number="377"></faceplate-number><faceplate-number number="22"></faceplate-number></div></div>`;
  const got = searchItems(page(unit("search-post-with-content-preview", "1") + unit("search-post-unit", "2") + unit("search-post-unit", "3", { post: { title: "x", nsfw: true } }) + more("/svc/shreddit/search/?q=a&type=posts&cursor=eyJh%3D")));
  assert.deepEqual(got.items.map((i) => i.title), ["Post 1", "Post 2"]);
  assert.deepEqual([got.items[0].author, got.items[0].description, got.items[0].publishedAt], ["r/Cricket", "A snippet", "2026-05-16T17:42:04.027Z"]);
  assert.deepEqual(got.items[0].metrics, { score: 377, comments: 22 });
  assert.equal(got.items[0].thumbnail, "https://preview.redd.it/t.jpg?width=140&s=1");
  assert.equal(got.next, "s:eyJh=");
});

test("addresses, refused cursors, login and security check", () => {
  assert.equal(feedUrl(null), "https://www.reddit.com/svc/shreddit/feeds/interest-home-feed?feed=for-you");
  assert.equal(searchUrl("a b", "hot", null), "https://www.reddit.com/search/?q=a+b&type=posts");
  assert.equal(searchUrl("a", "latest", "s:Zz="), "https://www.reddit.com/svc/shreddit/search/?q=a&type=posts&sort=new&cursor=Zz%3D");
  assert.deepEqual(["rising", "top", "discussed"].map((sort) => new URL(searchUrl("a", sort, null)).search), ["?q=a&type=posts&sort=hot", "?q=a&type=posts&sort=top&t=day", "?q=a&type=posts&sort=comments"]);
  assert.equal(feedUrl(null, "latest"), "https://www.reddit.com/new/?feed=home");
  assert.equal(feedItems(page(post() + more("/svc/shreddit/feeds/x?after=1"))).items.length, 1); // a cursor it cannot read costs no post
  const newer = "/svc/shreddit/feeds/home-feed?after=dDNfMQ%3D%3D&sort=NEW";
  assert.equal(feedItems(page(post() + more(newer)), "latest").next, `n:${newer}`);
  assert.equal(feedUrl(`n:${newer}`), `https://www.reddit.com${newer}`);
  for (const bad of ["n:", "n:/api/vote?id=1", "n:/svc/shreddit/feeds/../../api/vote?id=1", "n://evil.example/svc/shreddit/feeds/a?b=1", "f:4", "f:x:t3_a", "f:4:t5_a", "s:a", 4]) assert.equal(feedUrl(bad), undefined, String(bad));
  for (const bad of ["f:4:t3_a", "s:", "s:a&b", 4]) assert.equal(searchUrl("a", "hot", bad), undefined, String(bad));
  assert.equal(isLoggedIn(page("")), true);
  assert.equal(isLoggedIn('<shreddit-app></shreddit-app><shreddit-post user-logged-in=""></shreddit-post>'), false);
  assert.equal(isSecurityCheck("<title>Reddit - Prove your humanity</title>"), true);
});
