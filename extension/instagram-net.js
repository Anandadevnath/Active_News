// Instagram requests with the reader's own instagram.com login, sent the way Instagram's web app sends them.
// Read-only: nothing is posted, liked or followed. Request shapes mirror server/src/sources/instagram.ts.

import { cached, cookie, guard, pause, spacedQueue } from "./guard.js";
import { GRAPHQL, IG_APP_ID, INSTAGRAM_ACCOUNTS, PROFILE_POSTS_QUERY, WEB, feedItems, nextFeedCursor, parseFeedCursor, profileBody, webTokens } from "./instagram.js";

const GAP_MS = 3_000; // Instagram answers bursts with a checkpoint: one request at a time, spaced
const FIRST_PAGE_MS = 20 * 60_000; // an account's newest posts, kept so the feed and a reload share one read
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

/** One page of the Instagram feed: each account's posts in turn, newest first. */
export async function instagramFeed({ after }) {
  const csrf = await cookie(WEB, "csrftoken");
  if (!csrf || !(await cookie(WEB, "sessionid"))) throw new Error(LOGIN_MESSAGE);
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
