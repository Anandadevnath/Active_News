// Reddit pages read with the reader's own reddit.com login, the ones Reddit's web app loads.
// Read-only: nothing is posted, voted or followed.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, account, ask, cached, keepFor, newestOr, spacedQueue } from "./guard.js";
import { redditBody, redditReplies as parseReplies, redditThread } from "./replies.js";
import { redditMore, redditPage } from "./profile.js";
import { parseHTML } from "./vendor/x-signer.js";
import { WEB, feedItems, feedUrl, isLoggedIn, isSecurityCheck, searchItems, searchUrl } from "./reddit.js";

const GAP_MS = 2_000;
const SEARCH_MS = 2 * 60_000;
const queue = spacedQueue(GAP_MS);

/** One queued page, spaced. */
async function readPage(url) {
  const send = async (signal) => {
    const res = await fetch(url, { credentials: "include", signal, headers: { accept: "text/html" } }); // the browser adds the reader's reddit.com cookies
    return { ok: res.ok, status: res.status, html: await res.text() };
  };
  const page = await queue(() => ask("reddit", send, ({ ok, status, html }) => (status === 403 || isSecurityCheck(html) ? "check" : ok && !isLoggedIn(html) ? "out" : null)));
  return page.html;
}

/** One page of the reader's own home feed; for Latest, Reddit's own "New" order of it. */
export async function redditFeed({ after = null, sort, fresh = false }) {
  const url = feedUrl(after, sort);
  if (!url) throw new Error("bad Reddit cursor");
  const who = await account("reddit");
  const read = async (address, order) => {
    const page = feedItems(await readPage(address), order);
    return { items: page.items, after: page.next };
  };
  if (after) return read(url, after.startsWith("n:") ? "latest" : "hot");
  const forYou = () =>
    cached(`reddit:home:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), async () => {
      const page = await read(feedUrl(null), "hot");
      if (page.items.length === 0 && !page.after) throw new Error("Reddit sent no posts: its page may have changed");
      return page;
    }, fresh);
  return sort === "latest" ? newestOr(`reddit:new:${who}`, () => read(url, "latest"), forYou, fresh) : forYou();
}

/** Live topic search with the reader's own login: Reddit's own post search, in the order its own menu offers for the pill. */
export async function redditSearch({ query, sort, after = null }) {
  const url = searchUrl(query, sort, after);
  if (!url) throw new Error("bad Reddit cursor");
  const got = await cached(`reddit:search:${await account("reddit")}:${url}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const page = searchItems(await readPage(url));
    return { items: page.items, after: page.next };
  });
  if (sort !== "top" || after || got.items.length > 0) return got;
  return { ...(await redditSearch({ query, sort: "hot" })), after: null }; // nobody posted on it today: one page of its best matches
}

/** The comments of one post. Their page is a part of a page, without the signed-in mark the others are checked for. */
export async function redditReplies({ url }) {
  const thread = redditThread(url);
  if (!thread) throw new Error("bad Reddit post address");
  const who = await account("reddit");
  return cached(`reddit:replies:${who}:${thread}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const send = async (signal) => {
      const res = await fetch(thread, { credentials: "include", signal, headers: { accept: "text/html" } });
      return { ok: res.ok, status: res.status, html: await res.text() };
    };
    const page = await queue(() => ask("reddit", send, ({ status, html }) => (status === 403 || isSecurityCheck(html) ? "check" : null)));
    const comments = parseReplies(page.html);
    const text = await readPage(url).then(redditBody, () => null); // the feed had only the start of the post
    return { text, images: [], comments };
  });
}

/** A person's posts (or, when the card names none, the community's), newest first. */
export async function redditProfile({ author, after = null }) {
  const first = redditPage(author);
  if (!first || (after !== null && !redditMore(after))) throw new Error("bad Reddit profile address");
  const url = after === null ? first : `${WEB}${after}`;
  return cached(`reddit:profile:${await account("reddit")}:${url}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    // a "load more" answer is a part of a page, without the signed-in mark
    const html =
      after === null
        ? await readPage(url)
        : (await queue(() => ask("reddit", async (signal) => { const res = await fetch(url, { credentials: "include", signal, headers: { accept: "text/html" } }); return { ok: res.ok, status: res.status, html: await res.text() }; }, ({ status, html: said }) => (status === 403 || isSecurityCheck(said) ? "check" : null)))).html;
    const more = [...parseHTML(html).document.querySelectorAll("faceplate-partial[src]")].map((p) => p.getAttribute("src")).find(redditMore);
    return { items: feedItems(html, "hot").items, after: more ?? null };
  });
}
