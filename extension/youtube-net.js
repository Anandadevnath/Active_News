// YouTube read with the reader's own youtube.com login, the pages and calls YouTube's web app makes.
// Read-only: nothing is watched, liked or subscribed to.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, SignedOut, ask, cached, cookie, keepFor, signedIn, spacedQueue } from "./guard.js";
import { WEB, answeredSignedOut, parseCursor, readPageHtml, searchPageUrl, videoItems } from "./youtube.js";

const GAP_MS = 2_000;
const SEARCH_MS = 2 * 60_000;
const queue = spacedQueue(GAP_MS);

/** Which account is active, hashed, so one account's saved videos are never shown to another. */
async function account() {
  const who = await signedIn("youtube");
  if (!(await cookie(WEB, "SAPISID"))) throw new SignedOut("youtube");
  return who;
}

/** One request, never asked twice: the server's own YouTube feed stands in at once. */
const send = (url, init) =>
  ask("youtube", (signal) => fetch(url, { credentials: "include", signal, ...init }), ({ status }) => (status === 401 ? "out" : status === 403 ? "refused" : null), 0);

const configKey = (who) => `youtube:config:${who}`;

/** A home or results page; also keeps what the following pages are asked with, past a worker restart. */
async function readPage(url, who) {
  const page = readPageHtml(await (await send(url, { headers: { accept: "text/html" } })).text());
  if (!page.loggedIn) throw new SignedOut("youtube");
  if (!page.data || !page.config.context) throw new Error("YouTube's page could not be read: it may have changed");
  await chrome.storage.session.set({ [configKey(who)]: page.config });
  return page;
}

/** The proof YouTube's web app sends with its API calls: a hash of the session cookie and the time. */
async function authorization() {
  const sapisid = await cookie(WEB, "SAPISID");
  const at = Math.floor(Date.now() / 1000);
  const hash = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${at} ${sapisid} ${WEB}`));
  return `SAPISIDHASH ${at}_${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** The next page of a feed (`browse`) or a search, by YouTube's continuation token. */
async function readMore(endpoint, token, who) {
  const saved = async () => (await chrome.storage.session.get(configKey(who)))[configKey(who)];
  const config = (await saved()) ?? (await readPage(`${WEB}/`, who), await saved());
  const res = await send(`${WEB}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: await authorization(),
      "x-goog-authuser": config.authUser,
      ...(config.pageId ? { "x-goog-pageid": config.pageId } : {}),
    },
    body: JSON.stringify({ context: config.context, continuation: token }),
  });
  const data = await res.json();
  if (answeredSignedOut(data)) throw new SignedOut("youtube");
  return data;
}

async function page(url, endpoint, token, who) {
  const data = await queue(async () => (token ? readMore(endpoint, token, who) : (await readPage(url, who)).data));
  const got = videoItems(data);
  if (!token && got.items.length === 0) throw new Error("YouTube sent no videos: watch history may be off");
  return { items: got.items, after: got.next };
}

/** One page of the reader's own home feed. */
export async function youtubeFeed({ after = null, fresh = false }) {
  const token = parseCursor(after);
  if (token === undefined) throw new Error("bad YouTube cursor");
  const who = await account();
  const read = () => page(`${WEB}/`, "browse", token, who);
  return token ? read() : cached(`youtube:home:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login, by YouTube's own relevance. */
export async function youtubeSearch({ query, after = null }) {
  const token = parseCursor(after);
  if (token === undefined) throw new Error("bad YouTube cursor");
  const who = await account();
  return cached(`youtube:search:${who}:${token ?? query}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), () => page(searchPageUrl(query), "search", token, who));
}
