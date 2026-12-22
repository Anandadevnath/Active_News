// Reddit web pages -> Active News NewsItem, and the addresses the worker reads: the reader's own home feed and Reddit's
// post search, as the web app loads them. Reddit refuses its .json listings (403), so the posts come from the HTML.

import { clip, scoreRaw } from "./util.js";
import { parseHTML } from "./vendor/x-signer.js";

export const WEB = "https://www.reddit.com";
const POST_ID_RE = /^t3_[a-z0-9]{1,16}$/;
const SEARCH_CURSOR_RE = /^[\w+/=-]{1,8000}$/; // Reddit's own opaque cursor
const PICTURE_RE = /^https:\/\/(i|preview|external-preview)\.redd\.it\/(?!snoovatar)/;

/** `f:<distance>:<post id>` as the feed address; null = the first page; undefined = refused. */
export function feedUrl(after) {
  const params = new URLSearchParams({ feed: "for-you" });
  if (after !== null && after !== undefined) {
    const [, distance, id] = /^f:(\d{1,6}):(\w+)$/.exec(after) ?? [];
    if (!id || !POST_ID_RE.test(id)) return undefined;
    params.set("after", btoa(id));
    params.set("cursor", btoa(id));
    params.set("distance", distance);
  }
  return `${WEB}/svc/shreddit/feeds/interest-home-feed?${params}`;
}

/** `s:<cursor>` as the search address; null = the first page; undefined = refused. */
export function searchUrl(query, sort, after) {
  const params = new URLSearchParams({ q: query, type: "posts" });
  if (sort === "latest") params.set("sort", "new");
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

function story({ title, link, permalink, author, description, publishedAt, video, thumbnail, score, comments }) {
  const metrics = {};
  if (score) metrics.score = score;
  if (comments) metrics.comments = comments;
  return { platform: "reddit", title: clip(title, 300), url: link ?? permalink, author, description: clip(description), publishedAt, discussionUrl: permalink, video, thumbnail, metrics };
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

/** The query of the page's own "load more" address, or null on the last page. */
function moreParams(document, path) {
  const src = [...document.querySelectorAll("faceplate-partial[src]")].map((p) => p.getAttribute("src")).find((s) => s.startsWith(path));
  return src ? new URL(src, WEB).searchParams : null;
}

/** A page of the home feed as NewsItems plus the next cursor. */
export function feedItems(html, now = Date.now()) {
  const { document } = parseHTML(html);
  const more = moreParams(document, "/svc/shreddit/feeds/");
  const id = /^[\w+/=]+$/.test(more?.get("after") ?? "") ? atob(more.get("after")) : "";
  return {
    items: scoreRaw(unique([...document.querySelectorAll("shreddit-post")].map(parsePost)), now),
    next: POST_ID_RE.test(id) ? `f:${Number(more.get("distance")) || 0}:${id}` : null,
  };
}

/** A page of search results as NewsItems plus the next cursor. */
export function searchItems(html, now = Date.now()) {
  const { document } = parseHTML(html);
  const cursor = moreParams(document, "/svc/shreddit/search/")?.get("cursor") ?? "";
  const units = document.querySelectorAll('[data-testid="search-post-with-content-preview"], [data-testid="search-post-unit"]');
  const items = scoreRaw(unique([...units].map(parseResult)), now);
  return { items, next: units.length > 0 && SEARCH_CURSOR_RE.test(cursor) ? `s:${cursor}` : null };
}
