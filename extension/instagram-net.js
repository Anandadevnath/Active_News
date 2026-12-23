// Instagram requests with the reader's own instagram.com login, sent the way Instagram's web app sends them.
// Read-only: nothing is posted, liked or followed. Request shapes mirror server/src/sources/instagram.ts.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, accountTag, cached, cookie, forget, guard, keepFor, pause, restIfLimited, sleep, spacedQueue } from "./guard.js";
import { GRAPHQL, HOME_QUERY, HOME_URL, IG_APP_ID, INSTAGRAM_ACCOUNTS, PROFILE_POSTS_QUERY, SEARCH_QUERY, WEB, feedItems, homeBody, homeItems, nextFeedCursor, onTopic, parseFeedCursor, keywordItems, keywordRequest, parseHomeCursor, parseKeywordCursor, parseSearchCursor, profileBody, searchAccounts, searchBody, webTokens } from "./instagram.js";

const GAP_MS = 2_000; // Instagram answers bursts with a checkpoint: one request at a time, spaced
const FIRST_PAGE_MS = 20 * 60_000; // an account's newest posts, kept so the feed and a reload share one read
const SEARCH_MS = 2 * 60_000; // one topic is read once per two minutes however many tabs ask
const HOME_FIRST_PAGE_MS = 60_000; // the reader's own feed: a reload within a minute reuses it, anything later is read fresh
const TOKEN_TTL_MS = 30 * 60_000;
const LOGIN_MESSAGE = "Log in to instagram.com in this browser to see Instagram posts here";
const queue = spacedQueue(GAP_MS);

const RETRY_WAITS_MS = [20_000, 60_000, 180_000]; // after a rate limit or a server error: wait quietly, then ask again

/** One queued request, spaced. A rate limit or Instagram error is waited out and retried (the reader just sees loading); a login or checkpoint is reported. */
function request(url, init) {
  return queue(async () => {
    for (let attempt = 0; ; attempt += 1) {
      await guard("instagram");
      const res = await fetch(url, { ...init, credentials: "include", headers: { "x-ig-app-id": IG_APP_ID, ...init.headers } });
      if (res.url.includes("/accounts/login") || res.status === 401) throw new Error(LOGIN_MESSAGE);
      if (res.status === 403) await pause("instagram", 30 * 60_000, "Instagram showed a security check"); // stop asking a flagged account
      if (res.status === 403) throw new Error("Instagram showed a security check: open instagram.com and clear it");
      await restIfLimited("instagram", res.status);
      if ((res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS_MS.length) {
        await sleep(RETRY_WAITS_MS[attempt]);
        continue;
      }
      if (res.status === 429) throw new Error("Instagram rate limit: try again in a moment");
      if (!res.ok) throw new Error(`Instagram answered ${res.status}`);
      return res;
    }
  });
}

/** The fb_dtsg / lsd / av tokens Instagram's web app sends, read from its logged-in start page. */
function tokens(who) {
  return cached(`ig:tokens:${who}`, TOKEN_TTL_MS, async () => {
    const html = await (await request(WEB, { headers: { accept: "text/html" } })).text();
    const found = webTokens(html);
    if (!found) throw new Error(LOGIN_MESSAGE);
    return found;
  });
}

async function nextTurn(store = chrome.storage.session) {
  const { "ig:turn": turn = 0 } = await store.get("ig:turn");
  await store.set({ "ig:turn": turn + 1 });
  return turn;
}

/** One page of the reader's own home feed (what their followed accounts posted). */
async function homeFeed(who, csrf, home, fresh) {
  const read = async () => {
    const t = await tokens(who);
    const res = await request(HOME_URL, {
      method: "POST",
      headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-csrftoken": csrf, "x-fb-lsd": t.lsd, "x-fb-friendly-name": HOME_QUERY, "x-requested-with": "XMLHttpRequest" },
      body: homeBody(t, home.after, crypto.randomUUID().toUpperCase()),
    });
    const data = await res.json();
    if (data?.errors?.length || data?.status === "fail") {
      const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
      await forget("ig:tokens"); // stale tokens fail like this: Try again reads new ones
      throw new Error(`Instagram: ${message || "the query failed"}`);
    }
    return homeItems(data);
  };
  const page = home.after ? await read() : await cached(`ig:home:${who}`, keepFor(HOME_FIRST_PAGE_MS, SAFE_FEED_MS), read, fresh);
  return { items: page.items, after: page.next };
}

/** One page of the Instagram feed: the reader's own home feed, else (a feed with no posts) each preset account's posts in turn. */
export async function instagramFeed({ after, fresh = false }) {
  const csrf = await cookie(WEB, "csrftoken");
  const who = await accountTag(WEB, "sessionid");
  if (!csrf || !who) throw new Error(LOGIN_MESSAGE);
  if (after === null || after === undefined || (typeof after === "string" && after.startsWith("h:"))) {
    const home = parseHomeCursor(after);
    if (!home) throw new Error("bad Instagram cursor");
    const page = await homeFeed(who, csrf, home, fresh === true);
    if (page.items.length > 0 || home.after) return page;
  }
  const position = parseFeedCursor(after, after ? 0 : await nextTurn());
  if (!position) throw new Error("bad Instagram cursor");
  const read = async () => {
    const t = await tokens(who);
    const res = await request(GRAPHQL, {
      method: "POST",
      headers: {
        accept: "*/*",
        "content-type": "application/x-www-form-urlencoded",
        "x-csrftoken": csrf,
        "x-fb-lsd": t.lsd,
        "x-fb-friendly-name": PROFILE_POSTS_QUERY,
        "x-requested-with": "XMLHttpRequest",
      },
      body: profileBody(t, INSTAGRAM_ACCOUNTS[position.index], position.after),
    });
    const data = await res.json();
    if (data?.errors?.length || data?.status === "fail") {
      const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
      await forget("ig:tokens"); // stale tokens fail like this: Try again reads new ones
      throw new Error(`Instagram: ${message || "the query failed"}`);
    }
    return feedItems(data); // { items, next: the account's own end cursor }
  };
  // an account's newest page is shared by every visit, whichever account that visit started at
  const page = position.after ? await read() : await cached(`ig:first:${who}:${position.index}`, FIRST_PAGE_MS, read);
  return { items: page.items, after: nextFeedCursor(position, page.next) };
}

/** The GraphQL query the web app sends; throws when it fails. */
async function graphql(csrf, t, friendly, body) {
  const res = await request(GRAPHQL, {
    method: "POST",
    headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-csrftoken": csrf, "x-fb-lsd": t.lsd, "x-fb-friendly-name": friendly, "x-requested-with": "XMLHttpRequest" },
    body,
  });
  const data = await res.json();
  if (data?.errors?.length || data?.status === "fail") {
    const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
    await forget("ig:tokens");
    throw new Error(`Instagram: ${message || "the query failed"}`);
  }
  return data;
}

const SEARCH_STEP = 2; // accounts read per page of the fallback search

/** Fallback when Instagram's post search fails (a changed query): the topic's top accounts, two per page. */
async function accountSearch(who, csrf, t, topic, start) {
  const accounts = await cached(`ig:accounts:${who}:${topic}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => searchAccounts(await graphql(csrf, t, SEARCH_QUERY, searchBody(t, topic, crypto.randomUUID()))));
  const items = await cached(`ig:search:${who}:${topic}:${start}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const found = new Map();
    for (const { username, verified } of accounts.slice(start, start + SEARCH_STEP)) {
      const page = feedItems(await graphql(csrf, t, PROFILE_POSTS_QUERY, profileBody(t, username, null)));
      for (const item of page.items) if (onTopic(item, topic, verified)) found.set(item.url, item);
    }
    return [...found.values()];
  });
  return { items, after: start + SEARCH_STEP < accounts.length ? `s:${start + SEARCH_STEP}` : null };
}

/** Live topic search with the reader's own login: Instagram's post search (about 24 posts a page, paged by its cursor). */
export async function instagramSearch({ query, after = null }) {
  const csrf = await cookie(WEB, "csrftoken");
  const who = await accountTag(WEB, "sessionid");
  if (!csrf || !who) throw new Error(LOGIN_MESSAGE);
  const topic = String(query).trim();
  const t = await tokens(who);
  if (typeof after === "string" && after.startsWith("s:")) {
    const start = parseSearchCursor(after);
    if (start === undefined) throw new Error("bad Instagram cursor");
    return accountSearch(who, csrf, t, topic.toLowerCase(), start);
  }
  const position = parseKeywordCursor(after);
  if (!position) throw new Error("bad Instagram cursor");
  const sessionId = await cached(`ig:sid:${topic.toLowerCase()}`, 30 * 60_000, async () => crypto.randomUUID()); // one search session across a topic's pages
  try {
    const page = await cached(`ig:kw:${who}:${topic.toLowerCase()}:${position.after ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
      const { friendly, body } = keywordRequest(t, topic, position.after, sessionId);
      return keywordItems(await graphql(csrf, t, friendly, body));
    });
    if (page.items.length > 0 || position.after) return { items: page.items, after: page.next };
  } catch (err) {
    if (err instanceof Error && err.message === LOGIN_MESSAGE) throw err;
    if (position.after) throw err; // a later page of a working search: report it
  }
  return accountSearch(who, csrf, t, topic.toLowerCase(), 0); // post search empty or failing: the topic's accounts instead
}
