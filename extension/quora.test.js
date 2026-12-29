import assert from "node:assert/strict";
import { test } from "node:test";

import { feedBody, feedItems, firstLine, formKey, isSignInPage, parseEntry, parseFeedCursor, parseSearchCursor, searchBody, searchItems } from "./quora.js";

const rich = (...spans) => JSON.stringify({ sections: [{ type: "plain", spans: spans.map((s) => (typeof s === "string" ? { text: s, modifiers: {} } : s)) }] });
const answer = (over = {}) => ({
  __typename: "Answer",
  url: "/Why-is-the-sky-blue/answer/Jo-Doe",
  question: { title: rich("Why is the sky blue?"), url: "/Why-is-the-sky-blue" },
  content: rich("Light \ufffcscatters.", { text: "", modifiers: { image: "https://qph.cf2.quoracdn.net/main-qimg-1", is_deleted: false } }),
  author: { isAnon: false, names: [{ givenName: "Jo", familyName: "Doe", reverseOrder: false }] },
  creationTime: 1_700_000_000_123_456,
  numUpvotes: 12,
  numDisplayComments: 3,
  numViews: 900,
  viewer: { user: { names: [{ givenName: "The", familyName: "Reader" }] } },
  ...over,
});
const post = (over = {}) => answer({ __typename: "Post", question: null, title: null, url: "https://space.quora.com/A-post", ...over });

test("an answer: question as title, text, link, picture, microsecond time and counts", () => {
  const item = parseEntry(answer());
  assert.deepEqual([item.platform, item.title, item.description, item.author], ["quora", "Why is the sky blue?", "Light scatters.", "Jo Doe"]);
  assert.deepEqual([item.url, item.thumbnail], ["https://www.quora.com/Why-is-the-sky-blue/answer/Jo-Doe", "https://qph.cf2.quoracdn.net/main-qimg-1"]);
  assert.equal(item.publishedAt, new Date(1_700_000_000_123).toISOString());
  assert.deepEqual(item.metrics, { score: 12, comments: 3, views: 900 });
});

test("a post with no title uses its text, then its link preview; anonymous, deleted and foreign links", () => {
  assert.equal(parseEntry(post()).title, "Light scatters.");
  assert.equal(parseEntry(post()).description, "");
  const shared = parseEntry(post({ content: rich({ text: "", modifiers: { embed: { title: "https://a.quora.com/x", snippet: "The shared story." } } }) }));
  assert.deepEqual([shared.title, shared.url], ["The shared story.", "https://space.quora.com/A-post"]);
  assert.equal(parseEntry(post({ author: { isAnon: true, names: [{ givenName: "Hidden" }] } })).author, "");
  assert.equal(parseEntry(post({ content: "not json", author: null })).title, "Quora post");
  for (const over of [{ isDeleted: true }, { url: "https://evil-quora.com/x" }, { url: "javascript:alert(1)" }, { url: null }]) assert.equal(parseEntry(post(over)), null, JSON.stringify(over));
});

test("a feed page keeps answers and posts, drops ads and prompts, and counts every story in its cursor", () => {
  const edges = [
    { node: { __typename: "AskQuestionPromptBundle" } },
    { node: { __typename: "PostBundle", stories: [{ post: post() }] } },
    { node: { __typename: "BrandSafetyAdBundle", stories: [] } },
    { node: { __typename: "AnswersBundle", stories: [{ id: "stub" }], bundleConnection: { edges: [{ node: { answer: answer() } }] } } },
    { node: { __typename: "PostBundle", stories: [{ post: post() }] } }, // a repeat
  ];
  const page = feedItems({ data: { multifeedObject: { multifeedConnection: { edges, pageInfo: { hasNextPage: true, endCursor: "7136091644203790689" } } } } }, 10);
  assert.equal(page.items.length, 2);
  assert.equal(page.next, "f:15:7136091644203790689");
  assert.deepEqual(parseFeedCursor(page.next), { shown: 15, cursor: "7136091644203790689" }); // kept as text: too big for a number
  assert.throws(() => feedItems({ data: {} }), /unexpected answer/);
});

test("search results: a question's preview answer, questions without one dropped", () => {
  const edges = [{ node: { __typename: "QuestionSearchPageResult", previewAnswer: answer() } }, { node: { __typename: "QuestionSearchPageResult", previewAnswer: null } }];
  const page = searchItems({ data: { searchConnection: { edges, pageInfo: { hasNextPage: true, endCursor: "9" } } } });
  assert.equal(page.items.length, 1);
  assert.equal(page.next, "s:9");
  assert.equal(searchItems({ data: { searchConnection: { edges: [], pageInfo: { hasNextPage: false, endCursor: "" } } } }).next, null);
});

test("cursors, form key, sign-in page, request bodies and Quora's errors", () => {
  assert.deepEqual(parseFeedCursor(null), { shown: 0, cursor: null });
  assert.equal(parseSearchCursor(null), null);
  assert.equal(parseSearchCursor("s:19"), "19");
  for (const bad of ["s:9", "f:9", "f:1:x", "x", 4]) assert.equal(parseFeedCursor(bad), undefined, String(bad));
  for (const bad of ["f:1:2", "s:", "s:x", 4]) assert.equal(parseSearchCursor(bad), undefined, String(bad));
  assert.equal(formKey('{"formkey": "abc"};{"isLoggedIn": true}'), "abc");
  assert.equal(formKey('{"formkey": "abc"};{"isLoggedIn": false}'), null);
  assert.equal(isSignInPage("<title>Sign in to continue - Quora</title>"), true);
  assert.equal(isSignInPage("<title>Just a moment...</title>"), false);
  const feed = JSON.parse(feedBody({ shown: 10, cursor: "5" })).variables;
  assert.deepEqual([feed.multifeedAfter, feed.multifeedNumBundlesOnClient], ["5", 10]);
  const search = JSON.parse(searchBody("ai", "9")).variables;
  assert.deepEqual([search.query, search.after, search.resultType], ["ai", "9", "answer"]);
  assert.deepEqual(firstLine('{"data":{"a":1}}\n{"label":"x"}'), { data: { a: 1 } });
  assert.throws(() => firstLine('{"data":null,"errors":[{"message":"PersistedQueryNotFound"}]}'), /Quora: PersistedQueryNotFound/);
});

test("a post carries its author's picture, none for an anonymous one", () => {
  const names = [{ givenName: "Jo" }];
  const picture = "https://qph.cf2.quoracdn.net/main-thumb-1";
  assert.equal(parseEntry(post({ author: { names, profileImageUrl: picture } })).avatar, picture);
  assert.equal(parseEntry(post({ author: { isAnon: true, names, profileImageUrl: picture } })).avatar, undefined);
});
