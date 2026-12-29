import type { RawItem } from "../types.js";
import { parseBskyPost } from "./bluesky.js";
import { articles, parseDevArticle } from "./devto.js";
import { parseSubstackPost } from "./feeds.js";
import { parseAlgoliaHit } from "./hackernews.js";
import { fetchJson, fetchPublicText } from "./http.js";
import { parseLemmyPost } from "./lemmy.js";
import { parseMastoStatus } from "./mastodon.js";
import { QueryPager, type CursorPage } from "./pager.js";

/** One account's (or community's, or publication's) own posts, newest first, from each platform's public API. */
export const PROFILE_PLATFORMS = ["bluesky", "mastodon", "devto", "hackernews", "lemmy", "substack"] as const;
export type ProfilePlatform = (typeof PROFILE_PLATFORMS)[number];

export interface Profile {
  name: string;
  avatar?: string;
  items: RawItem[];
  hasMore: boolean;
}

const PER_PAGE = 30;
const SUBSTACK_PAGE = 12; // its archive gives no more
const cursors = new QueryPager<string>();

type Parsed = RawItem | null;
const kept = (items: Parsed[]): RawItem[] => items.filter((i): i is RawItem => i !== null);

/** Who the post's link says wrote it; an error names what is missing. */
function need<T>(value: T | null | undefined, what: string): T {
  if (!value) throw new Error(`no ${what} in this post's link`);
  return value;
}

/** A page of a source that pages by cursor: the name and picture come from its posts. */
async function byCursor(key: string, page: number, read: (cursor: string | undefined) => Promise<CursorPage<string>>): Promise<Pick<Profile, "items" | "hasMore">> {
  let hasMore = false;
  const items = await cursors.page(key, page, async (cursor) => {
    const found = await read(cursor);
    hasMore = found.next !== null;
    return found;
  });
  return { items, hasMore };
}

async function bluesky(url: URL, page: number): Promise<Profile> {
  const actor = need(url.hostname === "bsky.app" ? /^\/profile\/([\w.:-]+)/.exec(url.pathname)?.[1] : null, "Bluesky account");
  const api = "https://public.api.bsky.app/xrpc";
  const who = await fetchJson<{ handle: string; displayName?: string; avatar?: string; labels?: { val: string }[] }>(`${api}/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`);
  const found = await byCursor(`bluesky\u0000${actor}`, page, async (cursor) => {
    const params = new URLSearchParams({ actor, limit: String(PER_PAGE), filter: "posts_no_replies", ...(cursor ? { cursor } : {}) });
    const data = await fetchJson<{ feed: { post: Parameters<typeof parseBskyPost>[0]; reason?: unknown }[]; cursor?: string }>(`${api}/app.bsky.feed.getAuthorFeed?${params}`);
    // a repost is another account's post
    return { items: kept(data.feed.filter((f) => !f.reason).map((f) => parseBskyPost(f.post))), next: data.cursor ?? null };
  });
  return { name: who.displayName || who.handle, avatar: who.avatar, ...found };
}

/** Asked of mastodon.social, which knows accounts of other servers by user@host: the post's host is never fetched. */
async function mastodon(url: URL, page: number): Promise<Profile> {
  const user = need(/^\/(?:users\/|@)([\w.-]+(?:@[\w.-]+)?)/.exec(url.pathname)?.[1], "Mastodon account");
  const acct = user.includes("@") || url.hostname === "mastodon.social" ? user : `${user}@${url.hostname}`;
  const api = "https://mastodon.social/api/v1/accounts";
  const who = await fetchJson<{ id: string; acct: string; display_name: string; avatar?: string }>(`${api}/lookup?acct=${encodeURIComponent(acct)}`);
  const found = await byCursor(`mastodon\u0000${who.id}`, page, async (cursor) => {
    const params = new URLSearchParams({ limit: String(PER_PAGE), exclude_replies: "true", exclude_reblogs: "true", ...(cursor ? { max_id: cursor } : {}) });
    const statuses = await fetchJson<Parameters<typeof parseMastoStatus>[0][]>(`${api}/${encodeURIComponent(who.id)}/statuses?${params}`);
    return { items: kept(statuses.map(parseMastoStatus)), next: statuses.at(-1)?.id ?? null };
  });
  return { name: who.display_name || who.acct, avatar: who.avatar, ...found };
}

async function devto(url: URL, page: number): Promise<Profile> {
  const path = need(url.hostname === "dev.to" ? /^\/([\w-]+)\/([\w-]+)/.exec(url.pathname) : null, "DEV article");
  // the link starts with the organisation for its posts: the article itself names the person
  const { user } = await fetchJson<{ user: { username: string; name: string; profile_image_90?: string } }>(`https://dev.to/api/articles/${path[1]}/${path[2]}`);
  const found = await articles(`?username=${encodeURIComponent(user.username)}&per_page=${PER_PAGE}&page=${page + 1}`);
  return { name: user.name || user.username, avatar: user.profile_image_90, items: kept(found.map(parseDevArticle)), hasMore: found.length === PER_PAGE };
}

async function hackernews(author: string, page: number): Promise<Profile> {
  const user = need(/^[\w-]{1,40}$/.exec(author)?.[0], "Hacker News user");
  const params = new URLSearchParams({ tags: `story,author_${user}`, hitsPerPage: String(PER_PAGE), page: String(page) });
  const data = await fetchJson<{ hits: Parameters<typeof parseAlgoliaHit>[0][]; nbPages: number }>(`https://hn.algolia.com/api/v1/search_by_date?${params}`);
  return { name: user, items: kept(data.hits.map(parseAlgoliaHit)), hasMore: page + 1 < data.nbPages };
}

/** A Lemmy story is named for its community: the page lists that community's posts. */
async function lemmy(url: URL, page: number): Promise<Profile> {
  const id = need(url.hostname === "lemmy.world" ? /^\/post\/(\d+)/.exec(url.pathname)?.[1] : null, "Lemmy post");
  const api = "https://lemmy.world/api/v3";
  const { community_view } = await fetchJson<{ community_view: { community: { id: number; name: string; icon?: string } } }>(`${api}/post?id=${id}`);
  const { community } = community_view;
  const { posts } = await fetchJson<{ posts: Parameters<typeof parseLemmyPost>[0][] }>(`${api}/post/list?community_id=${community.id}&sort=New&limit=${PER_PAGE}&page=${page + 1}`);
  return { name: `c/${community.name}`, avatar: community.icon, items: kept(posts.map(parseLemmyPost)), hasMore: posts.length === PER_PAGE };
}

/** The publication's archive. Its host comes from a link, so it goes through the guard for public addresses. */
async function substack(url: URL, author: string, page: number): Promise<Profile> {
  const found = await byCursor(`substack\u0000${url.hostname}`, page, async (cursor) => {
    const params = new URLSearchParams({ sort: "new", limit: String(SUBSTACK_PAGE), ...(cursor ? { cursor } : {}) });
    const data = JSON.parse(await fetchPublicText(`https://${url.hostname}/api/v1/archive?${params}`, 10_000, 5 * 1024 * 1024)) as { posts?: Parameters<typeof parseSubstackPost>[0][]; nextCursor?: string };
    if (!Array.isArray(data.posts)) throw new Error("this publication has no list of posts");
    return { items: kept(data.posts.map(parseSubstackPost)), next: data.nextCursor ?? null };
  });
  const own = found.items.find((i) => i.author === author) ?? found.items[0];
  return { name: own?.author || url.hostname, avatar: own?.avatar, ...found };
}

/** `url` is the post's own page (its discussion); `author` the name the post carries. */
export function loadProfile(platform: ProfilePlatform, url: string, author: string, page: number): Promise<Profile> {
  const at = new URL(url);
  switch (platform) {
    case "bluesky":
      return bluesky(at, page);
    case "mastodon":
      return mastodon(at, page);
    case "devto":
      return devto(at, page);
    case "hackernews":
      return hackernews(author, page);
    case "lemmy":
      return lemmy(at, page);
    case "substack":
      return substack(at, author, page);
  }
}
