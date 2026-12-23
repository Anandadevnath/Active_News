// Reddit pages read with the reader's own reddit.com login, the ones Reddit's web app loads.
// Read-only: nothing is posted, voted or followed. No request cap: one request at a time, spaced, and a rate limit
// is waited out quietly and asked again.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, cached, forget, guard, keepFor, pause, restIfLimited, sleep, spacedQueue } from "./guard.js";
import { feedItems, feedUrl, isLoggedIn, isSecurityCheck, searchItems, searchUrl } from "./reddit.js";

const GAP_MS = 2_000;
const HOME_FIRST_PAGE_MS = 60_000; // the reader's own feed: a reload within a minute reuses it, anything later is read fresh
const SEARCH_MS = 2 * 60_000;
const RETRY_WAITS_MS = [20_000, 60_000, 180_000]; // after a rate limit or a server error: wait quietly, then ask again
const LOGIN_MESSAGE = "Log in to reddit.com in this browser to see Reddit posts here";
const queue = spacedQueue(GAP_MS);

/** One queued page, spaced. A rate limit or Reddit error is waited out and retried; a login or security check is reported. */
function readPage(url) {
  return queue(async () => {
    for (let attempt = 0; ; attempt += 1) {
      await guard("reddit");
      // the browser adds the reader's own reddit.com cookies; the extension never reads them
      const res = await fetch(url, { credentials: "include", headers: { accept: "text/html" } });
      await restIfLimited("reddit", res.status);
      if ((res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS_MS.length) {
        await sleep(RETRY_WAITS_MS[attempt]);
        continue;
      }
      if (res.status === 429) throw new Error("Reddit rate limit: try again in a moment");
      const html = await res.text();
      if (res.status === 403 || isSecurityCheck(html)) {
        await pause("reddit", 5 * 60_000, "Reddit showed a security check"); // short: opening reddit.com once clears it
        throw new Error("Reddit showed a security check: open reddit.com and clear it");
      }
      if (!res.ok) throw new Error(`Reddit answered ${res.status}`);
      if (!isLoggedIn(html)) {
        await forget("reddit:"); // signed out: the saved posts go too
        throw new Error(LOGIN_MESSAGE);
      }
      return html;
    }
  });
}

/** One page of the reader's own home feed. */
export async function redditFeed({ after = null, fresh = false }) {
  const url = feedUrl(after);
  if (!url) throw new Error("bad Reddit cursor");
  const read = async () => {
    const page = feedItems(await readPage(url));
    if (!after && page.items.length === 0 && !page.next) throw new Error("Reddit sent no posts: its page may have changed");
    return { items: page.items, after: page.next };
  };
  return after ? read() : cached("reddit:home", keepFor(HOME_FIRST_PAGE_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login: Reddit's own post search, by relevance or newest first. */
export async function redditSearch({ query, sort, after = null }) {
  const url = searchUrl(query, sort, after);
  if (!url) throw new Error("bad Reddit cursor");
  return cached(`reddit:search:${url}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const page = searchItems(await readPage(url));
    return { items: page.items, after: page.next };
  });
}
