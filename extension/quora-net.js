// Quora requests with the reader's own quora.com login, sent the way Quora's web app sends them.
// Read-only: nothing is posted, upvoted or followed. No request cap: one request at a time, spaced, and a rate limit
// is waited out quietly and asked again.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, cached, forget, guard, keepFor, pause, restIfLimited, sleep, spacedQueue } from "./guard.js";
import { FEED_QUERY, SEARCH_QUERY, WEB, feedBody, feedItems, firstLine, formKey, graphqlUrl, isSignInPage, parseFeedCursor, parseSearchCursor, searchBody, searchItems } from "./quora.js";

const GAP_MS = 2_000;
const HOME_FIRST_PAGE_MS = 60_000; // the reader's own feed: a reload within a minute reuses it, anything later is read fresh
const SEARCH_MS = 2 * 60_000;
const KEY_TTL_MS = 30 * 60_000;
const RETRY_WAITS_MS = [20_000, 60_000, 180_000]; // after a rate limit or a server error: wait quietly, then ask again
const LOGIN_MESSAGE = "Log in to quora.com in this browser to see Quora posts here";
const queue = spacedQueue(GAP_MS);

/** One queued request, spaced. A rate limit or Quora error is waited out and retried; a login or security check is reported. */
function request(url, init) {
  return queue(async () => {
    for (let attempt = 0; ; attempt += 1) {
      await guard("quora");
      const res = await fetch(url, { ...init, credentials: "include", redirect: "manual" });
      // signed out, Quora redirects to the network's language site (bn.quora.com)
      if (res.type === "opaqueredirect" || res.status === 401) {
        await forget("quora:"); // signed out: the saved posts go too
        throw new Error(LOGIN_MESSAGE);
      }
      if (res.status === 403) {
        if (isSignInPage(await res.text())) {
          await forget("quora:");
          throw new Error(LOGIN_MESSAGE);
        }
        await pause("quora", 5 * 60_000, "Quora showed a security check"); // short: opening quora.com once clears it
        throw new Error("Quora showed a security check: open quora.com and clear it");
      }
      await restIfLimited("quora", res.status);
      if ((res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS_MS.length) {
        await sleep(RETRY_WAITS_MS[attempt]);
        continue;
      }
      if (res.status === 429) throw new Error("Quora rate limit: try again in a moment");
      if (!res.ok) throw new Error(`Quora answered ${res.status}`);
      return res;
    }
  });
}

/** The form key Quora's web app sends, read from its logged-in start page. */
function session() {
  return cached("quora:key", KEY_TTL_MS, async () => {
    const key = formKey(await (await request(`${WEB}/`, { headers: { accept: "text/html" } })).text());
    if (!key) throw new Error(LOGIN_MESSAGE);
    return key;
  });
}

async function graphql(queryName, body) {
  const key = await session();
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
  const read = async () => {
    const page = feedItems(await graphql(FEED_QUERY, feedBody(at)), at.shown);
    return { items: page.items, after: page.next };
  };
  return at.cursor ? read() : cached("quora:home", keepFor(HOME_FIRST_PAGE_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login: Quora's own answer search, paged by its cursor. */
export async function quoraSearch({ query, after = null }) {
  const cursor = parseSearchCursor(after);
  if (cursor === undefined) throw new Error("bad Quora cursor");
  const topic = String(query).trim();
  return cached(`quora:search:${topic.toLowerCase()}:${cursor ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const page = searchItems(await graphql(SEARCH_QUERY, searchBody(topic, cursor)));
    return { items: page.items, after: page.next };
  });
}
