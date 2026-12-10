import { config } from "../config.js";
import type { RedditPostData } from "./reddit.js";

const RUN_URL = "https://api.monid.ai/v1/run";
const TIMEOUT_MS = 90_000; // its free Reddit search takes 25-60s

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

export const hasMonid = (): boolean => Boolean(config.monidApiKey);

/** Up to 10 Reddit posts with every word of the query, from monid's free tier (50 calls/hour, 200/day). */
export async function monidRedditSearch(query: string, latest: boolean): Promise<RedditPostData[]> {
  const resp = await fetch(RUN_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.monidApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "sft",
      endpoint: "/free/reddit/search",
      input: { body: { query, limit: 10, postedWithin: latest ? "this-week" : "this-month" } },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (resp.status === 404) return []; // no match
  if (!resp.ok) throw new Error(`monid HTTP ${resp.status}`);
  const data = (await resp.json()) as { status?: string; output?: { posts?: MonidPost[] } };
  return (data.output?.posts ?? []).map(toRedditPost);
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
