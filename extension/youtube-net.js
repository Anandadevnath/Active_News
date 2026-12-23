// YouTube read with the reader's own youtube.com login, the pages and calls YouTube's web app makes.
// Read-only: nothing is watched, liked or subscribed to.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, accountTag, cached, cookie, forget, guard, keepFor, pause, restIfLimited, spacedQueue } from "./guard.js";
import { WEB, answeredSignedOut, parseCursor, readPageHtml, searchPageUrl, videoItems } from "./youtube.js";

const GAP_MS = 2_000;
const HOME_FIRST_PAGE_MS = 60_000;
const SEARCH_MS = 2 * 60_000;
const LOGIN_MESSAGE = "Log in to youtube.com in this browser to see your YouTube feed here";
const queue = spacedQueue(GAP_MS);

/** Which account is active, hashed, so one account's saved videos are never shown to another. */
async function account() {
  const who = await accountTag(WEB, "LOGIN_INFO");
  if (!who || !(await cookie(WEB, "SAPISID"))) {
    await forget("youtube:"); // signed out: the saved videos go too
    throw new Error(LOGIN_MESSAGE);
  }
  return who;
}

async function send(url, init) {
  await guard("youtube");
  const res = await fetch(url, { credentials: "include", ...init }); // the browser adds the reader's youtube.com cookies
  await restIfLimited("youtube", res.status);
  if (res.status === 403) await pause("youtube", 30 * 60_000, "YouTube refused the login");
  if (res.status === 401 || res.status === 403) throw new Error("YouTube refused this browser's login: open youtube.com and check you are logged in");
  if (res.status === 429) throw new Error("YouTube rate limit: try again in a moment");
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return res;
}

const configKey = (who) => `youtube:config:${who}`;

/** A home or results page; also keeps what the following pages are asked with, past a worker restart. */
async function readPage(url, who) {
  const page = readPageHtml(await (await send(url, { headers: { accept: "text/html" } })).text());
  if (!page.loggedIn) throw new Error(LOGIN_MESSAGE);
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
  if (answeredSignedOut(data)) throw new Error(LOGIN_MESSAGE);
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
  return token ? read() : cached(`youtube:home:${who}`, keepFor(HOME_FIRST_PAGE_MS, SAFE_FEED_MS), read, fresh);
}

/** Live topic search with the reader's own login, by YouTube's own relevance. */
export async function youtubeSearch({ query, after = null }) {
  const token = parseCursor(after);
  if (token === undefined) throw new Error("bad YouTube cursor");
  const who = await account();
  return cached(`youtube:search:${who}:${token ?? query}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), () => page(searchPageUrl(query), "search", token, who));
}
