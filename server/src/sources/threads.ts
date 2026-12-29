import { clip } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";
import { INTERESTS, rotation, stepOf, topicAt } from "./interests.js";
import { spaced } from "./spaced.js";

/**
 * Threads' own pages, signed out: the home page and its search embed their posts as JSON when asked the way a browser
 * navigates. Unofficial; no paging inside a page, so deeper pages search one interest after another.
 */
const HOST = "https://www.threads.com";
const PAGE_MAX_BYTES = 5 * 1024 * 1024;
// without these Threads answers an empty shell
const BROWSER = { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "none" };
const TOPICS_PER_REFRESH = 2;

interface Media {
  image_versions2?: { candidates?: { url?: string }[] } | null;
  video_versions?: { url?: string }[] | null;
}
interface Post extends Media {
  code?: string;
  caption?: { text?: string } | null;
  user?: { username?: string; profile_pic_url?: string; is_verified?: boolean } | null;
  taken_at?: number; // epoch seconds
  like_count?: number;
  carousel_media?: Media[] | null;
  text_post_app_info?: { direct_reply_count?: number } | null;
}

const https = (url: string | undefined) => (url?.startsWith("https://") ? url : undefined);

export function parseThreadsPost(p: Post): RawItem | null {
  const name = p.user?.username;
  const text = p.caption?.text?.trim();
  if (!name || !/^[\w.]+$/.test(name) || !p.code || !/^[\w-]+$/.test(p.code) || !text) return null;
  const media = p.carousel_media?.[0] ?? p;
  const video = https(media.video_versions?.[0]?.url);
  const url = `${HOST}/@${name}/post/${p.code}`;
  return rawItem("threads", {
    title: clip(text, 300),
    url,
    author: `@${name}`,
    avatar: https(p.user?.profile_pic_url),
    verified: p.user?.is_verified || undefined,
    description: clip(text),
    publishedAt: p.taken_at ? isoOrNull(p.taken_at * 1000) : null,
    discussionUrl: url,
    video: video ? { kind: "file", url: video } : null,
    thumbnail: https(media.image_versions2?.candidates?.[0]?.url) ?? null,
    metrics: { score: p.like_count, comments: p.text_post_app_info?.direct_reply_count },
  });
}

/** The first post of every thread in the page's JSON blocks. Throws when the page carries no post list at all (a login wall). */
export function parseThreadsPage(html: string): RawItem[] {
  const found = new Map<string, RawItem>();
  let listed = false;
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "searchResults" || key === "feedData") listed = true;
      if (key === "thread_items" && Array.isArray(child)) {
        const post = (child[0] as { post?: Post } | undefined)?.post;
        const item = post && parseThreadsPost(post);
        if (item) found.set(item.url, item);
      } else walk(child);
    }
  };
  for (const [, block] of html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)) {
    if (/thread_items|searchResults|feedData/.test(block!)) walk(JSON.parse(block!));
  }
  if (!listed) throw new Error("Threads sent no posts (it may be asking for a login)");
  return [...found.values()];
}

const queue = spaced(1500);
const read = async (path: string) => parseThreadsPage(await queue(() => fetchText(`${HOST}${path}`, 15_000, PAGE_MAX_BYTES, { headers: BROWSER })));
// signed out a search page has no next cursor, but each of the search's tabs brings other posts: they are its pages
const SEARCH_TABS: Record<string, string>[] = [{}, { serp_type: "default" }, { serp_type: "tags" }];
// the tabs above answer with best matches, often years old; this one has the newest posts
const RECENT_TAB = { serp_type: "default", filter: "recent" };
const searchPath = (query: string, tab = SEARCH_TABS[0]!) => `/search?${new URLSearchParams({ q: query, ...tab })}`;
const nextTopics = rotation(INTERESTS.length, TOPICS_PER_REFRESH);

/** cursor null (live refresh) = the home page plus the next interests; cursor n = the n-th interest. */
export async function fetchThreads(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const paths = cursor === null ? ["/", ...nextTopics().map((i) => searchPath(topicAt(i)))] : [searchPath(topicAt(step - 1))];
  const pages = await Promise.allSettled(paths.map(read));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  const failed = pages.find((p) => p.status === "rejected");
  if (items.length === 0 && failed) throw failed.reason;
  return { items, next: step < INTERESTS.length ? String(step + 1) : null };
}

export async function searchThreads(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  const tabs = sort === "latest" ? [RECENT_TAB] : SEARCH_TABS;
  return page < tabs.length ? read(searchPath(query, tabs[page])) : [];
}
