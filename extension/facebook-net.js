// Facebook requests with the reader's own facebook.com login, sent the way Facebook's web app sends them.
// Read-only: nothing is posted, liked or followed.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, SignedOut, ask, cached, cookie, forget, keepFor, signedIn, spacedQueue } from "./guard.js";
import { FACEBOOK_TIMELINE_DOC, FACEBOOK_TIMELINE_QUERY, facebookPage, facebookPageItems, facebookTimeline, facebookTimelinePage } from "./profile.js";
import { FEED_QUERY, GRAPHQL, REELS_QUERY, SEARCH_QUERY, WEB, feedBody, feedItems, firstLine, parseCursor, reelItems, reelsBody, searchBody, searchItems, webTokens } from "./facebook.js";

const GAP_MS = 2_000;
const SEARCH_MS = 2 * 60_000;
const TOKEN_TTL_MS = 30 * 60_000;
const queue = spacedQueue(GAP_MS);

/** One queued request, spaced; a redirect to the login or to a checkpoint is Facebook's answer to a lost login. */
const request = (url, init) =>
  queue(() =>
    ask("facebook", (signal) => fetch(url, { ...init, signal, credentials: "include" }), ({ status, url: landed }) => {
      const path = new URL(landed).pathname;
      if (status === 403 || path.includes("/checkpoint")) return "check";
      return status === 401 || path.includes("/login") ? "out" : null;
    }),
  );

/** The fb_dtsg / lsd tokens Facebook's web app sends, read from its logged-in start page. */
function tokens(who) {
  return cached(`fb:tokens:${who}`, TOKEN_TTL_MS, async () => {
    const html = await (await request(WEB, { headers: { accept: "text/html" } })).text();
    const found = webTokens(html);
    if (!found) throw new SignedOut("facebook");
    return found;
  });
}

async function session() {
  const userId = await cookie(WEB, "c_user");
  const who = await signedIn("facebook");
  if (!userId) throw new SignedOut("facebook");
  return { userId, who, t: await tokens(who) };
}

/** One GraphQL query; answers with what `parse` makes of it: its first JSON line. */
async function graphql(t, friendly, body, parse = firstLine) {
  const res = await request(GRAPHQL, {
    method: "POST",
    headers: { accept: "*/*", "content-type": "application/x-www-form-urlencoded", "x-fb-lsd": t.lsd, "x-fb-friendly-name": friendly },
    body,
  });
  try {
    return parse(await res.text());
  } catch (err) {
    await forget("fb:tokens"); // stale tokens fail like this: Try again reads new ones
    throw err;
  }
}

/** One page of the reader's own News Feed, or for `kind` "video" of their Reels tab: the News Feed holds only a few videos. */
export async function facebookFeed({ after = null, fresh = false, kind }) {
  const reels = kind === "video";
  const cursor = parseCursor(after, reels ? "r" : "f");
  if (cursor === undefined) throw new Error("bad Facebook cursor");
  const { userId, who, t } = await session();
  const read = async () => {
    const page = reels
      ? await graphql(t, REELS_QUERY, reelsBody(t, userId, cursor, await cached(`fb:viewer:${who}`, 30 * 60_000, async () => crypto.randomUUID())), reelItems) // one viewing session across the pages
      : feedItems(await graphql(t, FEED_QUERY, feedBody(t, userId, cursor, crypto.randomUUID())));
    return { items: page.items, after: page.next };
  };
  // later pages are kept too: an answer takes about 3 s and the News Feed's brings some 2 posts, so a reload must not ask for them again
  return cached(`fb:${reels ? "reels" : "home"}:${who}:${cursor ?? ""}`, keepFor(FEED_MS, SAFE_FEED_MS), read, fresh);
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

/** Somebody's own timeline, newest first, paged by the query their page itself scrolls with. */
export async function facebookProfile({ url, after = null }) {
  const page = facebookPage(url);
  if (!page || (after !== null && !/^\S{1,8000}$/.test(after))) throw new Error("This post's link does not name a Facebook profile");
  const { who, t } = await session();
  const start = await cached(`fb:timeline:${who}:${page}`, TOKEN_TTL_MS, async () => {
    const html = await (await request(page, { headers: { accept: "text/html" } })).text();
    return { variables: facebookTimeline(html), items: facebookPageItems(html) };
  });
  // a page without its timeline's variables still shows what it holds
  if (!start.variables) {
    if (start.items.length === 0) throw new Error("No posts could be read from this Facebook page");
    return { items: start.items, after: null };
  }
  return cached(`fb:profile:${who}:${page}:${after ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), () => {
    const variables = { ...start.variables, id: start.variables.userID, cursor: after, count: 3 };
    const body = new URLSearchParams({ fb_dtsg: t.fbDtsg, lsd: t.lsd, fb_api_req_friendly_name: FACEBOOK_TIMELINE_QUERY, variables: JSON.stringify(variables), doc_id: FACEBOOK_TIMELINE_DOC });
    return graphql(t, FACEBOOK_TIMELINE_QUERY, body.toString(), facebookTimelinePage);
  });
}
