import assert from "node:assert/strict";
import { test } from "node:test";

import { redditBody, redditReplies, redditThread, threadsPost, threadsReplies } from "./replies.js";

const block = (data) => `<script type="application/json" data-sjs>${JSON.stringify(data)}</script>`;

test("only a platform's own post addresses are opened", () => {
  assert.equal(threadsPost("https://www.threads.com/@a.b/post/Dx_1"), "Dx_1");
  assert.equal(threadsPost("https://evil.test/@a/post/x"), null);
  assert.equal(redditThread("https://www.reddit.com/r/aww/comments/1abc/title/"), "https://www.reddit.com/svc/shreddit/comments/r/aww/t3_1abc?sort=confidence");
  assert.equal(redditThread("https://www.reddit.com/message/inbox"), null);
});

test("Threads replies come from the post's own list, never from related posts", () => {
  const post = (code, text) => ({ post: { code, user: { username: "u" }, caption: { text }, taken_at: 1700000000 } });
  const edges = (...threads) => ({ edges: threads.map((thread_items) => ({ node: { thread_items } })) });
  const html = block({ data: edges([post("me", "the post")], [post("r1", "reply"), post("r2", "again")]), relatedPosts: edges([post("zz", "unrelated")]) });
  const { text, comments } = threadsReplies(html, "me");
  assert.deepEqual([text, comments.length, comments[0].text, comments[0].replies[0].text], ["the post", 1, "reply", "again"]);
  assert.throws(() => threadsReplies(block({ relatedPosts: edges([post("me", "x")]) }), "me"));
});

test("Reddit comment elements become a tree", () => {
  const c = (id, parent, text, inner = "") => `<shreddit-comment author="ann" thingid="${id}" parentid="${parent}" score="4" created="2026-01-01T00:00:00.000000+0000"><div slot="comment"><p>${text}</p></div>${inner}</shreddit-comment>`;
  const got = redditReplies(c("t1_a", "", "top", c("t1_b", "t1_a", "under")));
  assert.deepEqual([got.length, got[0].text, got[0].score, got[0].replies[0].text], [1, "top", 4, "under"]);
  assert.throws(() => redditReplies("<p>nothing</p>"), /0 comment elements/);
  assert.equal(redditBody('<html><body><shreddit-post><div slot="text-body"><p>one</p><p>two</p></div></shreddit-post></body></html>'), "one\n\ntwo");
});
