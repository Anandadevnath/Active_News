// Facebook requests with the reader's own facebook.com login, sent the way Facebook's web app sends them.
// Read-only: nothing is posted, liked or followed. No request cap: one request at a time, spaced, and a rate limit
// is waited out quietly and asked again.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, accountTag, cached, cookie, forget, guard, keepFor, pause, restIfLimited, sleep, spacedQueue } from "./guard.js";
import { FEED_QUERY, GRAPHQL, SEARCH_QUERY, WEB, feedBody, feedItems, firstLine, parseCursor, searchBody, searchItems, webTokens } from "./facebook.js";

const GAP_MS = 2_000;
const HOME_FIRST_PAGE_MS = 60_000; // the reader's own feed: a reload within a minute reuses it, anything later is read fresh
const SEARCH_MS = 2 * 60_000;
const TOKEN_TTL_MS = 30 * 60_000;
const RETRY_WAITS_MS = [20_000, 60_000, 180_000]; // after a rate limit or a server error: wait quietly, then ask again
const LOGIN_MESSAGE = "Log in to facebook.com in this browser to see Facebook posts here";
const queue = spacedQueue(GAP_MS);

/** One queued request, spaced. A rate limit or Facebook error is waited out and retried; a login or checkpoint is reported. */
function request(url, init) {
  return queue(async () => {
    for (let attempt = 0; ; attempt += 1) {
      await guard("facebook");
      const res = await fetch(url, { ...init, credentials: "include" });
      if (/\/(login|checkpoint)/.test(new URL(res.url).pathname) || res.status === 401) throw new Error(LOGIN_MESSAGE);
      if (res.status === 403) await pause("facebook", 30 * 60_000, "Facebook showed a security check"); // stop asking a flagged account
      if (res.status === 403) throw new Error("Facebook showed a security check: open facebook.com and clear it");
      await restIfLimited("facebook", res.status);
      if ((res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS_MS.length) {
        await sleep(RETRY_WAITS_MS[attempt]);
        continue;
      }
      if (res.status === 429) throw new Error("Facebook rate limit: try again in a moment");
      if (!res.ok) throw new Error(`Facebook answered ${res.status}`);
      return res;
    }
  });
}

/** The fb_dtsg / lsd tokens Facebook's web app sends, read from its logged-in start page. */
function tokens(who) {
  return cached(`fb:tokens:${who}`, TOKEN_TTL_MS, async () => {
    const html = await (await request(WEB, { headers: { accept: "text/html" } })).text();
    const found = webTokens(html);
    if (!found) throw new Error(LOGIN_MESSAGE);
    return found;
  });
}

async function session() {
  const userId = await cookie(WEB, "c_user");
  const who = await accountTag(WEB, "xs");
  if (!userId || !who) throw new Error(LOGIN_MESSAGE);
  return { userId, who, t: await tokens(who) };
}

/** One GraphQL query; answers with the first JSON line. */
async function graphql(t, friendly, body) {
  const res = await request(GRAPHQL, {
    method: "POST",
    headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-fb-lsd": t.lsd, "x-fb-friendly-name": friendly },
    body,
  });
  try {
    return firstLine(await res.text());
  } catch (err) {
    await forget("fb:tokens"); // stale tokens fail like this: Try again reads new ones
    throw err;
  }
}

/** One page of the reader's own News Feed. */
export async function facebookFeed({ after = null, fresh = false }) {
  const cursor = parseCursor(after, "f");
  if (cursor === undefined) throw new Error("bad Facebook cursor");
  const { userId, who, t } = await session();
  const read = async () => {
    const page = feedItems(await graphql(t, FEED_QUERY, feedBody(t, userId, cursor, crypto.randomUUID())));
    return { items: page.items, after: page.next };
  };
  return cursor ? read() : cached(`fb:home:${who}`, keepFor(HOME_FIRST_PAGE_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login: Facebook's own post search, paged by its cursor. */
export async function facebookSearch({ query, after = null }) {
  const cursor = parseCursor(after, "s");
  if (cursor === undefined) throw new Error("bad Facebook cursor");
  const { userId, who, t } = await session();
  const topic = String(query).trim();
  const sessionId = await cached(`fb:sid:${topic.toLowerCase()}`, 30 * 60_000, async () => crypto.randomUUID()); // one search session across a topic's pages
  return cached(`fb:search:${who}:${topic.toLowerCase()}:${cursor ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const page = searchItems(await graphql(t, SEARCH_QUERY, searchBody(t, userId, topic, cursor, sessionId)));
    return { items: page.items, after: page.next };
  });
}
