// Threads read with the reader's own threads.com login, the pages Threads' web app loads.
// Read-only: nothing is posted, liked or followed. The home page holds one batch of posts, and the server's follow it. A search asks the web app's own API page by page, as for Facebook; the search page's tabs stand in when that brings nothing.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, Resting, SignedOut, ask, cached, keepFor, cookie, signedIn, spacedQueue } from "./guard.js";
import { handleOf } from "./profile.js";
import { webTokens } from "./facebook.js";
import { threadsPost, threadsReplies as parseReplies } from "./replies.js";
import { GRAPHQL, SEARCH_QUERY, WEB, graphqlItems, isLoggedIn, pageItems, searchBody } from "./threads.js";

const GAP_MS = 2_000; // a Meta account: one request at a time, spaced, as for Instagram
const SEARCH_MS = 2 * 60_000;
const SESSION_MS = 30 * 60_000; // one search session across the cursor's pages, as for Facebook
const APP_ID = "238260118697367"; // Threads' web app
const queue = spacedQueue(GAP_MS);
// each tab of a search brings other posts (server/src/sources/threads.ts)
const SEARCH_TABS = [{}, { serp_type: "default" }, { serp_type: "tags" }];

/** One queued request, never asked twice: the server's own Threads posts stand in at once. */
async function request(url, init, { refusalIsCheck = true } = {}) {
  const send = (signal) => fetch(url, { credentials: "include", signal, ...init });
  const res = await queue(() => ask("threads", send, ({ status, url }) => (url.includes("/login") ? "out" : url.includes("/challenge/") || (refusalIsCheck && status === 403) ? "check" : null), 0));
  return res.text();
}

async function readPage(path) {
  const html = await request(`${WEB}${path}`, { headers: { accept: "text/html" } });
  if (!isLoggedIn(html)) throw new SignedOut("threads");
  return html;
}

/** The reader's own home feed. */
export async function threadsFeed({ fresh = false }) {
  const who = await signedIn("threads");
  return cached(`threads:home:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), async () => ({ items: pageItems(await readPage("/")), after: null }), fresh);
}

/** `after`: null = the first page; "c:<cursor>" = the web app's next one; "s:1" or "s:2" = another tab. */
export async function threadsSearch({ query, after = null }) {
  const [, tab, cursor] = after === null ? [] : (/^(?:s:([12])|c:(.{1,4000}))$/s.exec(after) ?? []);
  if (after !== null && !tab && !cursor) throw new Error("bad Threads cursor");
  const who = await signedIn("threads");
  const ttl = keepFor(SEARCH_MS, SAFE_SEARCH_MS);

  const tabPage = async (n) => {
    const page = await cached(`threads:search:${who}:${n}:${query}`, ttl, async () => ({ items: pageItems(await readPage(`/search?${new URLSearchParams({ q: query, ...SEARCH_TABS[n] })}`)) }));
    return { items: page.items, after: n + 1 < SEARCH_TABS.length ? `s:${n + 1}` : null };
  };
  if (tab) return tabPage(Number(tab));

  try {
    const page = await cached(`threads:search:${who}:c:${cursor ?? ""}:${query}`, ttl, () => apiPage(who, query, cursor ?? null));
    // counts and yes/no only: never the tokens or the posts
    console.info(`[threads] search API: ${page.items.length} posts, next page ${page.next ? "yes" : "no"}`);
    if (page.items.length > 0 || page.next) return { items: page.items, after: page.next ? `c:${page.next}` : "s:1" };
  } catch (err) {
    if (err instanceof SignedOut || err instanceof Resting) throw err;
    console.warn(`[threads] search API failed: ${err.message}`);
  }
  return cursor ? { items: [], after: "s:1" } : tabPage(0);
}

/** One page of a search from the web app's API. The login tokens and the search session last as long as a reader scrolls. */
async function apiPage(who, query, cursor) {
  const tokens = await cached(`threads:tokens:${who}`, SESSION_MS, async () => webTokens(await readPage("/")));
  if (!tokens) throw new Error("Threads' page gave no login tokens");
  const sessionId = await cached(`threads:sid:${who}:${query}`, SESSION_MS, async () => crypto.randomUUID());
  const csrf = await cookie(WEB, "csrftoken");
  const headers = { "content-type": "application/x-www-form-urlencoded", "x-fb-lsd": tokens.lsd, "x-fb-friendly-name": SEARCH_QUERY, "x-ig-app-id": APP_ID, ...(csrf && { "x-csrftoken": csrf }) };
  // a 403 here can be the request's own shape: it must not rest the whole platform
  return graphqlItems(await request(GRAPHQL, { method: "POST", headers, body: searchBody(tokens, query, sessionId, cursor) }, { refusalIsCheck: false }));
}

/** The replies on the post's own page. */
export async function threadsReplies({ url }) {
  const code = threadsPost(url);
  if (!code) throw new Error("bad Threads post address");
  const who = await signedIn("threads");
  return cached(`threads:replies:${who}:${code}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => ({ images: [], ...parseReplies(await readPage(new URL(url).pathname), code) }));
}

/** The posts on an account's own page; it holds one batch. */
export async function threadsProfile({ author }) {
  const handle = handleOf(author);
  if (!handle) throw new Error("bad Threads profile address");
  const who = await signedIn("threads");
  return cached(`threads:profile:${who}:${handle}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => ({ items: pageItems(await readPage(`/@${handle}`)), after: null }));
}
