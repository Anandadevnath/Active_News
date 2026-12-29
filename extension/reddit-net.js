// Reddit pages read with the reader's own reddit.com login, the ones Reddit's web app loads.
// Read-only: nothing is posted, voted or followed.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, account, ask, cached, keepFor, newestOr, spacedQueue } from "./guard.js";
import { redditBody, redditReplies as parseReplies, redditThread } from "./replies.js";
import { redditMore, redditPage, redditUser } from "./profile.js";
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

/** A part of a page, as "load more" answers: without the signed-in mark the whole pages are checked for. */
async function readPart(url) {
  const send = async (signal) => {
    const res = await fetch(url, { credentials: "include", signal, headers: { accept: "text/html" } });
    return { ok: res.ok, status: res.status, html: await res.text() };
  };
  return (await queue(() => ask("reddit", send, ({ status, html }) => (status === 403 || isSecurityCheck(html) ? "check" : null)))).html;
}

const moreOf = (html) => [...parseHTML(html).document.querySelectorAll("faceplate-partial[src]")].map((p) => p.getAttribute("src")).find(redditMore) ?? null;

/** A person's posts by Reddit's own post search, newest first: for a profile page that holds none of them. */
async function postsBy(user, after) {
  const url = searchUrl(`author:${user}`, "latest", after);
  if (!url) throw new Error("bad Reddit profile address");
  const page = searchItems(await readPage(url));
  return { items: page.items.map((i) => ({ ...i, author: `${i.author} · u/${user}` })), after: page.next };
}

/** A person's posts (or, when the card names none, the community's), newest first. */
export async function redditProfile({ author, after = null }) {
  const first = redditPage(author);
  const user = redditUser(author);
  const searched = after?.startsWith("s:") === true;
  if (!first || (after !== null && !redditMore(after) && !(searched && user))) throw new Error("bad Reddit profile address");
  return cached(`reddit:profile:${await account("reddit")}:${first}:${after ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    if (searched) return postsBy(user, after);
    let html = after === null ? await readPage(first) : await readPart(`${WEB}${after}`);
    let items = feedItems(html, "hot").items;
    // the first screen can hold only the address its posts load from
    if (items.length === 0 && after === null && moreOf(html)) {
      html = await readPart(`${WEB}${moreOf(html)}`);
      items = feedItems(html, "hot").items;
    }
    if (items.length === 0 && after === null && user) return postsBy(user, null);
    return { items, after: moreOf(html) };
  });
}
