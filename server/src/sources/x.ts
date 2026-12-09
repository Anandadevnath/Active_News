import { ClientTransaction, fetchXDocument } from "x-client-transaction-id";

import { clip, decodeEntities, headline } from "../media.js";
import type { Page, RawItem, Sort, Video } from "../types.js";
import { config } from "../config.js";
import { fetchJson } from "./http.js";
import { INTERESTS, rotation, stepOf } from "./interests.js";
import { QueryPager, type CursorPage } from "./pager.js";
import { spaced } from "./spaced.js";

/**
 * X (Twitter), through the private GraphQL API the logged-in web app uses: nothing anonymous reads posts any more
 * (Nitter and snscrape are dead, the paid API's free tier cannot read). Needs the auth_token and ct0 cookies of an
 * x.com login, so this source stays off until X_AUTH_TOKEN / X_CT0 are set in server/.env. Read-only: nothing is
 * posted, liked or followed. Requests are spaced, since X locks sessions that burst.
 *
 * X rotates its GraphQL query ids and feature flags with each web build; both are read from the public
 * TwitterInternalAPIDocument (fallback: the values below). Every call also carries an x-client-transaction-id
 * signed from the x.com start page (the x-client-transaction-id package, MIT).
 */

const API = "https://x.com/i/api/graphql";
// X web's public app token, the same one every browser sends
const BEARER = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
const API_DOC = "https://cdn.jsdelivr.net/gh/fa0311/TwitterInternalAPIDocument@master/docs/json/API.json";
const DEFAULT_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const TIMEOUT_MS = 20_000;
const GAP_MS = 1_500;
const DOC_TTL_MS = 6 * 3_600_000;
const SIGNER_TTL_MS = 60 * 60_000;
const FEED_COUNT = 40;
const SEARCH_COUNT = 20;
// After ~5 pages the home timeline only repeats posts it already gave (with fresh cursors), so the feed reads
// HOME_PAGES pages of it (cursor `h:<page>:<X cursor>`), then each interest's X List in turn (`l:<step>`).
// Lists, not search: X allows 500 list reads per 15 min but only 50 searches, which the search box needs.
const HOME_PAGES = 5;
const HOME_CURSOR = "h:";
const LIST_CURSOR = "l:";
const LISTS = INTERESTS.flatMap((i) => (i.xList ? [i.xList] : []));
const LIST_STEPS = LISTS.length * 10; // ~100 posts a page
const LIST_COUNT = 100;
const TITLE_MAX = 140;

type Operation = "HomeTimeline" | "SearchTimeline" | "ListLatestTweetsTimeline";

/** Last known ids (Dec 2026); the live document replaces them. */
const FALLBACK_IDS: Record<Operation, string> = {
  HomeTimeline: "KmJCeZ__ef1fNos7tKN_fg",
  SearchTimeline: "vLHjqbDv7TPFMBkIIO1nOA",
  ListLatestTweetsTimeline: "UMc_lPEeKz_WiKSY8ZT7yw",
};
const FALLBACK_FEATURES: Record<string, boolean> = Object.fromEntries(
  [
    "rweb_cashtags_enabled", "profile_label_improvements_pcf_label_in_post_enabled", "responsive_web_profile_redirect_enabled",
    "creator_subscriptions_tweet_preview_api_enabled", "responsive_web_graphql_timeline_navigation_enabled",
    "communities_web_enable_tweet_community_results_fetch", "c9s_tweet_anatomy_moderator_badge_enabled", "articles_preview_enabled",
    "responsive_web_edit_tweet_api_enabled", "graphql_is_translatable_rweb_tweet_is_translatable_enabled", "view_counts_everywhere_api_enabled",
    "longform_notetweets_consumption_enabled", "responsive_web_twitter_article_tweet_consumption_enabled", "freedom_of_speech_not_reach_fetch_enabled",
    "standardized_nudges_misinfo", "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled", "longform_notetweets_rich_text_read_enabled",
  ].map((k) => [k, true]),
);

export function hasX(): boolean {
  return Boolean(config.xAuthToken && config.xCt0);
}

// ---- parsing ----

interface XMedia {
  type?: string; // photo | video | animated_gif
  media_url_https?: string;
  video_info?: { variants?: { content_type?: string; bitrate?: number; url?: string }[] };
}

interface XLegacy {
  id_str?: string;
  full_text?: string;
  created_at?: string;
  favorite_count?: number;
  retweet_count?: number;
  reply_count?: number;
  possibly_sensitive?: boolean;
  entities?: { urls?: { url?: string; expanded_url?: string }[]; media?: { url?: string }[] };
  extended_entities?: { media?: XMedia[] };
  retweeted_status_result?: { result?: XTweet };
}

interface XUser {
  core?: { screen_name?: string; name?: string };
  legacy?: { screen_name?: string; name?: string };
}

export interface XTweet {
  __typename?: string;
  rest_id?: string;
  tweet?: XTweet; // TweetWithVisibilityResults wraps the tweet
  core?: { user_results?: { result?: XUser } };
  legacy?: XLegacy;
  note_tweet?: { note_tweet_results?: { result?: { text?: string } } };
  views?: { count?: string };
}

const unwrap = (t: XTweet | undefined): XTweet | undefined => (t?.__typename === "TweetWithVisibilityResults" ? t.tweet : t);

/** Text as the reader sees it: long-post text when there is one, t.co links expanded, the media link dropped. */
function tweetText(t: XTweet): string {
  const legacy = t.legacy ?? {};
  let text = t.note_tweet?.note_tweet_results?.result?.text ?? legacy.full_text ?? "";
  for (const m of legacy.entities?.media ?? []) if (m.url) text = text.split(m.url).join("");
  for (const u of legacy.entities?.urls ?? []) if (u.url && u.expanded_url) text = text.split(u.url).join(u.expanded_url);
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

function tweetMedia(legacy: XLegacy): { video: Video | null; thumbnail: string | null } {
  const media = legacy.extended_entities?.media?.[0];
  const thumbnail = media?.media_url_https?.startsWith("https://") ? media.media_url_https : null;
  const best = (media?.video_info?.variants ?? [])
    .filter((v) => v.content_type === "video/mp4" && v.url?.startsWith("https://"))
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
  return { video: best?.url ? { kind: "file", url: best.url } : null, thumbnail };
}

/** One post as a story; a repost becomes the original post. Null for tombstones and posts marked sensitive. */
export function parseTweet(raw: XTweet | undefined): RawItem | null {
  const outer = unwrap(raw);
  const t = unwrap(outer?.legacy?.retweeted_status_result?.result) ?? outer;
  const legacy = t?.legacy;
  const user = t?.core?.user_results?.result;
  const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
  const id = t?.rest_id ?? legacy?.id_str;
  if (!t || !legacy || !handle || !id || legacy.possibly_sensitive) return null;
  const text = tweetText(t);
  const title = headline(text, TITLE_MAX);
  if (!title) return null;
  const date = Date.parse(legacy.created_at ?? "");
  const url = `https://x.com/${handle}/status/${id}`;
  const views = Number(t.views?.count);
  return {
    platform: "x",
    title,
    url,
    author: `@${handle}`,
    description: title !== clip(text) ? clip(text) : "",
    publishedAt: Number.isNaN(date) ? null : new Date(date).toISOString(),
    discussionUrl: url,
    ...tweetMedia(legacy),
    metrics: {
      score: (legacy.favorite_count ?? 0) + (legacy.retweet_count ?? 0),
      comments: legacy.reply_count ?? 0,
      ...(Number.isFinite(views) ? { views } : {}),
    },
  };
}

interface XEntry {
  entryId?: string;
  content?: {
    value?: string; // cursor entries
    cursorType?: string;
    itemContent?: { tweet_results?: { result?: XTweet }; promotedMetadata?: unknown };
    items?: { item?: { itemContent?: { tweet_results?: { result?: XTweet }; promotedMetadata?: unknown } } }[];
  };
}

export interface XInstruction {
  type?: string;
  entries?: XEntry[];
  entry?: XEntry; // TimelineReplaceEntry: later search pages replace the bottom cursor this way
}

/** A timeline page: its posts (ads skipped, conversations flattened) and the cursor for the next page. */
export function parseTimeline(instructions: readonly XInstruction[]): CursorPage<string> {
  const entries = instructions.flatMap((i) => [...(i.entries ?? []), ...(i.entry ? [i.entry] : [])]);
  const items: RawItem[] = [];
  let next: string | null = null;
  for (const e of entries) {
    const id = e.entryId ?? "";
    if (id.startsWith("cursor-bottom")) next = e.content?.value ?? next;
    if (id.startsWith("promoted")) continue;
    const contents = e.content?.itemContent ? [e.content.itemContent] : (e.content?.items ?? []).map((x) => x.item?.itemContent);
    for (const c of contents) {
      if (!c || c.promotedMetadata) continue;
      const item = parseTweet(c.tweet_results?.result);
      if (item && !items.some((i) => i.url === item.url)) items.push(item);
    }
  }
  // a page with no posts but a cursor is X repeating its end: stop there
  return { items, next: items.length > 0 ? next : null };
}

// ---- requests ----

let doc: { at: number; ids: Record<Operation, string>; features: Record<Operation, Record<string, boolean>> } | null = null;

async function operation(op: Operation): Promise<{ id: string; features: Record<string, boolean> }> {
  if (!doc || Date.now() - doc.at > DOC_TTL_MS) {
    try {
      const api = await fetchJson<{ graphql?: Record<string, { queryId?: string; features?: Record<string, boolean> }> }>(API_DOC);
      const ops = Object.keys(FALLBACK_IDS) as Operation[];
      doc = {
        at: Date.now(),
        ids: Object.fromEntries(ops.map((op) => [op, api.graphql?.[op]?.queryId ?? FALLBACK_IDS[op]])) as Record<Operation, string>,
        features: Object.fromEntries(ops.map((op) => [op, api.graphql?.[op]?.features ?? FALLBACK_FEATURES])) as Record<Operation, Record<string, boolean>>,
      };
    } catch {
      // the document is a convenience: the last known ids still work for a while
      const features = Object.fromEntries(Object.keys(FALLBACK_IDS).map((op) => [op, FALLBACK_FEATURES])) as Record<Operation, Record<string, boolean>>;
      doc = { at: Date.now(), ids: FALLBACK_IDS, features };
    }
  }
  return { id: doc.ids[op], features: doc.features[op] };
}

let signer: { at: number; tx: ClientTransaction } | null = null;

async function transactionId(path: string, refresh = false): Promise<string> {
  if (refresh || !signer || Date.now() - signer.at > SIGNER_TTL_MS) {
    signer = { at: Date.now(), tx: await ClientTransaction.create(await fetchXDocument()) };
  }
  return signer.tx.generateTransactionId("GET", path);
}

const xQueue = spaced(GAP_MS);

// X limits each account per endpoint per 15 min (search 50, home and lists 500) and says how much is left in every
// answer. Once an endpoint is used up it is not called again before X's reset time: more calls only prolong the block.
const RATE_WINDOW_MS = 15 * 60_000;
const blockedUntil = new Map<Operation, number>();

function noteLimit(op: Operation, res: Response): void {
  const remaining = res.headers.get("x-rate-limit-remaining");
  const reset = Number(res.headers.get("x-rate-limit-reset")) * 1000;
  if (res.status === 429 || remaining === "0") blockedUntil.set(op, reset > Date.now() ? reset : Date.now() + RATE_WINDOW_MS);
}

function checkLimit(op: Operation): void {
  const until = blockedUntil.get(op) ?? 0;
  if (Date.now() >= until) return;
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
  const what = op === "SearchTimeline" ? "searches resume" : "the feed resumes";
  throw new Error(`X rate limit: ${what} in ${minutes} min`);
}

async function graphql<T>(op: Operation, variables: Record<string, unknown>): Promise<T> {
  const { id, features } = await operation(op);
  const path = `/i/api/graphql/${id}/${op}`;
  const params = new URLSearchParams({ variables: JSON.stringify(variables), features: JSON.stringify(features) });
  const send = async (refresh: boolean) =>
    fetch(`https://x.com${path}?${params}`, {
      headers: {
        authorization: BEARER,
        cookie: `auth_token=${config.xAuthToken}; ct0=${config.xCt0}`,
        "x-csrf-token": config.xCt0,
        "x-twitter-auth-type": "OAuth2Session",
        "x-twitter-active-user": "yes",
        "x-twitter-client-language": "en",
        "x-client-transaction-id": await transactionId(path, refresh),
        "user-agent": config.xUserAgent || DEFAULT_UA,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  checkLimit(op);
  return xQueue(async () => {
    checkLimit(op);
    let res = await send(false).catch(() => send(false)); // one retry: X sometimes stalls a single request past the timeout
    if (res.status === 404) {
      doc = null; // a rotated query id or a stale transaction key: re-sign now, re-read the ids for the next request
      res = await send(true);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`X login rejected (${res.status}): copy fresh X_AUTH_TOKEN and X_CT0 cookies into server/.env`);
    noteLimit(op, res);
    if (res.status === 429) checkLimit(op);
    if (!res.ok) throw new Error(`X ${op} HTTP ${res.status}`);
    const body = (await res.json()) as T & { errors?: { message?: string }[] };
    if (!("data" in (body as object)) && body.errors?.length) throw new Error(`X ${op}: ${body.errors[0]?.message ?? "error"}`);
    return body;
  });
}

type HomeResponse = { data?: { home?: { home_timeline_urt?: { instructions?: XInstruction[] } } } };
type ListResponse = { data?: { list?: { tweets_timeline?: { timeline?: { instructions?: XInstruction[] } } } } };
type SearchResponse = { data?: { search_by_raw_query?: { search_timeline?: { timeline?: { instructions?: XInstruction[] } } } } };

/**
 * cursor null: the logged-in account's "For you" timeline from the top; `h:<page>:<X cursor>`: the page after it;
 * `l:<n>` (after HOME_PAGES pages): page n / lists of list n % lists, newest first. The live refresh also reads
 * the newest page of one interest's list, taking turns, so the top of the feed mixes topics.
 */
export async function fetchX(cursor: string | null): Promise<Page> {
  if (!hasX()) throw new Error("X needs X_AUTH_TOKEN and X_CT0 in server/.env");
  if (cursor?.startsWith(LIST_CURSOR)) return listStep(stepOf(cursor.slice(LIST_CURSOR.length)));
  const home = homeCursor(cursor);
  const data = await graphql<HomeResponse>("HomeTimeline", {
    count: FEED_COUNT,
    includePromotedContent: false,
    latestControlAvailable: true,
    requestContext: "launch",
    withCommunity: true,
    ...(home.cursor ? { cursor: home.cursor } : {}),
  });
  const page = parseTimeline(data.data?.home?.home_timeline_urt?.instructions ?? []);
  if (!cursor && page.items.length === 0) throw new Error("X returned an empty timeline (check the X_AUTH_TOKEN session)");
  const more = page.next !== null && home.page + 1 < HOME_PAGES;
  const next = more ? `${HOME_CURSOR}${home.page + 1}:${page.next}` : `${LIST_CURSOR}0`;
  if (cursor || LISTS.length === 0) return { items: page.items, next };
  const topic = await listPage(LISTS[nextList()[0]!]!, 0).catch(() => []); // the home timeline alone still makes a page
  return { items: [...page.items, ...topic], next };
}

/** `h:<page>:<X cursor>` -> its parts; null is page 0; a bare X cursor (from an older snapshot) counts as page 1. */
function homeCursor(cursor: string | null): { page: number; cursor: string | null } {
  if (!cursor) return { page: 0, cursor: null };
  const match = /^h:(\d+):(.*)$/s.exec(cursor);
  return match ? { page: Number(match[1]), cursor: match[2]! } : { page: 1, cursor };
}

const listPager = new QueryPager<string>();
const nextList = rotation(LISTS.length, 1);

function listPage(listId: string, page: number): Promise<RawItem[]> {
  return listPager.page(listId, page, async (cursor) => {
    const data = await graphql<ListResponse>("ListLatestTweetsTimeline", { listId, count: LIST_COUNT, ...(cursor ? { cursor } : {}) });
    return parseTimeline(data.data?.list?.tweets_timeline?.timeline?.instructions ?? []);
  });
}

async function listStep(step: number): Promise<Page> {
  if (step >= LIST_STEPS || LISTS.length === 0) return { items: [], next: null };
  const items = await listPage(LISTS[step % LISTS.length]!, Math.floor(step / LISTS.length));
  return { items, next: `${LIST_CURSOR}${step + 1}` };
}

const searchPager = new QueryPager<string>();

/** X's own search: Top for hot, Latest (newest first) for latest. */
export function searchX(query: string, page: number, sort: Sort = "hot"): Promise<RawItem[]> {
  const product = sort === "latest" ? "Latest" : "Top";
  return searchPager.page(`${product}\u0000${query}`, page, async (cursor) => {
    const data = await graphql<SearchResponse>("SearchTimeline", {
      rawQuery: query,
      count: SEARCH_COUNT,
      querySource: "typed_query",
      product,
      withGrokTranslatedBio: false,
      ...(cursor ? { cursor } : {}),
    });
    return parseTimeline(data.data?.search_by_raw_query?.search_timeline?.timeline?.instructions ?? []);
  });
}
