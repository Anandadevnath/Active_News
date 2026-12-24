import * as cheerio from "cheerio";

import { clip, epochIso, stripHtml } from "../media.js";
import type { Page, RawItem, Sort, Video } from "../types.js";
import { dropOrder, filterByQuery, keywords } from "../feed.js";
import { fetchJson, fetchText } from "./http.js";
import { QueryPager } from "./pager.js";
import { limiter, spaced } from "./spaced.js";

const VIDEO_EXTS = new Set([".webm", ".mp4"]);

function extOf(url: string): string {
  const path = url.split(/[?#]/)[0] ?? "";
  const dot = path.lastIndexOf(".");
  return dot >= 0 ? path.slice(dot).toLowerCase() : "";
}

interface FourchanThread {
  no: number;
  sticky?: number;
  sub?: string;
  com?: string;
  name?: string;
  replies?: number;
  time?: number;
  tim?: number;
  ext?: string;
  last_replies?: { com?: string }[];
}

/** "/spg/ - Silver Palace General" reads as "Silver Palace General"; a bare "/nfl/" falls back to the post's text. */
export function threadTitle(subject: string, body: string): string {
  return subject.replace(/^\/[^/\s]+\/\s*[-–—:|]?\s*/, "") || clip(body, 120);
}

function media(board: string, t: FourchanThread): { video: Video | null; thumbnail: string | null } {
  if (!t.tim) return { video: null, thumbnail: null };
  const thumbnail = `https://i.4cdn.org/${board}/${t.tim}s.jpg`;
  const ext = (t.ext ?? "").toLowerCase();
  const video: Video | null = VIDEO_EXTS.has(ext) ? { kind: "file", url: `https://i.4cdn.org/${board}/${t.tim}${ext}` } : null;
  return { video, thumbnail };
}

/** One catalog thread as a story; null when it has neither a subject nor any text. */
export function parseThread(t: FourchanThread, board: string): RawItem | null {
  const body = stripHtml(t.com);
  const title = threadTitle(stripHtml(t.sub), body);
  if (!title) return null;
  return {
    platform: "4chan",
    title,
    url: `https://boards.4chan.org/${board}/thread/${t.no}`,
    author: t.name ?? "",
    description: body && body !== title ? clip(body) : "",
    publishedAt: epochIso(t.time),
    discussionUrl: null,
    ...media(board, t),
    metrics: { comments: t.replies ?? 0 },
  };
}

/** Work-safe boards (4chan's ws_board flag); refreshed from boards.json once a day. */
const FALLBACK_BOARDS = "3 a adv an biz c cgl ck cm co diy fa fit g gd his int jp k lgbt lit m mlp mu n news o out p po pw qst sci sp tg toy trv tv v vg vip vm vmg vp vr vrpg vst vt w wsg wsr x xs".split(" ");
const BOARDS_TTL_MS = 24 * 3_600_000;
const API_GAP_MS = 1_100; // 4chan API rule: at most one request per second
const CATALOG_TTL_MS = 5 * 60_000;
const ARCHIVE_TIMEOUT_MS = 12_000;
const WAROSU_CONCURRENCY = 3; // warosu sits behind Cloudflare; a few at a time is fine, a big burst is not

// every 4chan API request goes through one queue, spaced API_GAP_MS apart (feed and search share it)
const chanQueue = spaced(API_GAP_MS);
export const chanGet = <T>(url: string): Promise<T> => chanQueue(() => fetchJson<T>(url));

let boardList: { at: number; boards: string[] } | null = null;
async function workSafeBoards(now = Date.now()): Promise<string[]> {
  if (boardList && now - boardList.at < BOARDS_TTL_MS) return boardList.boards;
  try {
    const data = await chanGet<{ boards?: { board: string; ws_board?: number }[] }>("https://a.4cdn.org/boards.json");
    const boards = (data.boards ?? []).filter((b) => b.ws_board === 1).map((b) => b.board);
    boardList = { at: now, boards: boards.length > 0 ? boards : FALLBACK_BOARDS };
  } catch {
    boardList = { at: now, boards: FALLBACK_BOARDS };
  }
  return boardList.boards;
}

/** Per board: the catalog stories, plus each thread's preview replies (search also looks at those). */
interface Catalog {
  at: number;
  items: RawItem[];
  replies: Map<string, string[]>;
}

const catalogs = new Map<string, Catalog>();

async function catalogFor(board: string): Promise<Catalog> {
  const hit = catalogs.get(board);
  if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit;
  const pages = await chanGet<{ threads?: FourchanThread[] }[]>(`https://a.4cdn.org/${board}/catalog.json`);
  const items: RawItem[] = [];
  const replies = new Map<string, string[]>();
  for (const page of pages) {
    for (const t of page.threads ?? []) {
      if (t.sticky) continue;
      const item = parseThread(t, board);
      if (!item) continue;
      items.push(item);
      // a topic discussed in a live thread's replies should find the thread, not only one named in its subject
      replies.set(item.url, (t.last_replies ?? []).map((r) => stripHtml(r.com).replace(/>>\d+\s*/g, "").trim()).filter(Boolean));
    }
  }
  const catalog = { at: Date.now(), items, replies };
  catalogs.set(board, catalog);
  return catalog;
}

/**
 * Every live thread on every work-safe board (~50 boards, ~150 threads each), in bump order per board:
 * the threads people are replying to right now. One pass takes about a minute (1 request per second).
 */
export async function fetchFourchan(): Promise<Page> {
  const boards = await workSafeBoards();
  const perBoard = [];
  for (const board of boards) perBoard.push(await catalogFor(board).then((c) => c.items, () => [] as RawItem[]));
  const items = perBoard.flat();
  if (items.length === 0) throw new Error("4chan returned no threads");
  return { items, next: null };
}

// ---- archives: Fuuka sites keep every post, including threads 4chan has deleted ----

/** JSON (FoolFuuka) archive hosts and the work-safe boards each one keeps, checked against their search API. */
const ARCHIVES: { host: string; boards: string[] }[] = [
  { host: "desuarchive.org", boards: "a an c cgl co fit g his int k m mlp mu tg vr wsg".split(" ") },
  { host: "arch.b4k.dev", boards: "v vg vm vmg vp vrpg vst".split(" ") },
  { host: "archive.palanq.win", boards: "n news p out pw qst toy vip vt w wsr".split(" ") },
  // no reachable JSON archive (4plebs blocks this network): adv cm gd lgbt o po sp trv tv x xs, live threads only
];

/**
 * warosu.org runs Fuuka too, but only renders search as HTML. It keeps the work-safe boards the JSON
 * archives above do not (plus jp's many subject-titled threads); the 4chan search reads it per board.
 */
const WAROSU_HOST = "warosu.org";
const WAROSU_BOARDS = "3 biz ck diy fa jp lit sci".split(" ");

const ARCHIVE_PAGE_SIZE = 25; // FoolFuuka returns 25 posts (or threads) per page
const ARCHIVE_MAX_PAGES = 200; // the JSON archives go back to 2006; warosu stops when a page comes back short
const ARCHIVE_DROP_TRIES = 3; // every keyword, then give up the weakest words (like filterByQuery) before an empty page
const WAROSU_BUDGET_MS = 8_000; // warosu sits behind Cloudflare: slow for a moment is normal, waiting on it is not
const WAROSU_REQUEST_MS = 6_000;
const WAROSU_COOLDOWN_MS = 10 * 60_000; // after this many slow boards in a row, leave warosu alone a while (it is rate-limiting us)
const WAROSU_MAX_TIMEOUTS = 3;
const KEYWORD_SET_TTL_MS = 10 * 60_000;

let warosuQuietUntil = 0;
let warosuTimeouts = 0;

/**
 * The keyword list each archive query settled on. Page 1 may give up the query's weakest words to find
 * anything at all; later pages must ask for the same words, or their offsets slide and repeat results.
 */
const keywordSets = new Map<string, { at: number; kws: string[] }>();

function settledKeywords(key: string): string[] | undefined {
  const hit = keywordSets.get(key);
  return hit && Date.now() - hit.at < KEYWORD_SET_TTL_MS ? hit.kws : undefined;
}

function rememberKeywords(key: string, kws: string[]): void {
  keywordSets.delete(key);
  keywordSets.set(key, { at: Date.now(), kws });
  if (keywordSets.size > 500) keywordSets.delete(keywordSets.keys().next().value!);
}

interface FoolFuukaPost {
  num?: string;
  thread_num?: string;
  title?: string | null;
  comment?: string | null;
  timestamp?: number;
  board?: { shortname?: string };
  media?: { thumb_link?: string | null; media_link?: string | null; media_filename?: string | null } | null;
}

export function parseArchivePost(p: FoolFuukaPost, host: string): RawItem | null {
  const board = p.board?.shortname;
  if (!board || !p.thread_num) return null;
  const body = stripHtml(p.comment).replace(/>>\d+\s*/g, "").trim(); // drop reply links like ">>292451812"
  const title = threadTitle(stripHtml(p.title), body);
  if (!title) return null;
  const thumb = p.media?.thumb_link;
  // the archive keeps the file, including clips 4chan has since pruned
  const file = p.media?.media_link ?? "";
  const video: Video | null = file.startsWith("https://") && VIDEO_EXTS.has(extOf(file)) ? { kind: "file", url: file } : null;
  return {
    platform: "4chan",
    title,
    url: `https://${host}/${board}/thread/${p.thread_num}/${p.num && p.num !== p.thread_num ? `#${p.num}` : ""}`,
    author: `/${board}/`,
    description: body && body !== title ? clip(body) : "",
    publishedAt: epochIso(p.timestamp),
    discussionUrl: null,
    video,
    thumbnail: thumb?.startsWith("https://") ? thumb : null,
    metrics: {},
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run fn over items, `limit` at a time (warosu is behind Cloudflare and dislikes bursts). */
function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const run = limiter(limit);
  return Promise.all(items.map((item) => run(() => fn(item))));
}

/**
 * One FoolFuuka search, threads grouped, newest activity first. `field` is text (comments) or subject:
 * FoolFuuka's text search never looks at subjects, so a thread titled "One Piece | chapter 1201" is only
 * found through subject. When a long query finds nothing, its weakest words are given up before the page
 * counts as empty, so "how to make an anime website" still finds anime threads.
 */
async function foolFuukaPage(
  host: string,
  boards: readonly string[],
  field: "text" | "subject",
  query: string,
  page: number,
): Promise<{ items: RawItem[]; more: boolean; kws: string[] }> {
  const key = `${field}\u0000${boards.join(".")}\u0000${query.toLowerCase()}`;
  const settled = settledKeywords(key);
  const kws = settled ?? dropOrder(keywords(query));
  const tries = settled ? 1 : field === "text" ? Math.min(ARCHIVE_DROP_TRIES, kws.length) : 1;
  const shortest = settled ? kws.length : Math.min(kws.length, Math.max(2, kws.length - tries + 1));
  for (let kept = kws.length; kept >= shortest; kept -= 1) {
    const params = new URLSearchParams({
      boards: boards.join("."),
      // "+word" makes FoolFuuka require the word (a plain "a b c" is a loose best-match ranking)
      [field]: kws.slice(0, kept).map((k) => `+${k}`).join(" "),
      // no `results: "thread"`: that answers with each thread's opening post, which often never names the topic a
      // reply was about ("One Piece" for a search on "where winds meet"); the matching post itself is the result
      order: "desc",
      page: String(page),
    });
    try {
      const data = await fetchJson<Record<string, { posts?: FoolFuukaPost[] }> & { error?: string }>(
        `https://${host}/_/api/chan/search/?${params}`,
        ARCHIVE_TIMEOUT_MS,
      );
      const posts = data.error ? [] : (data["0"]?.posts ?? []);
      if (posts.length > 0) {
        rememberKeywords(key, kws.slice(0, kept));
        // "+winds +meet" finds the words anywhere in a post (Winds of Winter chatter); keep posts that say what was asked,
        // checked on the whole post, before it is clipped for the card
        const asked = kept === kws.length ? query : kws.slice(0, kept).join(" "); // as typed: "game of thrones", not "game thrones"
        const said = filterByQuery(posts, (p) => `${stripHtml(p.title)} ${stripHtml(p.comment)}`, asked);
        return {
          items: said.map((p) => parseArchivePost(p, host)).filter((i): i is RawItem => i !== null),
          more: posts.length >= ARCHIVE_PAGE_SIZE,
          kws: kws.slice(0, kept),
        };
      }
    } catch {
      // one archive answering slowly or refusing: keep the others' results
    }
    if (kws.length < 2) break; // a one-word query has nothing to drop
  }
  return { items: [], more: false, kws };
}

/**
 * warosu's advanced search, grouped by thread (search_res=op): every thread with a matching post, OP shown.
 * The simple search box only scans comments, exactly like FoolFuuka's text search, so subjects are asked
 * for separately.
 */
export function parseWarosuSearch(html: string, board: string, host = WAROSU_HOST): RawItem[] {
  const $ = cheerio.load(html);
  const items: RawItem[] = [];
  $("td.comment").each((_, cell) => {
    const td = $(cell);
    const href = td.find('a[href*="/thread/"]').first().attr("href") ?? "";
    const found = /\/thread\/(\d+)(?:#p(\d+))?/.exec(href);
    if (!found) return;
    const thread = found[1]!;
    const post = found[2] ?? thread;
    const subject = td.find("span.filetitle").first().text().trim();
    const body = stripHtml(td.find("blockquote").first().html() ?? "").replace(/>>\d+\s*/g, "").trim();
    const title = threadTitle(subject, body);
    if (!title) return;
    const ms = Number(td.find("span.posttime").first().attr("title"));
    const full = td.find('a[href^="https://i.warosu.org/data/"]').first().attr("href") ?? "";
    const thumb = td.find("img.thumb").first().attr("src") ?? "";
    items.push({
      platform: "4chan",
      title,
      url: `https://${host}/${board}/thread/${thread}${post !== thread ? `#p${post}` : ""}`,
      author: `/${board}/`,
      description: body && body !== title ? clip(body) : "",
      publishedAt: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null,
      discussionUrl: null,
      video: full.startsWith("https://") && VIDEO_EXTS.has(extOf(full)) ? { kind: "file", url: full } : null,
      thumbnail: thumb.startsWith("https://") ? thumb : null,
      metrics: {},
    });
  });
  return items;
}

const WAROSU_PAGE_SIZE = 24; // results per HTML page

/** One list of an archive, newest first, and whether it has a next page. */
interface ArchiveList {
  items: RawItem[];
  more: boolean;
}

async function warosuSearch(query: string, page: number): Promise<ArchiveList[]> {
  const offset = (page - 1) * WAROSU_PAGE_SIZE;
  const text = dropOrder(keywords(query)).slice(0, 4).join(" "); // warosu's form is a plain search box
  if (!text || Date.now() < warosuQuietUntil) return [];
  const deadline = Date.now() + WAROSU_BUDGET_MS;
  const boards = await mapLimit(WAROSU_BOARDS, WAROSU_CONCURRENCY, async (board) => {
    const lists: ArchiveList[] = [];
    for (const field of ["search_text", "search_subject"] as const) {
      const budget = deadline - Date.now();
      if (budget < 1_000) break; // out of time: answer with what this board already gave
      const params = new URLSearchParams({
        task: "search2",
        ghost: "false",
        search_ord: "new",
        search_res: "post", // the matching post itself, not its thread's opening post (which may be about something else)
        [field]: text,
        offset: String(offset),
      });
      try {
        const html = await fetchText(`https://${WAROSU_HOST}/${board}/?${params}`, Math.min(WAROSU_REQUEST_MS, budget));
        if (!/<h2>[^<]*Search:/.test(html)) continue; // Cloudflare interstitial or an error page
        warosuTimeouts = 0;
        lists.push({
          items: filterByQuery(parseWarosuSearch(html, board), (i) => `${i.title} ${i.description}`, query), // warosu matches loose words too
          more: (html.match(/class=" comment/g) ?? []).length >= WAROSU_PAGE_SIZE,
        });
      } catch {
        // one board being slow must not empty the search; a run of timeouts means we are being held off
        warosuTimeouts += 1;
        if (warosuTimeouts >= WAROSU_MAX_TIMEOUTS) warosuQuietUntil = Date.now() + WAROSU_COOLDOWN_MS;
        break; // no point asking this board's second field while it is timing out
      }
      await sleep(150); // stay polite between the same board's two searches
    }
    return lists;
  });
  return boards.flat();
}

const BOARD_THREAD_RE = /^\/([^/]+)\/thread\/(\d+)/;
const BOARD_THREAD_URL_RE = /boards\.4chan\.org\/([^/]+)\/thread\/(\d+)/;

/** A thread's identity across hosts: live on boards.4chan.org and archived on several sites it is one thread. */
function threadKey(url: string): string | null {
  const m = BOARD_THREAD_RE.exec(new URL(url).pathname) ?? BOARD_THREAD_URL_RE.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** A thread's own subject and opening post, where an archive gives it: `title` is the OP's subject when it has one. */
function threadHeading(i: RawItem, query: string): number {
  return filterByQuery([i], () => `${i.title} ${i.description}`, query).length > 0 ? 1 : 0;
}

/** `reached`: how far back (ms) every list that goes on was read; what is older can still be overtaken by a next page. */
async function archivePage(query: string, page: number): Promise<ArchiveList & { reached: number }> {
  const json = ARCHIVES.flatMap(({ host, boards }) => (["text", "subject"] as const).map((field) => foolFuukaPage(host, boards, field, query, page)));
  const lists: ArchiveList[] = (await Promise.all([Promise.all(json), warosuSearch(query, page)])).flat();
  const seen = new Set<string>();
  const items = lists.flatMap((l) => l.items).filter((i) => {
    // the same thread can match both text and subject, or be kept by two archives
    const key = threadKey(i.url) ?? i.url;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  // a thread about the topic (its subject or opening post) ranks above one that only mentions it in a reply, but
  // nothing is dropped: a topic discussed only inside someone else's thread still finds that thread
  items.sort((a, b) => threadHeading(b, query) - threadHeading(a, query));
  const oldest = lists.filter((l) => l.more).map((l) => Math.min(...l.items.map((i) => Date.parse(i.publishedAt ?? "")).filter(Number.isFinite)));
  return { items, more: page < ARCHIVE_MAX_PAGES && lists.some((l) => l.more), reached: Math.max(-Infinity, ...oldest.filter(Number.isFinite)) };
}

/**
 * A live thread for the query: as it is when its subject or opening post matches; when only a preview reply does,
 * with that reply as its text, so the card shows why it was found. No match: nothing.
 */
function liveMatch(item: RawItem, replies: readonly string[], query: string): RawItem[] {
  if (filterByQuery([item], (i) => `${i.title} ${i.description}`, query).length > 0) return [item];
  const reply = filterByQuery(replies, (r) => r, query)[0];
  return reply ? [{ ...item, description: clip(reply) }] : [];
}

/** The next archive page (1-based), and for Latest the posts that wait for it. */
interface ArchiveCursor {
  page: number;
  held: RawItem[];
}
const searchPager = new QueryPager<ArchiveCursor>();

/**
 * Page 0: live threads on every work-safe board that mention the query (title, OP and preview replies, from the
 * feed's catalogs, no extra requests), most-replied first, plus the first archive page. Later pages: older and
 * older archived threads, from every post of each thread and not just its opening post. Latest: a quiet board's posts
 * from months ago wait until the busy boards have been read back that far.
 */
export function searchFourchan(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  return searchPager.page(`${sort}\u0000${query}`, page, async (cursor) => {
    const { page: archivePageNo, held } = cursor ?? { page: 1, held: [] };
    const live =
      archivePageNo === 1
        ? [...catalogs.values()]
            .flatMap((c) => c.items.flatMap((i) => liveMatch(i, c.replies.get(i.url) ?? [], query)))
            .sort((a, b) => (b.metrics.comments ?? 0) - (a.metrics.comments ?? 0))
        : [];
    const archived = await archivePage(query, archivePageNo);
    const seen = new Set<string>();
    const items = [...live, ...held, ...archived.items].filter((i) => {
      // a live thread that also sits in an archive is one result, with the live link first
      const key = threadKey(i.url) ?? i.url;
      return seen.has(key) ? false : (seen.add(key), true);
    });
    if (!archived.more) return { items, next: null };
    const waits = (i: RawItem) => sort === "latest" && i.publishedAt !== null && Date.parse(i.publishedAt) < archived.reached;
    return { items: items.filter((i) => !waits(i)), next: { page: archivePageNo + 1, held: items.filter(waits) } };
  });
}
