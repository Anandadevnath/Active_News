// Instagram requests with the reader's own instagram.com login, sent the way Instagram's web app sends them.
// Read-only: nothing is posted, liked or followed. Request shapes mirror server/src/sources/instagram.ts.

import { cached, cookie, guard, pause, spacedQueue } from "./guard.js";
import { GRAPHQL, HOME_QUERY, HOME_URL, IG_APP_ID, INSTAGRAM_ACCOUNTS, PROFILE_POSTS_QUERY, SEARCH_QUERY, WEB, feedItems, homeBody, homeItems, nextFeedCursor, onTopic, parseFeedCursor, parseHomeCursor, profileBody, searchAccounts, searchBody, webTokens } from "./instagram.js";

const GAP_MS = 3_000; // Instagram answers bursts with a checkpoint: one request at a time, spaced
const FIRST_PAGE_MS = 20 * 60_000;
const SEARCH_MS = 10 * 60_000; // one topic is searched once per ten minutes, however many tabs ask
const HOME_FIRST_PAGE_MS = 2 * 60_000; // the reader's own feed: fresh on every visit a couple of minutes apart // an account's newest posts, kept so the feed and a reload share one read
const TOKEN_TTL_MS = 30 * 60_000;
const LOCK_PAUSE_MS = 6 * 60 * 60_000; // after a refused login or a checkpoint, Instagram is left alone for hours
const RATE_PAUSE_MS = 60 * 60_000;
const LOGIN_MESSAGE = "Log in to instagram.com in this browser to see Instagram posts here";
const queue = spacedQueue(GAP_MS);

/** One queued request; a refusal pauses Instagram instead of trying again. */
function request(url, init) {
  return queue(async () => {
    await guard("instagram");
    const res = await fetch(url, { ...init, credentials: "include", headers: { "x-ig-app-id": IG_APP_ID, ...init.headers } });
    if (res.url.includes("/accounts/login") || res.status === 401) {
      await pause("instagram", LOCK_PAUSE_MS, "Instagram asked to log in again");
      throw new Error(`${LOGIN_MESSAGE}; Instagram is paused for 6 hours`);
    }
    if (res.status === 403) {
      await pause("instagram", LOCK_PAUSE_MS, "Instagram showed a security check");
      throw new Error("Instagram showed a security check: open instagram.com and clear it; Instagram is paused for 6 hours");
    }
    if (res.status === 429) {
      await pause("instagram", RATE_PAUSE_MS, "Instagram's rate limit");
      throw new Error("Instagram rate limit: Instagram is paused for an hour");
    }
    if (!res.ok) {
      await pause("instagram", RATE_PAUSE_MS, `Instagram answered ${res.status}`);
      throw new Error(`Instagram answered ${res.status}; Instagram is paused for an hour`);
    }
    return res;
  });
}

/** The fb_dtsg / lsd / av tokens Instagram's web app sends, read from its logged-in start page. */
function tokens() {
  return cached("ig:tokens", TOKEN_TTL_MS, async () => {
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
async function homeFeed(csrf, home) {
  const read = async () => {
    const t = await tokens();
    const res = await request(HOME_URL, {
      method: "POST",
      headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-csrftoken": csrf, "x-fb-lsd": t.lsd, "x-fb-friendly-name": HOME_QUERY, "x-requested-with": "XMLHttpRequest" },
      body: homeBody(t, home.after, crypto.randomUUID().toUpperCase()),
    });
    const data = await res.json();
    if (data?.errors?.length || data?.status === "fail") {
      const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
      if (/login|checkpoint|challenge/i.test(message)) await pause("instagram", LOCK_PAUSE_MS, "Instagram asked to check the login");
      throw new Error(`Instagram: ${message || "the query failed"}`);
    }
    return homeItems(data);
  };
  const page = home.after ? await read() : await cached("ig:home", HOME_FIRST_PAGE_MS, read);
  return { items: page.items, after: page.next };
}

/** One page of the Instagram feed: the reader's own home feed, else (a feed with no posts) each preset account's posts in turn. */
export async function instagramFeed({ after }) {
  const csrf = await cookie(WEB, "csrftoken");
  if (!csrf || !(await cookie(WEB, "sessionid"))) throw new Error(LOGIN_MESSAGE);
  if (after === null || after === undefined || (typeof after === "string" && after.startsWith("h:"))) {
    const home = parseHomeCursor(after);
    if (!home) throw new Error("bad Instagram cursor");
    const page = await homeFeed(csrf, home);
    if (page.items.length > 0 || home.after) return page;
  }
  const position = parseFeedCursor(after, after ? 0 : await nextTurn());
  if (!position) throw new Error("bad Instagram cursor");
  const read = async () => {
    const t = await tokens();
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
      if (/login|checkpoint|challenge/i.test(message)) await pause("instagram", LOCK_PAUSE_MS, "Instagram asked to check the login");
      throw new Error(`Instagram: ${message || "the query failed"}`);
    }
    return feedItems(data); // { items, next: the account's own end cursor }
  };
  // an account's newest page is shared by every visit, whichever account that visit started at
  const page = position.after ? await read() : await cached(`ig:first:${position.index}`, FIRST_PAGE_MS, read);
  return { items: page.items, after: nextFeedCursor(position, page.next) };
}

/** The GraphQL query the web app sends; throws (and pauses Instagram for a login problem) when it fails. */
async function graphql(csrf, t, friendly, body) {
  const res = await request(GRAPHQL, {
    method: "POST",
    headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-csrftoken": csrf, "x-fb-lsd": t.lsd, "x-fb-friendly-name": friendly, "x-requested-with": "XMLHttpRequest" },
    body,
  });
  const data = await res.json();
  if (data?.errors?.length || data?.status === "fail") {
    const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
    if (/login|checkpoint|challenge/i.test(message)) await pause("instagram", LOCK_PAUSE_MS, "Instagram asked to check the login");
    throw new Error(`Instagram: ${message || "the query failed"}`);
  }
  return data;
}

/** Live topic search with the reader's own login: the topic's top accounts, then each one's newest posts. One page only. */
export async function instagramSearch({ query }) {
  const csrf = await cookie(WEB, "csrftoken");
  if (!csrf || !(await cookie(WEB, "sessionid"))) throw new Error(LOGIN_MESSAGE);
  const topic = String(query).trim().toLowerCase();
  const items = await cached(`ig:search:${topic}`, SEARCH_MS, async () => {
    const t = await tokens();
    const accounts = searchAccounts(await graphql(csrf, t, SEARCH_QUERY, searchBody(t, topic, crypto.randomUUID())));
    const found = new Map();
    for (const { username, verified } of accounts) {
      const page = feedItems(await graphql(csrf, t, PROFILE_POSTS_QUERY, profileBody(t, username, null)));
      for (const item of page.items) if (onTopic(item, topic, verified)) found.set(item.url, item);
    }
    return [...found.values()];
  });
  return { items, after: null };
}
