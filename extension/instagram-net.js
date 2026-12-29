// Instagram requests with the reader's own instagram.com login, sent the way Instagram's web app sends them.
// Read-only: nothing is posted, liked or followed. Request shapes mirror server/src/sources/instagram.ts.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, SignedOut, ask, cached, cookie, forget, keepFor, newestOr, signedIn, spacedQueue } from "./guard.js";
import { handleOf } from "./profile.js";
import { GRAPHQL, HOME_QUERY, HOME_URL, IG_APP_ID, INSTAGRAM_ACCOUNTS, PROFILE_POSTS_QUERY, SEARCH_QUERY, WEB, feedItems, firstScreen, homeBody, homeItems, nextFeedCursor, onTopic, parseFeedCursor, keywordItems, keywordRequest, parseHomeCursor, parseKeywordCursor, parseSearchCursor, profileBody, searchAccounts, searchBody, webTokens } from "./instagram.js";

const GAP_MS = 2_000; // Instagram answers bursts with a checkpoint: one request at a time, spaced
const FIRST_PAGE_MS = 20 * 60_000; // an account's newest posts, kept so the feed and a reload share one read
const SEARCH_MS = 2 * 60_000; // one topic is read once per two minutes however many tabs ask
const TOKEN_TTL_MS = 30 * 60_000;
const queue = spacedQueue(GAP_MS);

/** What an Instagram answer says beside its status: its refusals come as a redirect or as a 400 or 401 with the reason inside. */
async function verdict(res) {
  if (res.url.includes("/accounts/login")) return "out";
  if (res.status === 403 || res.url.includes("/challenge/")) return "check";
  if (res.status !== 400 && res.status !== 401) return null;
  const said = await res.text();
  if (/checkpoint_required|challenge_required/.test(said)) return "check";
  if (/wait a few minutes/i.test(said)) return "slow";
  return res.status === 401 ? "out" : null;
}

/** One queued request, spaced. */
const request = (url, init) => queue(() => ask("instagram", (signal) => fetch(url, { ...init, signal, credentials: "include", headers: { "x-ig-app-id": IG_APP_ID, ...init.headers } }), verdict));

/** The reader's account and the token Instagram's web app sends with every query. */
async function session() {
  const who = await signedIn("instagram");
  const csrf = await cookie(WEB, "csrftoken");
  if (!csrf) throw new SignedOut("instagram");
  return { who, csrf };
}

let start = null; // { who, at, items }: the home feed's first posts, as the start page last read held them
const TOP = "top"; // in a cursor's place: the page after those is the feed's own first one. The start page's cursor was never tried on a real account

/** The fb_dtsg / lsd / av tokens Instagram's web app sends, read from its logged-in start page. */
function tokens(who) {
  return cached(`ig:tokens:${who}`, TOKEN_TTL_MS, async () => {
    const html = await (await request(WEB, { headers: { accept: "text/html" } })).text();
    const found = webTokens(html);
    if (!found) throw new SignedOut("instagram");
    start = { who, at: Date.now(), items: firstScreen(html) };
    return found;
  });
}

async function nextTurn(store = chrome.storage.session) {
  const { "ig:turn": turn = 0 } = await store.get("ig:turn");
  await store.set({ "ig:turn": turn + 1 });
  return turn;
}

/** A GraphQL query as the web app sends it; throws when it fails. */
async function graphql(csrf, t, friendly, body, url = GRAPHQL) {
  const res = await request(url, {
    method: "POST",
    headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-csrftoken": csrf, "x-fb-lsd": t.lsd, "x-fb-friendly-name": friendly, "x-requested-with": "XMLHttpRequest" },
    body,
  });
  const data = await res.json();
  if (data?.errors?.length || data?.status === "fail") {
    const message = String(data.message ?? JSON.stringify(data.errors ?? "").slice(0, 200));
    await forget("ig:tokens"); // stale tokens fail like this: Try again reads new ones
    throw new Error(`Instagram: ${message || "the query failed"}`);
  }
  return data;
}

/** One page of the reader's own home feed (posts of followed accounts and those Instagram suggests); for Latest, its "Following" view, newest first. */
async function homeFeed(who, csrf, home, fresh) {
  const read = async (at) => {
    const t = await tokens(who);
    const page = homeItems(await graphql(csrf, t, HOME_QUERY, homeBody(t, at, crypto.randomUUID().toUpperCase()), HOME_URL), at.variant);
    return { items: page.items, after: page.next };
  };
  // a later page is kept like the first: a reload shows what was already read without asking Instagram again
  if (home.after) return cached(`ig:${home.variant}:${who}:${home.after}`, keepFor(FEED_MS, SAFE_FEED_MS), () => read(home.after === TOP ? { ...home, after: null } : home));
  const first = async () => {
    await tokens(who); // when this just read the start page, the first posts came with it: no second request, some 5 s, before they show
    const items = start?.who === who && Date.now() - start.at < FEED_MS ? start.items : [];
    start = null;
    return items.length > 0 ? { items, after: `h:${TOP}` } : read({ after: null, variant: "home" });
  };
  const usual = () => cached(`ig:home:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), first, fresh);
  return home.variant === "following" ? newestOr(`ig:following:${who}`, () => read(home), usual, fresh) : usual();
}

/** One page of the Instagram feed: the reader's own home feed, else (a feed with no posts) each preset account's posts in turn. */
export async function instagramFeed({ after, sort, fresh = false }) {
  const { who, csrf } = await session();
  if (after === null || after === undefined || (typeof after === "string" && /^[hn]:/.test(after))) {
    const home = parseHomeCursor(after, sort);
    if (!home) throw new Error("bad Instagram cursor");
    const page = await homeFeed(who, csrf, home, fresh === true);
    if (page.items.length > 0 || home.after) return page;
  }
  const position = parseFeedCursor(after, after ? 0 : await nextTurn());
  if (!position) throw new Error("bad Instagram cursor");
  const read = async () => {
    const t = await tokens(who);
    return feedItems(await graphql(csrf, t, PROFILE_POSTS_QUERY, profileBody(t, INSTAGRAM_ACCOUNTS[position.index], position.after))); // { items, next: the account's own end cursor }
  };
  // an account's newest page is shared by every visit, whichever account that visit started at
  const page = position.after ? await read() : await cached(`ig:first:${who}:${position.index}`, FIRST_PAGE_MS, read);
  return { items: page.items, after: nextFeedCursor(position, page.next) };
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
  const { who, csrf } = await session();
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
    if (err instanceof SignedOut) throw err;
    if (position.after) throw err; // a later page of a working search: report it
  }
  return accountSearch(who, csrf, t, topic.toLowerCase(), 0); // post search empty or failing: the topic's accounts instead
}

/** One account's own posts, as its profile tab lists them. */
export async function instagramProfile({ author, after = null }) {
  const username = handleOf(author);
  if (!username || (after !== null && !/^[A-Za-z0-9+/=_-]{1,400}$/.test(after))) throw new Error("bad Instagram profile address");
  const { who, csrf } = await session();
  return cached(`ig:profile:${who}:${username}:${after ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const t = await tokens(who);
    const page = feedItems(await graphql(csrf, t, PROFILE_POSTS_QUERY, profileBody(t, username, after)));
    return { items: page.items, after: page.next };
  });
}
