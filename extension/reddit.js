// Reddit web pages -> Active News NewsItem, and the addresses the worker reads: the reader's own home feed and Reddit's
// post search, as the web app loads them. Reddit refuses its .json listings (403), so the posts come from the HTML.

import { clip, scoreRaw } from "./util.js";
import { parseHTML } from "./vendor/x-signer.js";

export const WEB = "https://www.reddit.com";
const POST_ID_RE = /^t3_[a-z0-9]{1,16}$/;
const SEARCH_CURSOR_RE = /^[\w+/=-]{1,8000}$/; // Reddit's own opaque cursor
const FEEDS = "/svc/shreddit/feeds/";
const MORE_RE = /^\/svc\/shreddit\/feeds\/[\w-]{1,60}\?[\w%=&.~+-]{1,8000}$/; // a "load more" address on a feed page
const PICTURE_RE = /^https:\/\/(i|preview|external-preview)\.redd\.it\/(?!snoovatar)/;

/** `f:<distance>:<post id>` or `n:<load more address>` (newest first) as the feed address; null = the first page; undefined = refused. */
export function feedUrl(after, sort) {
  const params = new URLSearchParams({ feed: "for-you" });
  if (after === null || after === undefined) {
    if (sort === "latest") return `${WEB}/new/?feed=home`;
  } else {
    if (typeof after === "string" && after.startsWith("n:")) return MORE_RE.test(after.slice(2)) ? `${WEB}${after.slice(2)}` : undefined;
    const [, distance, id] = /^f:(\d{1,6}):(\w+)$/.exec(after) ?? [];
    if (!id || !POST_ID_RE.test(id)) return undefined;
    params.set("after", btoa(id));
    params.set("cursor", btoa(id));
    params.set("distance", distance);
  }
  return `${WEB}${FEEDS}interest-home-feed?${params}`;
}

// Reddit's own search orders; without one it answers by relevance
const SEARCH_SORTS = new Map([["latest", { sort: "new" }], ["rising", { sort: "hot" }], ["top", { sort: "top", t: "day" }], ["discussed", { sort: "comments" }]]);

/** `s:<cursor>` as the search address; null = the first page; undefined = refused. */
export function searchUrl(query, sort, after) {
  const params = new URLSearchParams({ q: query, type: "posts", ...SEARCH_SORTS.get(sort) });
  if (after === null || after === undefined) return `${WEB}/search/?${params}`;
  if (typeof after !== "string" || !after.startsWith("s:") || !SEARCH_CURSOR_RE.test(after.slice(2))) return undefined;
  params.set("cursor", after.slice(2));
  return `${WEB}/svc/shreddit/search/?${params}`;
}

export const isLoggedIn = (html) => /\buser-logged-in="true"/.test(html);
/** Reddit's "Prove your humanity" page answers 200. */
export const isSecurityCheck = (html) => /<title>[^<]*Prove your humanity/i.test(html);

// ---- parsing ----

const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const picture = (el) => [...el.querySelectorAll("img, faceplate-img")].map((i) => i.getAttribute("src") ?? "").find((src) => PICTURE_RE.test(src)) ?? null;

// the community's (or a profile's) icon on the card, Reddit's picture for a post
const ICON_RE = /^https:\/\/(styles|b\.thumbs|a\.thumbs|www)\.(redditmedia|redditstatic)\.com\/.*(communityIcon|profileIcon|avatar)/;
const icon = (el) => [el.getAttribute("icon"), ...[...el.querySelectorAll("img, faceplate-img")].map((i) => i.getAttribute("src"))].find((src) => ICON_RE.test(src ?? "")) ?? null;

function isoTime(value) {
  const ms = Date.parse((value ?? "").replace(/\+0000$/, "Z"));
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function json(value) {
  try {
    return JSON.parse(value ?? "null");
  } catch {
    return null;
  }
}

/** Reddit's own link to a post; null for anything that is not one. */
function postUrl(path) {
  return /^\/(r|user)\/[^/]+\/comments\//.test(path ?? "") ? `${WEB}${path}` : null;
}

function videoOf(post, href) {
  const youtube = /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(href ?? "")?.[1];
  if (youtube) return { kind: "youtube", id: youtube };
  const media = json(post.querySelector("[packaged-media-json]")?.getAttribute("packaged-media-json")); // with sound; the largest is last
  const url = media?.playbackMp4s?.permutations?.at(-1)?.source?.url;
  return typeof url === "string" && url.startsWith("https://packaged-media.redd.it/") ? { kind: "file", url } : null;
}

function story({ title, link, permalink, author, avatar, description, publishedAt, video, thumbnail, score, comments }) {
  const metrics = {};
  if (score) metrics.score = score;
  if (comments) metrics.comments = comments;
  return { platform: "reddit", title: clip(title, 300), url: link ?? permalink, author, ...(avatar && { avatar }), description: clip(description), publishedAt, discussionUrl: permalink, video, thumbnail, metrics };
}

/** One feed card; null for adult, promoted and removed posts. */
function parsePost(post) {
  const attr = (name) => post.getAttribute(name);
  const permalink = postUrl(attr("permalink"));
  const title = attr("post-title");
  if (!permalink || !title || post.hasAttribute("nsfw") || post.hasAttribute("promoted") || /^\[\s*(removed|deleted)/i.test(title)) return null;
  const href = attr("content-href");
  const video = videoOf(post, href);
  return story({
    title,
    link: attr("post-type") === "link" && /^https:\/\//.test(href ?? "") ? href : null,
    permalink,
    author: `${attr("subreddit-prefixed-name") ?? ""} · u/${attr("author") ?? ""}`,
    avatar: icon(post),
    description: text(post.querySelector('[slot="text-body"]')),
    publishedAt: isoTime(attr("created-timestamp")),
    video,
    thumbnail: video?.kind === "youtube" ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : picture(post),
    score: Number(attr("score")),
    comments: Number(attr("comment-count")),
  });
}

/** One search result; null for adult posts. */
function parseResult(unit) {
  const link = unit.querySelector('a[data-testid="post-title"]');
  const about = json(unit.querySelector("[data-faceplate-tracking-context]")?.getAttribute("data-faceplate-tracking-context"));
  const permalink = postUrl(link?.getAttribute("href"));
  const title = about?.post?.title ?? link?.getAttribute("aria-label");
  if (!permalink || !title || about?.post?.nsfw || about?.subreddit?.nsfw) return null;
  const [score, comments] = [...unit.querySelectorAll('[data-testid="search-counter-row"] faceplate-number')].map((n) => Number(n.getAttribute("number")));
  return story({
    title,
    link: null,
    permalink,
    author: about?.subreddit?.name ? `r/${about.subreddit.name}` : "",
    avatar: icon(unit),
    description: about?.search?.snippet ?? "",
    publishedAt: isoTime(unit.querySelector("faceplate-timeago")?.getAttribute("ts")),
    video: null,
    thumbnail: picture(unit),
    score,
    comments,
  });
}

function unique(posts) {
  const seen = new Set();
  return posts.filter((p) => p !== null && !seen.has(p.url) && seen.add(p.url));
}

/** The page's own "load more" address, or null on the last page. */
const moreAddress = (document, path) => [...document.querySelectorAll("faceplate-partial[src]")].map((p) => p.getAttribute("src")).find((s) => s.startsWith(path)) ?? null;
const paramsOf = (address) => (address ? new URL(address, WEB).searchParams : null);

/** Base64 text; "" when it is something else: the page's posts are good without its cursor. */
function decoded(value) {
  try {
    return atob(value ?? "");
  } catch {
    return "";
  }
}

/** A page of the home feed as NewsItems plus the next cursor. */
export function feedItems(html, sort, now = Date.now()) {
  const { document } = parseHTML(html);
  const address = moreAddress(document, FEEDS);
  const more = paramsOf(address);
  const id = decoded(more?.get("after"));
  const next = sort === "latest" ? (MORE_RE.test(address ?? "") ? `n:${address}` : null) : POST_ID_RE.test(id) ? `f:${Number(more.get("distance")) || 0}:${id}` : null;
  return { items: scoreRaw(unique([...document.querySelectorAll("shreddit-post")].map(parsePost)), now), next };
}

/** A page of search results as NewsItems plus the next cursor. */
export function searchItems(html, now = Date.now()) {
  const { document } = parseHTML(html);
  const cursor = paramsOf(moreAddress(document, "/svc/shreddit/search/"))?.get("cursor") ?? "";
  const units = document.querySelectorAll('[data-testid="search-post-with-content-preview"], [data-testid="search-post-unit"]');
  const items = scoreRaw(unique([...units].map(parseResult)), now);
  return { items, next: units.length > 0 && SEARCH_CURSOR_RE.test(cursor) ? `s:${cursor}` : null };
}
