import { errorText } from "../errors.js";
import { containsPhrase, dropOrder, filterByQuery, foldAccents, keywords, smallWords, wordPattern } from "../feed.js";
import { clip, epochIso, stripHtml, videoFor, youtubeThumb } from "../media.js";
import { SearchCache } from "../search-cache.js";
import type { Page, RawItem, Sort } from "../types.js";
import { withArticleMeta } from "./article.js";
import { fetchJson } from "./http.js";
import { QueryPager, dayAgo } from "./pager.js";

const API = "https://hacker-news.firebaseio.com/v0";
// Every list HN publishes (polls have no list endpoint), so Ask/Show/Jobs/Polls reach the feed too.
const LISTS = ["topstories", "beststories", "newstories", "askstories", "showstories", "jobstories"];
const FRONT_PAGE = 30; // the live refresh reads the front page first, so the top stories stay the same
const SPECIAL_LISTS = ["askstories", "showstories", "jobstories"]; // newest items of each, on every refresh
const SPECIAL_PER_REFRESH = 10;
const NEWEST_PER_REFRESH = 60; // two screens of HN's own "new" page: Latest has them right after a start, with fresh votes every minute
const STORY_TYPES = new Set(["story", "job", "poll"]);
const ALGOLIA_TAGS = "(story,job,poll)"; // Algolia's OR syntax: jobs and polls are searchable too
const PAGE_SIZE = 30;
const IDS_TTL_MS = 5 * 60_000; // a reader scrolling on walks one and the same list; what is new comes with the live page
const SEARCH_PAGE_SIZE = 50;
const FEED_PREVIEW_MS = 5_000; // how long a feed page waits for its articles' pictures; the next refresh has the rest
const READER_PREVIEW_MS = 2_000; // a search or a new story shows by then, with or without them

interface HnItem {
  id: number;
  type?: string;
  title?: string;
  url?: string;
  by?: string;
  score?: number;
  descendants?: number;
  time?: number;
  text?: string;
}

interface AlgoliaHit {
  objectID: string;
  title?: string;
  url?: string | null;
  author?: string;
  points?: number | null;
  num_comments?: number | null;
  created_at_i?: number;
  story_text?: string | null;
  job_text?: string | null;
  _tags?: string[];
}

/** HN's item type from Algolia's tags, so jobs and polls keep their identity. */
function hitType(tags: readonly string[] | undefined): string {
  if (tags?.includes("job")) return "job";
  if (tags?.includes("poll")) return "poll";
  return "story";
}

export function parseHnItem(raw: HnItem | null): RawItem | null {
  if (!raw || !raw.title || !STORY_TYPES.has(raw.type ?? "story")) return null;
  const discussionUrl = `https://news.ycombinator.com/item?id=${raw.id}`;
  const url = raw.url ?? discussionUrl;
  const video = videoFor(url);
  return {
    platform: "hackernews",
    title: raw.title,
    url,
    author: raw.by ?? "",
    description: clip(stripHtml(raw.text)),
    publishedAt: epochIso(raw.time),
    discussionUrl,
    video,
    thumbnail: youtubeThumb(video),
    metrics: { score: raw.score ?? 0, comments: raw.descendants ?? 0 },
  };
}

export function parseAlgoliaHit(h: AlgoliaHit): RawItem | null {
  return parseHnItem({
    id: Number(h.objectID),
    type: hitType(h._tags),
    title: h.title,
    url: h.url ?? undefined,
    by: h.author,
    score: h.points ?? 0,
    descendants: h.num_comments ?? 0,
    time: h.created_at_i,
    text: h.story_text ?? h.job_text ?? undefined,
  });
}

/**
 * Every id HN lists, taken from the lists in turn (top, best, new, Ask, Show, Jobs) so deeper feed pages bring
 * every kind of post early instead of reaching the short lists only after ~35 pages of stories.
 */
async function allIds(): Promise<number[]> {
  const lists = await Promise.all(LISTS.map((l) => fetchJson<number[]>(`${API}/${l}.json`)));
  const seen = new Set<number>();
  const rounds = Math.max(0, ...lists.map((l) => l.length));
  const ids: number[] = [];
  for (let r = 0; r < rounds; r += 1) {
    for (const list of lists) {
      const id = list[r];
      if (id !== undefined && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids;
}

const idCache = new SearchCache<number[]>({ ttlMs: IDS_TTL_MS, staleMs: IDS_TTL_MS, max: 1 });

/** The front page (top stories), the newest stories and the newest Ask, Show and Job posts, so every kind of HN content is in the feed. */
async function livePage(): Promise<RawItem[]> {
  const [top, newest, ...special] = await Promise.all([
    fetchJson<number[]>(`${API}/topstories.json`),
    fetchJson<number[]>(`${API}/newstories.json`),
    ...SPECIAL_LISTS.map((l) => fetchJson<number[]>(`${API}/${l}.json`)),
  ]);
  const ids = [...new Set([...top.slice(0, FRONT_PAGE), ...special.flatMap((l) => l.slice(0, SPECIAL_PER_REFRESH)), ...newest.slice(0, NEWEST_PER_REFRESH)])];
  const raws = await Promise.all(ids.map((id) => fetchJson<HnItem | null>(`${API}/item/${id}.json`)));
  const items = raws.map(parseHnItem).filter((i): i is RawItem => i !== null);
  return Promise.all(items.map(withArticleMeta(FEED_PREVIEW_MS)));
}

const ALGOLIA_CURSOR = "algolia:";
const ALGOLIA_MAX_HITS = 1_000; // Algolia stops paging a query here; a new date window continues past it

interface AlgoliaPage {
  hits?: AlgoliaHit[];
  nbPages?: number;
}

/** Window cursor: page within the current date window, and the window's upper bound (epoch seconds). */
interface HnCursor {
  page: number;
  before: number | null;
}

/** Next cursor: next page in the same window, or a new window older than the oldest hit once Algolia stops. */
export function nextHnCursor(cursor: HnCursor, data: AlgoliaPage, pageSize: number): HnCursor | null {
  const hits = data.hits ?? [];
  if (hits.length === 0) return null;
  const lastInWindow = cursor.page + 1 >= (data.nbPages ?? 0) || (cursor.page + 1) * pageSize >= ALGOLIA_MAX_HITS;
  if (!lastInWindow) return { page: cursor.page + 1, before: cursor.before };
  const oldest = Math.min(...hits.map((h) => h.created_at_i ?? Infinity));
  return Number.isFinite(oldest) && oldest !== cursor.before ? { page: 0, before: oldest } : null;
}

/** `after`: only stories newer than this (epoch seconds). */
async function algoliaPage(endpoint: "search" | "search_by_date", params: Record<string, string>, cursor: HnCursor, after?: number) {
  const dates = [...(after ? [`created_at_i>${after}`] : []), ...(cursor.before ? [`created_at_i<${cursor.before}`] : [])];
  const query = new URLSearchParams({
    ...params,
    tags: ALGOLIA_TAGS,
    hitsPerPage: String(SEARCH_PAGE_SIZE),
    page: String(cursor.page),
    ...(dates.length > 0 ? { numericFilters: dates.join(",") } : {}),
  });
  const data = await fetchJson<AlgoliaPage>(`https://hn.algolia.com/api/v1/${endpoint}?${query}`);
  const items = (data.hits ?? []).map(parseAlgoliaHit).filter((i): i is RawItem => i !== null);
  return { items, next: nextHnCursor(cursor, data, SEARCH_PAGE_SIZE) };
}

/**
 * cursor = offset into top -> best -> new -> newest Ask/Show/Jobs (Page 0 is the live front page plus the newest
 * Ask, Show and Job posts). After those ~1,200 stories, every older story newest first from Algolia
 * ("algolia:<page>:<before>"), so the feed never ends.
 */
export async function fetchHackerNews(cursor: string | null): Promise<Page> {
  if (cursor?.startsWith(ALGOLIA_CURSOR)) {
    const [page, before] = cursor.slice(ALGOLIA_CURSOR.length).split(":").map(Number);
    const result = await algoliaPage("search_by_date", {}, { page: page || 0, before: before || null });
    return { items: result.items, next: result.next && `${ALGOLIA_CURSOR}${result.next.page}:${result.next.before ?? 0}` };
  }
  if (cursor === null) return { items: await livePage(), next: String(FRONT_PAGE) };
  const offset = Number(cursor);
  const ids = await idCache.get("ids", allIds);
  const slice = ids.slice(offset, offset + PAGE_SIZE);
  const raws = await Promise.all(slice.map((id) => fetchJson<HnItem | null>(`${API}/item/${id}.json`)));
  const items = await Promise.all(raws.map(parseHnItem).filter((i): i is RawItem => i !== null).map(withArticleMeta(FEED_PREVIEW_MS)));
  const end = offset + PAGE_SIZE;
  return { items, next: end < ids.length ? String(end) : `${ALGOLIA_CURSOR}0:0` };
}

const searchPager = new QueryPager<HnCursor>();

/**
 * Every story whose title matches, then older and older date windows; no cap. Hot: most relevant first;
 * latest: newest first; top: the last day's. Questions search their keywords, generic words last. With 3+ keywords, when no title
 * has all of them Algolia drops words from the end ("make anime website" -> "anime website"). Every hit is re-checked:
 * Algolia prefix-matches ("ado" finds "adopts"), and a query must never shrink to one loose word ("beat").
 */
export async function searchHackerNews(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  const kws = keywords(query);
  const small = sort === "hot" && kws.length < 3 ? smallWords(query) : [];
  const params = {
    // a short query keeps its small words, as on HN itself: "How to Learn Rust" leads, then the other titles with "learn" and "rust"
    query: small.length > 0 ? query : dropOrder(kws).join(" "),
    ...(small.length > 0 ? { optionalWords: small.join(",") } : {}),
    restrictSearchableAttributes: "title", // body/url matches are mostly noise
    typoTolerance: "false", // "warning" should not match "Warring"
    ...(kws.length >= 3 ? { removeWordsIfNoResults: "lastWords" } : {}),
  };
  const endpoint = sort === "latest" ? "search_by_date" : "search";
  const items = await searchPager.page(`${sort}\u0000${query}`, page, (c) => algoliaPage(endpoint, params, c ?? { page: 0, before: null }, sort === "top" ? Math.floor(dayAgo() / 1000) : undefined));
  // Algolia also prefix-matches ("ado" finds "adopts"): keep whole words, plurals ("LLMs") and accented forms ("Pokémon")
  const patterns = kws.map((k) => wordPattern(foldAccents(k), "iu"));
  const found =
    kws.length >= 3
      ? filterByQuery(items, (i) => i.title, query)
      : items.filter((i) => containsPhrase(i.title, kws.join(" ")) || patterns.every((re) => re.test(foldAccents(i.title))));
  return Promise.all(found.map(withArticleMeta(READER_PREVIEW_MS))); // the linked articles' preview images, as on the feed
}

// ---- live stream ----

const LIVE_RECONNECT_MS = 10_000;
const LIVE_MAX_NEW = 30; // per change; more than this at once only happens after a long disconnect
const LIVE_IDLE_MS = 75_000; // Firebase sends keep-alive every ~30 s, so silence this long means a dead connection

/** Ids in the newest-first list that were not there before. */
export function freshIds(known: ReadonlySet<number>, next: readonly number[]): number[] {
  return next.filter((id) => !known.has(id)).slice(0, LIVE_MAX_NEW);
}

/** The `event:` names of a server-sent event stream, as they arrive. */
async function* sseEvents(body: ReadableStream<Uint8Array>, onChunk: () => void): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onChunk();
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("event:")) yield line.slice(6).trim();
  }
}

/**
 * Hacker News' official live stream (Firebase server-sent events on the newest-stories list): every change pushes
 * the new stories at once, so they show within seconds instead of on the next refresh (which reads the top
 * stories, where a new one is rarely listed). Reconnects when the stream drops. Returns a stop function.
 */
export function watchHackerNews(push: (items: RawItem[]) => void): () => void {
  const controller = new AbortController();
  let known: Set<number> | null = null; // null until the first list: the refresh already shows those
  const onChange = async () => {
    const ids = await fetchJson<number[]>(`${API}/newstories.json`);
    const fresh = known ? freshIds(known, ids) : [];
    const raws = await Promise.all(fresh.map((id) => fetchJson<HnItem | null>(`${API}/item/${id}.json`).catch(() => null)));
    // items that failed, are not readable yet or came past LIVE_MAX_NEW stay unknown, so the next change retries them
    const read = new Set(fresh.filter((_, i) => raws[i] !== null));
    known = new Set(known ? ids.filter((id) => known!.has(id) || read.has(id)) : ids);
    if (fresh.length === 0) return;
    push(await Promise.all(raws.map(parseHnItem).filter((i): i is RawItem => i !== null).map(withArticleMeta(READER_PREVIEW_MS))));
  };
  void (async () => {
    while (!controller.signal.aborted) {
      // watchdog: a silently dead connection (sleep, network switch) is aborted instead of waiting out undici's 300 s timeout
      const idle = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), LIVE_IDLE_MS).unref();
      };
      try {
        arm();
        const resp = await fetch(`${API}/newstories.json`, { headers: { Accept: "text/event-stream" }, signal: AbortSignal.any([controller.signal, idle.signal]) });
        if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status} from Hacker News live stream`);
        for await (const event of sseEvents(resp.body, arm)) {
          if (event === "put" || event === "patch") await onChange().catch((err) => console.error(`[hackernews live] ${errorText(err)}`));
        }
      } catch {
        // dropped, refused or idle: reconnect below
      } finally {
        clearTimeout(timer);
      }
      if (!controller.signal.aborted) await new Promise((r) => setTimeout(r, LIVE_RECONNECT_MS).unref());
    }
  })();
  return () => controller.abort();
}
