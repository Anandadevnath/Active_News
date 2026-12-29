// Quora requests with the reader's own quora.com login, sent the way Quora's web app sends them.
// Read-only: nothing is posted, upvoted or followed.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, SignedOut, account, ask, cached, forget, keepFor, spacedQueue } from "./guard.js";
import { quoraPage, quoraPageItems } from "./profile.js";
import { FEED_QUERY, SEARCH_QUERY, WEB, feedBody, feedItems, firstLine, formKey, graphqlUrl, isSignInPage, parseFeedCursor, parseSearchCursor, searchBody, searchItems } from "./quora.js";

const GAP_MS = 2_000;
const SEARCH_MS = 2 * 60_000;
const KEY_TTL_MS = 30 * 60_000;
const queue = spacedQueue(GAP_MS);

/** One queued request, spaced. */
const request = (url, init) =>
  queue(() =>
    ask("quora", (signal) => fetch(url, { ...init, signal, credentials: "include", redirect: "manual" }), async (res) => {
      // signed out, Quora redirects to the network's language site (bn.quora.com) or answers 403 with its sign-in page
      if (res.type === "opaqueredirect" || res.status === 401) return "out";
      if (res.status !== 403) return null;
      return isSignInPage(await res.text()) ? "out" : "check";
    }),
  );

/** The form key Quora's web app sends, read from its logged-in start page. */
function session(who) {
  return cached(`quora:key:${who}`, KEY_TTL_MS, async () => {
    const key = formKey(await (await request(`${WEB}/`, { headers: { accept: "text/html" } })).text());
    if (!key) throw new SignedOut("quora");
    return key;
  });
}

async function graphql(who, queryName, body) {
  const key = await session(who);
  const res = await request(graphqlUrl(queryName), { method: "POST", headers: { "content-type": "application/json", "quora-formkey": key }, body });
  try {
    return firstLine(await res.text());
  } catch (err) {
    await forget("quora:key"); // a stale form key fails like this: Try again reads a new one
    throw err;
  }
}

/** One page of the reader's own home feed. */
export async function quoraFeed({ after = null, fresh = false }) {
  const at = parseFeedCursor(after);
  if (at === undefined) throw new Error("bad Quora cursor");
  const who = await account("quora");
  const read = async () => {
    const page = feedItems(await graphql(who, FEED_QUERY, feedBody(at)), at.shown);
    return { items: page.items, after: page.next };
  };
  return at.cursor ? read() : cached(`quora:home:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login: Quora's own answer search, paged by its cursor. */
export async function quoraSearch({ query, after = null }) {
  const cursor = parseSearchCursor(after);
  if (cursor === undefined) throw new Error("bad Quora cursor");
  const topic = String(query).trim();
  const who = await account("quora");
  return cached(`quora:search:${who}:${topic.toLowerCase()}:${cursor ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const page = searchItems(await graphql(who, SEARCH_QUERY, searchBody(topic, cursor)));
    return { items: page.items, after: page.next };
  });
}

/** The answers and posts on a writer's own page. shortcut: the page's first batch only; Quora's profile query when more is wanted. */
export async function quoraProfile({ url }) {
  const page = quoraPage(url);
  if (!page) throw new Error("This post's link does not name a Quora profile");
  return cached(`quora:profile:${await account("quora")}:${page}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const items = quoraPageItems(await (await request(page, { headers: { accept: "text/html" } })).text());
    if (items.length === 0) throw new Error("No posts could be read from this Quora profile");
    return { items, after: null };
  });
}
