import { Innertube, Log, type Types } from "youtubei.js";

import { config } from "../config.js";
import { clip, epochIso, videoFor, youtubeThumb } from "../media.js";
import type { Page, RawItem, Sort } from "../types.js";
import { runCli } from "./http.js";
import { INTERESTS, rotation } from "./interests.js";
import { QueryPager, type CursorPage } from "./pager.js";

type SearchFilters = Types.SearchFilters;
type UploadDate = NonNullable<SearchFilters["upload_date"]>;

const HOT: SearchFilters = { type: "video", upload_date: "today", prioritize: "popularity" }; // uploaded today, most watched
const LATEST: SearchFilters = { type: "video", upload_date: "today", prioritize: "relevance" };
const SHORTS: SearchFilters = { type: "shorts" }; // YouTube returns ordinary videos if a date filter is added
const ANY_TIME: SearchFilters = { type: "video" }; // search like YouTube itself: relevance, any upload date
const FEED_TTL_MS = 60 * 60_000; // keep deep feed positions an hour, so scrolling never restarts a stream
const REFRESH_STREAMS = 4; // streams re-read per live refresh, taking turns
// newest-first search: YouTube has no upload-date sort any more, so read narrow upload windows first
export const LATEST_WINDOWS: readonly UploadDate[] = ["today", "week", "month", "year", "all"];
const DAY_MS = 86_400_000;
const WINDOW_SPAN_MS = [DAY_MS, 7 * DAY_MS, 30 * DAY_MS, 365 * DAY_MS]; // how far back each window (but "all") reaches
const WINDOW_PAGES = 5; // YouTube pages read per upload window (~100 videos); YouTube orders by relevance inside one
const REGION = "US"; // results still lean toward the caller's IP region
const LANGUAGE = "en";
const PAGE_SIZE = 20; // yt-dlp fallback only
const YTDLP_TIMEOUT_MS = 90_000;
const RELATIVE_RE = /(\d+)\s*(second|minute|hour|day|week|month|year|[smhdwy])s?\b/i;
const UNIT_MS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, y: 31536e6, mo: 2592e6 };

Log.setLevel(Log.Level.ERROR); // the library warns about every unknown renderer

interface YtEntry {
  id?: string;
  url?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  description?: string;
  view_count?: number;
  published?: string | null; // relative, e.g. "3 hours ago"
  timestamp?: number | null; // epoch seconds, from yt-dlp
}

/** "3 hours ago" / "Streamed 2y ago" -> ISO time; null when unknown. */
export function relativeToIso(text: string | null | undefined, now = Date.now()): string | null {
  const m = RELATIVE_RE.exec(text ?? "");
  if (!m) return null;
  const unit = m[2]!.toLowerCase();
  const key = unit.startsWith("mo") ? "mo" : unit.startsWith("mi") ? "m" : unit[0]!;
  return new Date(now - Number(m[1]) * UNIT_MS[key]!).toISOString();
}

export function parseEntry(e: YtEntry): RawItem | null {
  const url = e.url ?? (e.id ? `https://www.youtube.com/watch?v=${e.id}` : null);
  const video = url ? videoFor(url) : null;
  if (!url || !e.title || !video) return null;
  return {
    platform: "youtube",
    title: e.title,
    url,
    author: e.channel ?? e.uploader ?? "",
    description: clip(e.description),
    publishedAt: e.timestamp ? epochIso(e.timestamp) : relativeToIso(e.published),
    discussionUrl: null,
    video,
    thumbnail: youtubeThumb(video),
    metrics: { views: e.view_count ?? 0 },
  };
}

// ---- youtubei.js (YouTube's own web API, continuation-token paging) ----

interface YtVideo {
  id?: string;
  title?: { toString(): string };
  author?: { name?: string };
  view_count?: { toString(): string };
  published?: { toString(): string };
  description_snippet?: { toString(): string };
  // Shorts come in their own shape (ShortsLockupView): no id or author; views and age only in the spoken label
  accessibility_text?: string;
  overlay_metadata?: { primary_text?: { toString(): string } };
  on_tap_endpoint?: { metadata?: { url?: string } };
}

const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9 };

interface YtSearch {
  videos: YtVideo[];
  has_continuation: boolean;
  getContinuation(): Promise<YtSearch>;
}

let client: Promise<Innertube> | null = null;
export function innertube(): Promise<Innertube> {
  client ??= Innertube.create({ lang: LANGUAGE, location: REGION, retrieve_player: false }).catch((err) => {
    client = null; // retry on the next call
    throw err;
  });
  return client;
}

const digits = (text: string | undefined) => Number((text ?? "").replace(/[^\d]/g, "")) || 0;

export function videoToEntry(v: YtVideo): YtEntry {
  const short = v.on_tap_endpoint?.metadata?.url;
  if (short?.startsWith("/shorts/")) {
    // anchored to the end: a title may itself say "1 million views"
    const [, count = "0", scale = "", age] = /([\d.,]+) (thousand |million |billion )?views?(?:, ([^,]+ ago))? - play Short$/.exec(v.accessibility_text ?? "") ?? [];
    return {
      url: `https://www.youtube.com${short}`,
      title: v.overlay_metadata?.primary_text?.toString(),
      view_count: Math.round(Number(count.replace(/,/g, "")) * (SCALE[scale.trim()] ?? 1)),
      published: age,
    };
  }
  return {
    id: v.id,
    title: v.title?.toString(),
    channel: v.author?.name,
    description: v.description_snippet?.toString(),
    view_count: digits(v.view_count?.toString()),
    published: v.published?.toString() ?? null,
  };
}

/** One video per channel and title, hashtags ignored: some channels post the same live stream many times ("GTA 5 LIVE #gta5 ..."). */
export function dropRepeats(items: readonly RawItem[]): RawItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const key = `${i.author}\u0000${i.title.replace(/#\S+/g, "").replace(/\s+/g, " ").trim().toLowerCase()}`;
    return seen.has(key) ? false : Boolean(seen.add(key));
  });
}

async function searchPage(query: string, filters: SearchFilters, cursor: YtSearch | undefined): Promise<CursorPage<YtSearch>> {
  const result = cursor ? await cursor.getContinuation() : ((await (await innertube()).search(query, filters)) as unknown as YtSearch);
  const items = dropRepeats(result.videos.map(videoToEntry).map(parseEntry).filter((i): i is RawItem => i !== null));
  return { items, next: result.has_continuation ? result : null };
}

// ---- yt-dlp fallback (slower: re-reads every earlier page) ----

// YouTube's own search filters: "hot" = today's most watched, "any" = no filter, the others = videos of one upload window
const YTDLP_FILTER: Record<"hot" | "any" | UploadDate, string> = { hot: "CAMSBAgCEAE%253D", any: "", today: "EgQIAhAB", week: "EgQIAxAB", month: "EgQIBBAB", year: "EgQIBRAB", all: "EgIQAQ%253D%253D" };

/** YouTube's web API refused or failed: said in the log, since the slower fallback below hides it from the reader. */
const noteFallback = (err: unknown) => console.error(`[youtube] web API failed, using yt-dlp: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`);

async function ytDlpSearch(query: string, page: number, filter: keyof typeof YTDLP_FILTER): Promise<RawItem[]> {
  const sp = YTDLP_FILTER[filter] ? `&sp=${YTDLP_FILTER[filter]}` : "";
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}${sp}&hl=${LANGUAGE}&gl=${REGION}`;
  const start = page * PAGE_SIZE + 1;
  const out = await runCli(
    config.ytDlpBin,
    ["--flat-playlist", "--dump-single-json", "--no-warnings", "--extractor-args", "youtubetab:approximate_date", "--playlist-start", String(start), "--playlist-end", String(start + PAGE_SIZE - 1), url],
    YTDLP_TIMEOUT_MS,
  );
  const entries = (JSON.parse(out) as { entries?: YtEntry[] }).entries ?? [];
  return entries.map(parseEntry).filter((i): i is RawItem => i !== null);
}

// ---- feed and search ----

/** The feed alternates a "hot today" and a "latest today" stream per interest. */
const STREAMS = INTERESTS.flatMap((i) => [
  { key: `hot:${i.query}`, query: i.query, filters: HOT },
  { key: `latest:${i.query}`, query: i.query, filters: LATEST },
  { key: `shorts:${i.query}`, query: i.query, filters: SHORTS },
]);
const feedPager = new QueryPager<YtSearch>(undefined, FEED_TTL_MS);
const searchPager = new QueryPager<YtSearch>();
const nextRefresh = rotation(STREAMS.length, REFRESH_STREAMS);

/** A Shorts search also lists ordinary videos of any age: its stream keeps the Shorts only. */
async function streamPage(stream: (typeof STREAMS)[number], depth: number): Promise<RawItem[]> {
  const items = await readStream(stream, depth);
  return stream.filters === SHORTS ? items.filter((i) => i.url.includes("/shorts/")) : items;
}

async function readStream(stream: (typeof STREAMS)[number], depth: number): Promise<RawItem[]> {
  try {
    const items = await feedPager.page(stream.key, depth, (c) => searchPage(stream.query, stream.filters, c));
    if (items.length > 0 || depth > 0) return items;
    client = null; // an empty first page means a stale session (seen after the machine slept): start a new one
  } catch (err) {
    noteFallback(err);
  }
  return ytDlpSearch(stream.query, depth, "hot");
}

/**
 * cursor null (live refresh) = the newest page of the next few streams in turn.
 * cursor = step n -> stream n % streams at depth floor(n / streams). Never runs out.
 */
export async function fetchYouTube(cursor: string | null): Promise<Page> {
  if (cursor === null) {
    const pages = await Promise.allSettled(nextRefresh().map((i) => streamPage(STREAMS[i]!, 0)));
    const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
    if (items.length === 0) throw (pages.find((p) => p.status === "rejected") as PromiseRejectedResult | undefined)?.reason ?? new Error("YouTube returned no videos");
    return { items, next: "0" };
  }
  const step = Number(cursor) || 0;
  return { items: await streamPage(STREAMS[step % STREAMS.length]!, Math.floor(step / STREAMS.length)), next: String(step + 1) };
}

/** Newest-first cursor: the upload window being read, YouTube's continuation inside it, and when the search began. */
interface LatestCursor {
  window: number;
  search?: YtSearch;
  start: number;
}

/** Each window is read whole (up to WINDOW_PAGES) in one page; only the last, "any time", continues page by page. */
export function nextWindow(c: LatestCursor, continuation: YtSearch | null): LatestCursor | null {
  const last = c.window === LATEST_WINDOWS.length - 1;
  if (last) return continuation ? { ...c, search: continuation } : null;
  return { window: c.window + 1, start: c.start };
}

/** Uploads newer than this belong to an earlier window (read there, or past its page cap). */
export function windowNewest(c: LatestCursor): number {
  return c.window === 0 ? Infinity : c.start - WINDOW_SPAN_MS[c.window - 1]!;
}

const latestPager = new QueryPager<LatestCursor>();

// the pills about now search today's uploads, by views or by match; the others videos of any date
const TODAY: Partial<Record<Sort, { filters: SearchFilters; ytDlp: keyof typeof YTDLP_FILTER }>> = { top: { filters: HOT, ytDlp: "hot" }, rising: { filters: LATEST, ytDlp: "today" } };

/**
 * YouTube cannot sort by upload date, only filter by window, ordered by relevance inside it. Reading a whole
 * window per page (and dropping uploads of the windows before it) keeps every page older than the last.
 */
async function latestPage(query: string, cursor: LatestCursor | undefined): Promise<CursorPage<LatestCursor>> {
  const c = cursor ?? { window: 0, start: Date.now() };
  const filters: SearchFilters = { type: "video", upload_date: LATEST_WINDOWS[c.window] };
  const reads = c.window === LATEST_WINDOWS.length - 1 ? 1 : WINDOW_PAGES;
  const items: RawItem[] = [];
  let search = c.search;
  for (let i = 0; i < reads; i += 1) {
    const page = await searchPage(query, filters, search);
    items.push(...page.items);
    search = page.next ?? undefined;
    if (!search) break;
  }
  const newest = windowNewest(c);
  return {
    items: dropRepeats(items.filter((i) => !i.publishedAt || Date.parse(i.publishedAt) <= newest)),
    next: nextWindow(c, search ?? null),
  };
}

/** latestPage through yt-dlp: page n reads upload window n, and past the last window its next results. */
async function ytDlpLatest(query: string, page: number): Promise<RawItem[]> {
  const window = Math.min(page, LATEST_WINDOWS.length - 1);
  const newest = windowNewest({ window, start: Date.now() });
  const items = await ytDlpSearch(query, page - window, LATEST_WINDOWS[window]!);
  return dropRepeats(items.filter((i) => !i.publishedAt || Date.parse(i.publishedAt) <= newest));
}

/**
 * Hot, Top today and Rising: every page YouTube's own search returns, continued with its continuation token; no page cap.
 * Latest: today's uploads first, then this week, month, year and any time.
 */
export async function searchYouTube(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  const { filters, ytDlp } = TODAY[sort] ?? { filters: ANY_TIME, ytDlp: "any" as const };
  try {
    return sort === "latest"
      ? await latestPager.page(query, page, (c) => latestPage(query, c))
      : await searchPager.page(`${sort}\u0000${query}`, page, (c) => searchPage(query, filters, c));
  } catch (err) {
    noteFallback(err);
    return sort === "latest" ? ytDlpLatest(query, page) : ytDlpSearch(query, page, ytDlp);
  }
}
