import { config } from "../config.js";
import { clip, facebookVideo, findNumber, findVideoFile, videoFor, youtubeThumb } from "../media.js";
import type { Platform, RawItem } from "../types.js";
import { runCli } from "./http.js";
import { redditItemFromText } from "./reddit-text.js";

const REACH_TIMEOUT_MS = 120_000;

/** Agent Reach item shape (every channel prints the same fields). */
export interface ReachItem {
  title?: string | null;
  url?: string;
  author?: string | null;
  published_at?: string | null;
  text?: string | null;
  raw?: unknown;
}

/** What the OpenCLI site adapters add in `raw` (see docs/opencli/*.js). */
interface AdapterRaw {
  media_posters?: unknown;
  media_urls?: unknown;
  image?: unknown;
  page?: unknown; // facebook: the page/profile name the video was published under
  meta?: unknown; // facebook: the card's metadata tail ("Yesterday · 640 views", "Verified accountNov 3 · 11K views")
}

interface ReachOutput {
  ok: boolean;
  items?: ReachItem[];
  error?: { code?: string; message?: string } | null;
}

const SCORE_KEYS = ["score", "ups", "like_count", "likes", "favorite_count", "favorites"];
const COMMENT_KEYS = ["num_comments", "comments", "reply_count", "replies"];
const VIEW_KEYS = ["view_count", "views"];
const IMAGE_RE = /\.(jpe?g|png|webp)(\?|$)/i;

/** Preview image: Twitter's video poster, else the first attached image. */
/** Any date the platform gives (X sends "Thu Nov 26 14:47:26 +0000 2026") as ISO, or null. */
function isoDate(value: string | null | undefined): string | null {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function findPoster(raw: unknown): string | null {
  const r = (raw ?? {}) as AdapterRaw;
  // OpenCLI site adapters emit their preview as a single `image` column (Facebook's signed CDN link).
  if (typeof r.image === "string" && /^https:\/\/\S+$/.test(r.image) && (IMAGE_RE.test(r.image) || r.image.includes("fbcdn")))
    return r.image;
  const candidates = [r.media_posters, r.media_urls].flatMap((v) => (Array.isArray(v) ? v : []));
  return candidates.find((u): u is string => typeof u === "string" && u.startsWith("https://") && IMAGE_RE.test(u)) ?? null;
}

const FACEBOOK_VIEWS = /(\d+(?:[.,]\d+)?)\s*([KMB]?)\s*views/i;
const FACEBOOK_AGO = /(\d+)\s+(second|minute|hour|day|week)s?\s+ago/i;
const FACEBOOK_DATE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})(?:,\s*(\d{4}))?\b/;
const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const AGO_SECONDS: Record<string, number> = { second: 1, minute: 60, hour: 3_600, day: 86_400, week: 604_800 };
const VIEW_MULT: Record<string, number> = { "": 1, K: 1e3, M: 1e6, B: 1e9 };

/**
 * Facebook cards give no absolute timestamps — only a metadata tail like "5 hours ago · 3.9K views",
 * "Yesterday · 640 views", "Nov 3 · 11K views", "Jun 27, 2025 · 5M views" or just "Was live".
 * Views and whatever date the tail carries become the item's metrics and publish time.
 */
export function parseFacebookMeta(meta: string, now: number): { views?: number; publishedAt: string | null } {
  const tail = meta.replace(/Verified account/gi, " ");
  const views = FACEBOOK_VIEWS.exec(tail);
  const amount = views ? Number(views[1]?.replace(/,/g, "")) * (VIEW_MULT[views[2] ?? ""] ?? 1) : undefined;
  let publishedAt: string | null = null;
  const ago = FACEBOOK_AGO.exec(tail);
  const day = FACEBOOK_DATE.exec(tail);
  if (ago) publishedAt = new Date(now - Number(ago[1]) * (AGO_SECONDS[ago[2]!] ?? 0) * 1000).toISOString();
  else if (/Yesterday/i.test(tail)) publishedAt = new Date(now - 86_400_000).toISOString();
  else if (day) {
    const month = MONTHS[day[1]!] ?? 0;
    const year = day[3] ? Number(day[3]) : new Date(now).getFullYear();
    let at = new Date(year, month, Number(day[2]!), 12).getTime(); // midday, so timezone shifts cannot move the day
    if (!day[3] && at > now + 2 * 86_400_000) at = new Date(year - 1, month, Number(day[2]!), 12).getTime(); // "Dec 30" seen in January
    publishedAt = new Date(at).toISOString();
  }
  return { views: Number.isFinite(amount) && amount! > 0 ? Math.round(amount!) : undefined, publishedAt };
}

export function toRawItem(it: ReachItem & { url: string }, platform: Platform): RawItem {
  const text = it.text ?? "";
  if (platform === "reddit") {
    const post = redditItemFromText(it.url, it.title ?? "", text);
    if (post) return post;
    it = { ...it, title: (it.title ?? "").replace(/\s+:\s+r\/\w+$/, "") }; // web-search titles end in " : r/sub"
  }
  const raw = (it.raw ?? {}) as AdapterRaw;
  // The Facebook adapter puts the page name and a views/date tail in `raw.page` / `raw.meta`.
  const fb = platform === "facebook" ? parseFacebookMeta(typeof raw.meta === "string" ? raw.meta : "", Date.now()) : null;
  // Facebook video permalinks embed through facebook.com/plugins/video.php, not a direct file.
  const video =
    platform === "facebook" && facebookVideo(it.url)
      ? ({ kind: "facebook", url: it.url } as const)
      : videoFor(it.url, findVideoFile(it.raw));
  return {
    platform,
    title: it.title || clip(text, 140),
    url: it.url,
    author: it.author || (typeof raw.page === "string" ? raw.page : ""),
    description: it.title ? clip(text) : "",
    publishedAt: isoDate(it.published_at) ?? fb?.publishedAt ?? null,
    discussionUrl: null,
    video,
    thumbnail: youtubeThumb(video) ?? findPoster(raw),
    metrics: {
      score: findNumber(it.raw, SCORE_KEYS),
      comments: findNumber(it.raw, COMMENT_KEYS),
      views: findNumber(it.raw, VIEW_KEYS) ?? fb?.views,
    },
  };
}

export function parseReachOutput(stdout: string, platform: Platform): RawItem[] {
  const data = JSON.parse(stdout) as ReachOutput;
  if (!data.ok) {
    throw new Error(`${data.error?.code ?? "ERROR"}: ${data.error?.message ?? "unknown"}`);
  }
  return (data.items ?? [])
    .filter((it): it is ReachItem & { url: string } => Boolean(it.url))
    .map((it) => toRawItem(it, platform));
}

export async function runReach(platform: Platform, args: readonly string[]): Promise<RawItem[]> {
  return parseReachOutput(await runCli(config.agentReachBin, args, REACH_TIMEOUT_MS), platform);
}
