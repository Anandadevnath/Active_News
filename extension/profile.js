// Whose page to read for a post, and the posts inside the profile pages that are read as HTML (Facebook, Quora).
// Every address is built here from checked parts: what the page sends is never fetched as it is.

import { parseStory } from "./facebook.js";
import { parseEntry } from "./quora.js";
import { scoreRaw } from "./util.js";

const HANDLE_RE = /^@?([\w.]{1,30})$/;

/** "@name" -> "name"; null for anything else. */
export const handleOf = (author) => HANDLE_RE.exec(typeof author === "string" ? author : "")?.[1] ?? null;

const parsed = (url, host) => {
  if (typeof url !== "string" || !URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === "https:" && (u.hostname === host || u.hostname === `www.${host}`) ? u : null;
};

/** A Reddit author reads "r/sub · u/name", or "r/sub" alone: the person's posts, else the community's. */
export function redditPage(author) {
  const text = typeof author === "string" ? author : "";
  const user = /(?:^| )u\/([\w-]{1,30})$/.exec(text)?.[1];
  if (user) return `https://www.reddit.com/user/${user}/submitted/`;
  const sub = /^r\/(\w{1,30})/.exec(text)?.[1];
  return sub ? `https://www.reddit.com/r/${sub}/new/` : null;
}

/** The person a Reddit author names; null when it names a community alone. */
export const redditUser = (author) => /(?:^| )u\/([\w-]{1,30})$/.exec(typeof author === "string" ? author : "")?.[1] ?? null;

/** A "load more" address on a profile or community page. */
export const redditMore = (address) => typeof address === "string" && /^\/svc\/shreddit\/(profiles|community-more-posts|feeds\/profile[\w-]*)\/[\w/-]{0,120}\?[\w%=&.~+-]{1,8000}$/.test(address);

// first path parts that are Facebook's own pages, not somebody's
const NOT_PEOPLE = new Set(["watch", "reel", "reels", "groups", "photo", "photo.php", "story.php", "share", "events", "marketplace", "videos", "hashtag", "search", "posts"]);

/** The profile a Facebook post's link names; null when the link names none (a reel, a group, a bare video). */
export function facebookPage(url) {
  const u = parsed(url, "facebook.com");
  if (!u) return null;
  const [first = ""] = u.pathname.split("/").filter(Boolean);
  if (first === "permalink.php" || first === "story.php" || first === "profile.php") {
    const id = u.searchParams.get("id") ?? "";
    return /^\d{1,25}$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : null;
  }
  return /^[\w.]{1,80}$/.test(first) && !NOT_PEOPLE.has(first) && !/^\d+$/.test(first) ? `https://www.facebook.com/${first}` : null;
}

/** The writer a Quora link names. Never guessed from the name shown: people of one name differ only by a number. */
export function quoraPage(url) {
  const path = parsed(url, "quora.com")?.pathname ?? "";
  const slug = (/\/answer\/([^/]+)$/.exec(path) ?? /^\/profile\/([^/]+)/.exec(path))?.[1];
  return slug ? `https://www.quora.com/profile/${slug}` : null;
}

const unique = (items, now) => scoreRaw([...new Map(items.filter(Boolean).map((i) => [i.url, i])).values()], now);

/** Every object in `value` that `read` makes a post of; what is inside one (a shared post) is not looked at. */
function collect(value, read, found) {
  if (!value || typeof value !== "object") return;
  const item = read(value);
  if (item) found.push(item);
  else Object.values(value).forEach((v) => collect(v, read, found));
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** The posts a Facebook profile page holds for its first screen. */
export function facebookPageItems(html, now = Date.now()) {
  const found = [];
  for (const [, block] of html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)) {
    if (block.includes('"post_id"')) collect(json(block), (o) => (o.__typename === "Story" && o.post_id ? parseStory(o) : null), found);
  }
  return unique(found, now);
}

export const FACEBOOK_TIMELINE_QUERY = "ProfileCometTimelineFeedRefetchQuery"; // what a profile page asks for when scrolled
export const FACEBOOK_TIMELINE_DOC = "41378820015049587";

/** The variables a profile page loads its own timeline with, read from its HTML; null when it holds none. */
export function facebookTimeline(html) {
  const name = html.indexOf('"queryName":"ProfileCometTimelineFeedQuery"');
  const start = name < 0 ? -1 : html.lastIndexOf('"variables":{', name);
  if (start < 0) return null;
  // the object ends where its braces close: tried at each closing one, as strings may hold braces too
  for (let end = html.indexOf("}", start); end >= 0 && end < name; end = html.indexOf("}", end + 1)) {
    const variables = json(html.slice(start + '"variables":'.length, end + 1));
    if (variables) return /^\d{1,25}$/.test(variables.userID) ? variables : null;
  }
  return null;
}

/** One answer of the timeline query, a JSON value a line: its posts, and the cursor of the next page. */
export function facebookTimelinePage(text, now = Date.now()) {
  const lines = text.replace(/^for \(;;\);/, "").split("\n").map(json).filter(Boolean);
  if (!lines.some((l) => l.data)) throw new Error(`Facebook: ${String(lines[0]?.errors?.[0]?.message ?? "sent an unexpected answer").slice(0, 160)}`);
  const found = [];
  lines.forEach((l) => collect(l.data, (o) => (o.__typename === "Story" && o.post_id ? parseStory(o) : null), found));
  const info = lines.map((l) => l.data?.page_info ?? l.data?.node?.timeline_list_feed_units?.page_info).find(Boolean);
  return { items: unique(found, now), after: info?.has_next_page && typeof info.end_cursor === "string" ? info.end_cursor : null };
}

/** The answers and posts a Quora profile page carries, as JSON strings its scripts push. */
export function quoraPageItems(html, now = Date.now()) {
  const found = [];
  for (const [, literal] of html.matchAll(/\.push\(("(?:[^"\\]|\\.)*")\)/g)) {
    collect(json(json(literal)), (o) => (typeof o.url === "string" && typeof o.content === "string" ? parseEntry(o) : null), found);
  }
  return unique(found, now);
}
