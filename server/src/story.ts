import * as cheerio from "cheerio";

import { errorText } from "./errors.js";
import { decodeEntities, epochIso, youtubeId } from "./media.js";
import { remember } from "./search-cache.js";
import { chanGet } from "./sources/fourchan.js";
import { fetchJson, fetchPublicText } from "./sources/http.js";
import { innertube } from "./sources/youtube.js";
import type { Comment, NewsItem, Platform, Story } from "./types.js";

const MAX_COMMENTS = 300; // per story; a 4chan thread can hold 700+ posts
const MAX_DEPTH = 6;
const ARTICLE_TIMEOUT_MS = 10_000;
const ARTICLE_MAX_BYTES = 3 * 1024 * 1024;
const MIN_PARAGRAPH = 40; // shorter <p> are bylines, captions and buttons
const MAX_PARAGRAPHS = 80;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 200;

/** HTML from a post or comment as plain text, keeping its paragraph breaks. */
export function htmlText(html: string | null | undefined): string {
  return decodeEntities(
    (html ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>\s*/gi, "\n\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lemmy Markdown as plain text: links keep their words, emphasis and heading marks go. */
export function plainMarkdown(md: string | null | undefined): string {
  return (md ?? "")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)([^*_\n]*?\S)\2(?=[\s).,!?:;]|$)/g, "$1$3")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/&#x200B;/g, "")
    .trim();
}

/** Picture addresses from a platform's answer: https only, a handful at most. */
const pictures = (urls: readonly (string | null | undefined)[]) => urls.filter((u): u is string => typeof u === "string" && u.startsWith("https://")).slice(0, 10);

/** Keeps the first MAX_COMMENTS comments (depth first, the order they are shown in) and drops empty ones. */
export function capComments(comments: readonly Comment[]): Comment[] {
  let left = MAX_COMMENTS;
  const walk = (list: readonly Comment[], depth: number): Comment[] => {
    const out: Comment[] = [];
    for (const c of list) {
      if (left <= 0) break;
      if (!c.text.trim()) continue; // deleted or removed
      left -= 1;
      out.push({ ...c, replies: depth + 1 < MAX_DEPTH ? walk(c.replies, depth + 1) : [] });
    }
    return out;
  };
  return walk(comments, 0);
}

/** Flat comments that name their parent, as a tree in the order given. */
export function treeOf<T>(rows: readonly T[], key: (row: T) => string, parent: (row: T) => string | null, toComment: (row: T) => Omit<Comment, "replies">): Comment[] {
  const nodes = new Map(rows.map((r) => [key(r), { ...toComment(r), replies: [] as Comment[] }]));
  const roots: Comment[] = [];
  for (const r of rows) {
    const node = nodes.get(key(r))!;
    const up = parent(r);
    const into = up ? nodes.get(up) : undefined;
    (into ? into.replies : roots).push(node);
  }
  return roots;
}

/** The readable paragraphs of an article page, or null when it has too few to be the article (paywall, app shell). */
export function parseArticle(html: string): string[] | null {
  const $ = cheerio.load(html);
  $("script, style, noscript, nav, header, footer, aside, form, figure, button, [aria-hidden=true]").remove();
  const roots = $("article").toArray();
  const pick = roots.length
    ? roots.reduce((best, el) => ($(el).find("p").text().length > $(best).find("p").text().length ? el : best))
    : ($("main").get(0) ?? $("body").get(0));
  if (!pick) return null;
  const paragraphs = $(pick)
    .find("p, h2, h3, li")
    .toArray()
    .filter((el) => !$(el).parents("li").length) // a list item's own <p> would come twice
    .map((el) => ({ tag: el.tagName, text: $(el).text().replace(/\s+/g, " ").trim() }))
    .filter(({ tag, text }) => (tag === "p" ? text.length >= MIN_PARAGRAPH : text.length > 0 && text.length < 300))
    .map(({ tag, text }) => (tag === "h2" || tag === "h3" ? `## ${text}` : tag === "li" ? `• ${text}` : text));
  // headings and bullets alone are menus, not an article
  return paragraphs.filter((p) => !p.startsWith("## ") && !p.startsWith("• ")).length >= 2 ? paragraphs.slice(0, MAX_PARAGRAPHS) : null;
}

const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** Whether there is a page to read: the article itself, or what a post links to (not its own page, a video or a picture). */
export function linksOut(item: NewsItem): boolean {
  // these cards link straight to the page: there is no separate discussion address to tell it apart
  if (item.platform === "substack" || item.platform === "trends") return !item.video;
  if (item.platform === "news") return hostOf(item.url) !== "news.google.com"; // Google News links redirect through a script
  if (item.video || !item.discussionUrl || item.url === item.discussionUrl) return false;
  return !/\.(jpe?g|png|gif|webp|mp4|webm)(\?|$)/i.test(item.url) && !/(^|\.)(imgur\.com|youtube\.com|youtu\.be)$/.test(hostOf(item.url) ?? "");
}

async function article(url: string): Promise<string[] | null> {
  return parseArticle(await fetchPublicText(url, ARTICLE_TIMEOUT_MS, ARTICLE_MAX_BYTES));
}

interface Discussion {
  text?: string | null; // the post's full text, when the card only had the start of it
  comments: Comment[];
  replies?: string | null; // where to read the replies when they cannot be loaded here
  images?: string[];
}

interface HnNode {
  id: number;
  author: string | null;
  text: string | null;
  points: number | null;
  created_at_i: number;
  children: HnNode[];
}

async function hackernews(item: NewsItem): Promise<Discussion> {
  const id = new URL(item.discussionUrl ?? item.url).searchParams.get("id");
  if (!id || !/^\d+$/.test(id)) return { comments: [] };
  const root = await fetchJson<HnNode>(`https://hn.algolia.com/api/v1/items/${id}`);
  const map = (n: HnNode): Comment => ({ author: n.author ?? "", text: htmlText(n.text), publishedAt: epochIso(n.created_at_i), replies: n.children.map(map) });
  return { text: htmlText(root.text) || null, comments: root.children.map(map) };
}

interface BskyThread {
  post?: { embed?: { images?: { fullsize?: string }[]; media?: { images?: { fullsize?: string }[] } }; author?: { handle?: string; displayName?: string }; record?: { text?: string; createdAt?: string }; likeCount?: number };
  replies?: BskyThread[];
}

async function bluesky(item: NewsItem): Promise<Discussion> {
  const m = /\/profile\/([^/]+)\/post\/([\w]+)$/.exec(new URL(item.discussionUrl ?? item.url).pathname);
  if (!m) return { comments: [] };
  const uri = `at://${m[1]}/app.bsky.feed.post/${m[2]}`;
  const { thread } = await fetchJson<{ thread: BskyThread }>(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?${new URLSearchParams({ uri, depth: "6" })}`);
  const map = (t: BskyThread): Comment => ({
    author: t.post?.author?.displayName || t.post?.author?.handle || "",
    text: t.post?.record?.text ?? "", // a blocked or deleted reply has no post
    publishedAt: t.post?.record?.createdAt ?? null,
    score: t.post?.likeCount,
    replies: (t.replies ?? []).map(map),
  });
  const embed = thread.post?.embed;
  const images = pictures((embed?.images ?? embed?.media?.images ?? []).map((i) => i.fullsize));
  return { text: thread.post?.record?.text ?? null, comments: (thread.replies ?? []).map(map), images };
}

interface MastoStatus {
  id: string;
  in_reply_to_id: string | null;
  content: string;
  created_at: string;
  favourites_count?: number;
  media_attachments?: { type: string; url?: string | null }[];
  account: { display_name?: string; acct?: string };
}

async function mastodon(item: NewsItem): Promise<Discussion> {
  const url = new URL(item.discussionUrl ?? item.url); // a post that shares a link has the link as its url
  const id = /\/(\d+)$/.exec(url.pathname)?.[1];
  if (!id) return { comments: [] };
  // the post lives on its own server: any of thousands, so it goes through the public-address check
  const get = async <T>(path: string) => JSON.parse(await fetchPublicText(`https://${url.host}/api/v1/statuses/${id}${path}`)) as T;
  const [status, context] = await Promise.all([get<MastoStatus>(""), get<{ descendants: MastoStatus[] }>("/context")]);
  const comments = treeOf(
    context.descendants,
    (s) => s.id,
    (s) => (s.in_reply_to_id === id ? null : s.in_reply_to_id),
    (s) => ({ author: s.account.display_name || s.account.acct || "", text: htmlText(s.content), publishedAt: s.created_at, score: s.favourites_count }),
  );
  return { text: htmlText(status.content) || null, comments, images: pictures((status.media_attachments ?? []).filter((m) => m.type === "image").map((m) => m.url)) };
}

interface LemmyComment {
  comment: { id: number; content: string; path: string; published: string; deleted: boolean; removed: boolean };
  creator: { name: string; display_name?: string | null };
  counts: { score: number };
}

async function lemmy(item: NewsItem): Promise<Discussion> {
  const id = /\/post\/(\d+)$/.exec(item.discussionUrl ?? "")?.[1];
  if (!id) return { comments: [] };
  const base = "https://lemmy.world/api/v3";
  const [post, list] = await Promise.all([
    fetchJson<{ post_view?: { post?: { body?: string | null } } }>(`${base}/post?id=${id}`).catch(() => null),
    fetchJson<{ comments: LemmyComment[] }>(`${base}/comment/list?${new URLSearchParams({ post_id: id, sort: "Top", limit: "50", max_depth: "6", type_: "All" })}`),
  ]);
  const comments = treeOf(
    list.comments,
    (c) => String(c.comment.id),
    (c) => c.comment.path.split(".").slice(-2, -1)[0]?.replace(/^0$/, "") || null, // "0.parent.self"
    (c) => ({
      author: c.creator.display_name || c.creator.name,
      text: c.comment.deleted || c.comment.removed ? "" : plainMarkdown(c.comment.content),
      publishedAt: c.comment.published,
      score: c.counts.score,
    }),
  );
  return { text: plainMarkdown(post?.post_view?.post?.body) || null, comments };
}

interface ChanPost {
  no: number;
  name?: string;
  com?: string;
  time: number;
}

async function fourchan(item: NewsItem): Promise<Discussion> {
  const m = /boards\.4chan\.org\/(\w+)\/thread\/(\d+)/.exec(item.url);
  if (!m) return { comments: [] };
  const { posts } = await chanGet<{ posts: ChanPost[] }>(`https://a.4cdn.org/${m[1]}/thread/${m[2]}.json`);
  const text = (p: ChanPost) => htmlText(p.com).replace(/>>\d+\s*/g, "").trim(); // reply links point at posts by number
  const [op, ...replies] = posts;
  return { text: op ? text(op) || null : null, comments: replies.map((p) => ({ author: p.name ?? "Anonymous", text: text(p), publishedAt: epochIso(p.time), replies: [] })) };
}

interface YtCommentThread {
  comment?: { author?: { name?: string }; content?: { toString(): string }; like_count?: string; published_time?: string };
}

async function youtube(item: NewsItem): Promise<Discussion> {
  const id = item.video?.kind === "youtube" ? item.video.id : youtubeId(item.url);
  if (!id) return { comments: [] };
  const yt = await innertube();
  const [info, threads] = await Promise.all([
    yt.getBasicInfo(id),
    yt
      .getComments(id)
      .then((c) => c.contents as unknown as YtCommentThread[])
      .catch(() => []), // comments turned off, or a video made for kids
  ]);
  const comments = threads.map((t) => ({
    author: t.comment?.author?.name ?? "",
    text: t.comment?.content?.toString() ?? "",
    publishedAt: null, // YouTube only says "12 hours ago"
    score: Number((t.comment?.like_count ?? "").replace(/[^\d]/g, "")) || undefined,
    replies: [],
  }));
  return { text: info.basic_info.short_description ?? null, comments };
}

interface DevComment {
  body_html: string;
  created_at: string;
  user: { name?: string; username?: string };
  children?: DevComment[];
}

export const devComment = (c: DevComment): Comment => ({ author: c.user.name || c.user.username || "", text: htmlText(c.body_html), publishedAt: c.created_at, replies: (c.children ?? []).map(devComment) });

async function devto(item: NewsItem): Promise<Discussion> {
  const path = new URL(item.discussionUrl ?? item.url).pathname;
  if (!/^\/[\w-]+\/[\w-]+$/.test(path)) return { comments: [] };
  const { id } = await fetchJson<{ id: number }>(`https://dev.to/api/articles${path}`);
  const rows = await fetchJson<DevComment[]>(`https://dev.to/api/comments?a_id=${id}`);
  return { comments: rows.map(devComment) };
}

interface SubstackComment {
  name?: string | null;
  body?: string | null;
  date?: string | null;
  reaction_count?: number;
  children?: SubstackComment[];
}

export const substackComment = (c: SubstackComment): Comment => ({ author: c.name ?? "", text: c.body ?? "", publishedAt: c.date ?? null, score: c.reaction_count, replies: (c.children ?? []).map(substackComment) });

async function substack(item: NewsItem): Promise<Discussion> {
  const url = new URL(item.url);
  const slug = /^\/p\/([\w-]+)$/.exec(url.pathname)?.[1];
  if (!slug) return { comments: [] };
  // a publication's own domain: the post names it, so it goes through the public-address check
  const get = async <T>(path: string) => JSON.parse(await fetchPublicText(`https://${url.host}/api/v1/${path}`)) as T;
  const { id } = await get<{ id: number }>(`posts/${slug}`);
  const { comments } = await get<{ comments: SubstackComment[] }>(`post/${Number(id)}/comments?all_comments=true&sort=best_first`);
  return { comments: comments.map(substackComment) };
}

const DISCUSSIONS: Partial<Record<Platform, (item: NewsItem) => Promise<Discussion>>> = { hackernews, bluesky, mastodon, lemmy, "4chan": fourchan, youtube, devto, substack };

/** These replies need a signed-in session: the server leaves them to the extension or the platform. */
const REPLIES_ELSEWHERE: Partial<Record<Platform, string>> = { x: "X", instagram: "Instagram", facebook: "Facebook", quora: "Quora", reddit: "Reddit", threads: "Threads" };

const cache = new Map<string, { at: number; story: Promise<Story> }>();

/** A story's full text, its linked article and its discussion, each part loaded as far as the platform allows. */
export function loadStory(item: NewsItem, now = Date.now()): Promise<Story> {
  const hit = cache.get(item.id);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.story;
  const story = buildStory(item);
  remember(cache, item.id, { at: now, story }, CACHE_MAX);
  story.catch(() => cache.delete(item.id));
  return story;
}


async function buildStory(item: NewsItem): Promise<Story> {
  const discuss = DISCUSSIONS[item.platform];
  const [discussion, paragraphs] = await Promise.allSettled([discuss ? discuss(item) : Promise.resolve(null), linksOut(item) ? article(item.url) : Promise.resolve(null)]);
  const found = discussion.status === "fulfilled" ? discussion.value : null;
  const elsewhere = REPLIES_ELSEWHERE[item.platform];
  return {
    item,
    text: found?.text?.trim() || null,
    article: paragraphs.status === "fulfilled" ? paragraphs.value : null,
    comments: capComments(found?.comments ?? []),
    images: found?.images,
    commentsError:
      discussion.status === "rejected"
        ? `Could not load the discussion: ${errorText(discussion.reason)}`
        : elsewhere
          ? `Replies on ${elsewhere} need a signed-in account, so they open there.`
          : null,
  };
}
