import { config } from "../config.js";
import type { RawItem } from "../types.js";
import { clip } from "../media.js";
import { dropOrder, keywords } from "../feed.js";
import type { RedditPostData } from "./reddit.js";

const RUN_URL = "https://api.monid.ai/v1/run";
const TIMEOUT_MS = 90_000; // its free Reddit search takes 25-60s
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
// monid's free tier: 50 calls/hour and 200/day per workspace; stay under both, and keep half of each hour for searches
const HOUR_BUDGET = 45;
const DAY_BUDGET = 190;
const FEED_HOUR_BUDGET = 20;

/** MONID_API_KEY holds one key or several, comma-separated: used one at a time, in order. */
const keys = (): string[] => config.monidApiKey.split(",").map((k) => k.trim()).filter(Boolean);
export const hasMonid = (): boolean => keys().length > 0;

type Use = "feed" | "search";
interface KeyState {
  calls: { at: number; use: Use }[];
  restUntil: number; // after monid's own 429 (its count survives our restarts)
}
const states = new Map<string, KeyState>();
const REST_MS = 15 * 60_000;

const stateOf = (key: string): KeyState => {
  let state = states.get(key);
  if (!state) states.set(key, (state = { calls: [], restUntil: 0 }));
  return state;
};

/** Why a call on this key would go over the free limits, or null when there is room. */
function overLimit(state: KeyState, use: Use, now: number): string | null {
  const { calls } = state;
  while (calls.length > 0 && now - calls[0]!.at > DAY_MS) calls.shift();
  const lastHour = calls.filter((c) => now - c.at < HOUR_MS);
  if (now < state.restUntil) return "monid: free limit reached, resting 15 min";
  if (calls.length >= DAY_BUDGET) return "monid: free daily limit reached, back after midnight UTC";
  if (lastHour.length >= HOUR_BUDGET) return "monid: free hourly limit reached";
  if (use === "feed" && lastHour.filter((c) => c.use === "feed").length >= FEED_HOUR_BUDGET) return "monid: feed share of the hourly limit used, searches keep the rest";
  return null;
}

/** The first key, in order, with room for this call; the next one takes over only once it is full. */
function keyWithRoom(use: Use, now: number): { key: string | null; why: string } {
  let why = "monid: no MONID_API_KEY";
  for (const key of keys()) {
    const over = overLimit(stateOf(key), use, now);
    if (!over) return { key, why: "" };
    why = keys().length > 1 ? over.replace("monid:", "monid (every key):") : over;
  }
  return { key: null, why };
}

export const monidHasRoom = (use: Use, now = Date.now()): boolean => keyWithRoom(use, now).key !== null;

/** Count a call against the first key with room and return that key, or throw when every key is full. */
export function spend(use: Use, now = Date.now()): string {
  const { key, why } = keyWithRoom(use, now);
  if (!key) throw new Error(why);
  stateOf(key).calls.push({ at: now, use });
  return key;
}

export function resetMonidBudget(): void {
  states.clear();
}

/** Run one of monid's free endpoints; null when it has nothing (404). Keys are tried one after another. */
async function run<T>(endpoint: string, body: Record<string, unknown>, use: Use): Promise<T | null> {
  for (;;) {
    const key = spend(use); // throws once every key is full
    const resp = await fetch(RUN_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "sft", endpoint, input: { body } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (resp.status === 404) return null; // no match, private or unknown account
    if (resp.status === 429) {
      stateOf(key).restUntil = Date.now() + REST_MS; // this key rests; the loop moves on to the next
      continue;
    }
    if (!resp.ok) throw new Error(`monid HTTP ${resp.status}`);
    return ((await resp.json()) as { output?: T }).output ?? null;
  }
}

// ---- Reddit ----

interface MonidPost {
  id: string;
  url: string;
  title: string;
  subreddit?: string;
  author?: { handle?: string | null } | null;
  text?: string | null;
  likes?: number | null;
  comments?: number | null;
  postedAt?: string | null;
  thumbnailUrl?: string | null;
}

/** Up to 10 Reddit posts with every word of the query, from monid's free tier. */
const FEW_POSTS = 5;

/**
 * monid matches posts with every word: a question ("how to make anime website") that finds few posts also asks
 * without its weakest word, and the closer matches come first.
 */
export async function monidRedditSearch(query: string, latest: boolean): Promise<RedditPostData[]> {
  const words = dropOrder(keywords(query));
  const tries = words.length > 2 ? [words, words.slice(0, -1)] : [words.length > 0 ? words : [query]];
  const posts = new Map<string, MonidPost>();
  for (const w of tries) {
    if (posts.size >= FEW_POSTS) break;
    const out = await run<{ posts?: MonidPost[] }>("/free/reddit/search", { query: w.join(" "), limit: 10, postedWithin: latest ? "this-week" : "all-time" }, "search");
    for (const p of out?.posts ?? []) if (!posts.has(p.url)) posts.set(p.url, p);
  }
  return [...posts.values()].map(toRedditPost);
}

export function toRedditPost(p: MonidPost): RedditPostData {
  const permalink = new URL(p.url).pathname;
  return {
    title: p.title,
    permalink,
    url: p.url,
    author: p.author?.handle ?? undefined,
    selftext: p.text ?? undefined,
    score: p.likes ?? undefined,
    num_comments: p.comments ?? undefined,
    created_utc: p.postedAt ? Date.parse(p.postedAt) / 1000 : undefined,
    subreddit: p.subreddit,
    preview: p.thumbnailUrl ? { images: [{ source: { url: p.thumbnailUrl } }] } : undefined,
  };
}

// ---- Instagram ----

export interface MonidReel {
  url: string;
  author?: { handle?: string | null; displayName?: string | null } | null;
  text?: string | null;
  likes?: number | null;
  comments?: number | null;
  views?: number | null;
  postedAt?: string | null;
  thumbnailUrl?: string | null;
}

/** An account's reels, newest first, 12 a page, without an Instagram login; `cursor` goes further back. */
export async function monidInstagramReels(handle: string, cursor: string | null, use: Use): Promise<{ items: RawItem[]; next: string | null }> {
  const out = await run<{ reels?: MonidReel[]; nextCursor?: string | null }>("/free/instagram/reels", { handle, limit: 12, ...(cursor ? { cursor } : {}) }, use);
  return { items: (out?.reels ?? []).map(toInstagramItem), next: out?.nextCursor ?? null };
}

export function toInstagramItem(r: MonidReel): RawItem {
  const handle = r.author?.handle ?? "";
  const caption = (r.text ?? "").trim();
  const title = clip(caption, 140) || (handle ? `@${handle} on Instagram` : "Instagram reel");
  const metrics: RawItem["metrics"] = {};
  if (r.likes) metrics.score = r.likes;
  if (r.comments) metrics.comments = r.comments;
  if (r.views) metrics.views = r.views;
  return {
    platform: "instagram",
    title,
    url: r.url,
    author: handle ? `@${handle}` : "",
    description: caption && caption !== title ? clip(caption) : "",
    publishedAt: r.postedAt ?? null,
    discussionUrl: null,
    video: null, // the reel plays on its own page; monid gives no video file
    thumbnail: r.thumbnailUrl ?? null,
    metrics,
  };
}
