import assert from "node:assert/strict";
import { test } from "node:test";

import { facebookPage, facebookTimeline, facebookTimelinePage, handleOf, quoraPage, quoraPageItems, redditMore, redditPage, redditUser } from "./profile.js";

test("a profile address is built only from checked parts", () => {
  assert.equal(handleOf("@nasa.gov"), "nasa.gov");
  assert.equal(handleOf("@a/b"), null);
  assert.equal(redditPage("r/news · u/jo-doe"), "https://www.reddit.com/user/jo-doe/submitted/");
  assert.equal(redditPage("r/news"), "https://www.reddit.com/r/news/new/");
  assert.equal(redditPage("../x"), null);
  assert.equal(redditMore("//evil.test/svc"), false);
  assert.equal(redditUser("r/news · u/jo-doe"), "jo-doe");
  assert.equal(redditUser("r/news"), null);
  assert.equal(facebookPage("https://www.facebook.com/nasa/posts/123"), "https://www.facebook.com/nasa");
  assert.equal(facebookPage("https://www.facebook.com/permalink.php?story_fbid=1&id=42"), "https://www.facebook.com/profile.php?id=42");
  assert.equal(facebookPage("https://www.facebook.com/reel/123"), null);
  assert.equal(facebookPage("https://evil.test/nasa/posts/1"), null);
  assert.equal(quoraPage("https://www.quora.com/Why/answer/Jo-Doe-2"), "https://www.quora.com/profile/Jo-Doe-2");
  assert.equal(quoraPage("https://space.quora.com/x"), null);
});

test("a Quora profile page gives the answers its scripts push", () => {
  const data = JSON.stringify({ data: { user: { feed: [{ url: "/Why/answer/Jo", content: JSON.stringify({ sections: [{ spans: [{ text: "Because." }] }] }) }] } } });
  const items = quoraPageItems(`<script>q.push(${JSON.stringify(data)});</script>`);
  assert.deepEqual(items.map((i) => [i.url, i.platform]), [["https://www.quora.com/Why/answer/Jo", "quora"]]);
});

test("a Facebook timeline answer gives its next cursor, and an error says why", () => {
  const lines = [{ data: { node: {} } }, { label: "x$page_info", data: { page_info: { has_next_page: true, end_cursor: "abc" } } }];
  assert.deepEqual(facebookTimelinePage(lines.map((l) => JSON.stringify(l)).join("\n")), { items: [], after: "abc" });
  assert.throws(() => facebookTimelinePage(JSON.stringify({ errors: [{ message: "nope" }] })), /nope/);
  assert.deepEqual(facebookTimeline('{"variables":{"userID":"42","a":"}"},"queryName":"ProfileCometTimelineFeedQuery"}'), { userID: "42", a: "}" });
});
