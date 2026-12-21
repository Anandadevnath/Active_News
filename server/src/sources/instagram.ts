import { get as httpsGet } from "node:https";
import { clip, epochIso, stripHtml } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { config } from "../config.js";
import { QueryPager } from "./pager.js";
import { spaced } from "./spaced.js";
import { hasMonid, monidHasRoom, monidInstagramReels } from "./monid.js";
import { filterByQuery } from "../feed.js";
import { topicAt } from "./interests.js";

/**
 * Instagram, through the private web API a logged-in browser uses and nothing anonymous offers: every route below
 * needs the session cookies from an instagram.com login (sessionid, csrftoken, ds_user_id), so this source stays
 * off until INSTAGRAM_SESSION_ID / INSTAGRAM_CSRF_TOKEN are set in server/.env.
 *
 * Instagram retired the `/api/v1/*` REST endpoints for web sessions in 2026 (they answer a login wall or
 * "useragent mismatch"), so this source drives the same Relay queries the web app sends to `/api/graphql`:
 * PolarisProfilePostsTabContentQuery_connection for an account's posts, with the fb_dtsg / lsd / av tokens read
 * from the start page. Requests are spaced (Instagram throttles bursts) and read-only; nothing is posted, liked
 * or followed.
 */

const IG_APP_ID = "936619743392459"; // Instagram web's public app id, sent by every browser request
const WEB = "https://www.instagram.com";
const GRAPHQL = `${WEB}/api/graphql`;
const DEFAULT_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const TIMEOUT_MS = 25_000;
const GAP_MS = 2_500; // Instagram answers 429/checkpoint to bursts; one request at a time, spaced
const TOKEN_TTL_MS = 30 * 60_000;
const MAX_ACCOUNTS = 6; // the feed takes turns over these, one account per refresh
const PROFILE_POSTS_DOC = "29059488230420563"; // PolarisProfilePostsTabContentQuery_connection (current web build)
const MOBILE_UA = "Instagram 361.0.0.35.82 (iPad13,8; iOS 18_0; en_US; en-US; scale=2.00; 2048x2732; 674117118) AppleWebKit/420+";
const MOBILE_APP_ID = "124024574287414"; // Instagram app id: the top-search endpoint accepts a session only with a mobile agent
const SEARCH_USERS = 2; // accounts a query resolves to; their posts are the live search result
// The account is only asked which accounts belong to a topic: the answer changes slowly, so it is kept a day,
// at most TOPSEARCH_HOUR_BUDGET new topics an hour are asked, and a lock (checkpoint, challenge, 429) pauses it
const TOPSEARCH_TTL_MS = 24 * 60 * 60_000;
const TOPSEARCH_HOUR_BUDGET = 20;
const LOCK_PAUSE_MS = 6 * 60 * 60_000;
const MONID_CURSOR = "m:"; // an account page read through monid, not the account
// Reading an account's posts goes to whichever of monid and the account has room this hour; each account's
// newest page is kept FIRST_PAGE_TTL_MS so the feed and every search that picks it share one read
const COOKIE_READ_HOUR_BUDGET = 30;
const FIRST_PAGE_TTL_MS = 30 * 60_000;
const NETWORK_RETRY_MS = 3_000;

export function hasInstagram(): boolean {
  return Boolean(config.instagramSessionId && config.instagramCsrfToken);
}

// one queue for every Instagram request, spaced GAP_MS apart
const igQueue = spaced(GAP_MS);

const userAgent = (): string => config.instagramUserAgent || DEFAULT_UA;

/**
 * Device cookies Instagram hands back on its first response (mid, ig_did, datr…). They are kept in memory for the
 * process, since Node's fetch has no cookie jar; without them a first visit redirects to itself every time.
 */
const deviceCookies = new Map<string, string>();
const KEEP_COOKIES = new Set(["mid", "ig_did", "datr", "rur", "ig_nrcb", "ps_l", "ps_n", "wd"]);

const cookieHeader = (): string => {
  const parts = [
    `sessionid=${config.instagramSessionId}`,
    `csrftoken=${config.instagramCsrfToken}`,
    ...(config.instagramUserId ? [`ds_user_id=${config.instagramUserId}`] : []),
    ...[...deviceCookies].map(([name, value]) => `${name}=${value}`),
  ];
  return parts.join("; ");
};

const collectCookies = (res: Response): void => {
  for (const raw of res.headers.getSetCookie?.() ?? []) {
    const pair = raw.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq);
    if (KEEP_COOKIES.has(name)) deviceCookies.set(name, pair.slice(eq + 1));
  }
};

const request = (url: string, init: RequestInit): Promise<Response> =>
  fetch(url, {
    ...init,
    headers: { ...browserHeaders(), ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "manual",
  });

const browserHeaders = (): Record<string, string> => ({
  Cookie: cookieHeader(),
  "X-IG-App-ID": IG_APP_ID,
  "User-Agent": userAgent(),
  "Accept-Language": "en-US,en;q=0.9",
});

/** A queued request to Instagram. Instagram answers a checkpoint or a login redirect when the session expired. */
async function igFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return igQueue(async () => {
    let res = await request(url, init);
    collectCookies(res);
    if (res.status === 302 || res.status === 303) {
      if ((res.headers.get("location") ?? "").includes("/accounts/login")) throw new Error("Instagram login expired (login redirect); refresh INSTAGRAM_SESSION_ID and INSTAGRAM_CSRF_TOKEN in server/.env");
      // A self-redirect hands back the device cookies, then serves the page: repeat the request once with them.
      await res.body?.cancel?.();
      res = await request(url, init);
      collectCookies(res);
      if (res.status === 302 || res.status === 303) throw new Error("Instagram login expired (redirect loop); sign in again and copy a fresh INSTAGRAM_SESSION_ID into server/.env");
    }
    if (res.status === 401) throw new Error("Instagram rejected the session (401); refresh INSTAGRAM_SESSION_ID in server/.env");
    if (res.status === 429) throw new Error("Instagram rate limit (429); the session is busy, try again shortly");
    if (res.status === 403) throw new Error("Instagram checkpoint (403); open instagram.com in the browser and clear the security prompt");
    if (res.status === 400) throw new Error("Instagram rejected the request (400); check INSTAGRAM_USER_AGENT against the logged-in browser");
    if (res.status === 404) throw new Error("Instagram 404: the session or INSTAGRAM_USER_AGENT is not recognized, or the account does not exist");
    if (!res.ok) throw new Error(`Instagram HTTP ${res.status}`);
    return res;
  });
}

// ---- web app tokens (fb_dtsg, lsd, av) ----

interface WebTokens {
  at: number;
  fbDtsg: string;
  lsd: string;
  av: string;
}

let tokens: WebTokens | null = null;

/** The tokens the web app sends with its api/graphql queries, read from the logged-in start page and cached. */
async function webTokens(): Promise<WebTokens> {
  if (tokens && Date.now() - tokens.at < TOKEN_TTL_MS) return tokens;
  const html = await (await igFetch(WEB, { headers: { Accept: "text/html,application/xhtml+xml" } })).text();
  const grab = (re: RegExp) => html.match(re)?.[1];
  const fbDtsg = grab(/"DTSGInitialData",\[\],\{[^{}]*"token":"([^"]+)"/);
  const lsd = grab(/"LSD",\[\],\{[^{}]*"token":"([^"]+)"/);
  const av = grab(/"IG_USER_EIMU":"?(\d+)/);
  if (!fbDtsg || !lsd || !av) throw new Error("Instagram login expired (INSTAGRAM_SESSION_ID): the start page had no web tokens; sign in again and copy fresh cookies");
  tokens = { at: Date.now(), fbDtsg, lsd, av };
  return tokens;
}

const jazoest = (fbDtsg: string): string => `2${[...fbDtsg].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)}`;

interface GraphqlError {
  message?: string;
  summary?: string;
}

/** A doc_id Relay query, exactly as the web app sends it to /api/graphql. */
async function igGraphql<T>(docId: string, friendly: string, variables: unknown, referer: string): Promise<T> {
  const t = await webTokens();
  const res = await igFetch(GRAPHQL, {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      "X-CSRFToken": config.instagramCsrfToken,
      "X-FB-LSD": t.lsd,
      "X-FB-Friendly-Name": friendly,
      Origin: WEB,
      Referer: referer,
      "X-Requested-With": "XMLHttpRequest",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
    },
    body: new URLSearchParams({
      av: t.av,
      __d: "www",
      __user: "0",
      __a: "1",
      __req: "1",
      fb_dtsg: t.fbDtsg,
      jazoest: jazoest(t.fbDtsg),
      lsd: t.lsd,
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: friendly,
      server_timestamps: "true",
      variables: JSON.stringify(variables),
      doc_id: docId,
    }).toString(),
  });
  const data = (await res.json()) as T & { errors?: GraphqlError[]; message?: string; status?: string };
  if (data.errors?.length) throw new Error(`Instagram GraphQL: ${JSON.stringify(data.errors).slice(0, 400)}`);
  if (data.status === "fail") throw new Error(`Instagram GraphQL: ${data.message ?? "query failed"}`);
  return data;
}

// ---- shapes of the private API (only the fields this source uses) ----

interface IgCandidate {
  url?: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * The same post comes in two shapes: the REST API (/feed/tag, /feed/reels_media) spells it code / image_versions2 /
 * video_versions, and the profile GraphQL spells it shortcode / display_url / video_url + is_video. Both are read.
 */
interface IgMedia {
  pk?: number | string;
  code?: string | null;
  shortcode?: string | null;
  media_type?: number; // 1 image, 2 video, 8 carousel
  image_versions2?: { candidates?: IgCandidate[] };
  display_url?: string | null;
  video_versions?: { url?: string | null }[];
  video_url?: string | null;
  is_video?: boolean;
  carousel_media?: IgMedia[];
  edge_sidecar_to_children?: { edges?: { node?: IgMedia }[] };
  user?: { username?: string; full_name?: string } | null;
  owner?: { username?: string; full_name?: string } | null;
  caption?: { text?: string | null } | null;
  edge_media_to_caption?: { edges?: { node?: { text?: string | null } }[] };
  taken_at?: number;
  taken_at_timestamp?: number;
  like_count?: number;
  edge_liked_by?: { count?: number };
  comment_count?: number;
  edge_media_to_comment?: { count?: number };
  play_count?: number;
  view_count?: number;
  product_type?: string | null; // "clips" for reels
}

interface IgProfile {
  data?: {
    user?: {
      id?: string;
      username?: string;
      edge_owner_to_timeline_media?: {
        count?: number;
        page_info?: { end_cursor?: string | null; has_next_page?: boolean };
        edges?: { node?: IgMedia }[];
      };
    } | null;
  } | null;
}

interface IgFeedPage {
  data?: {
    xdt_api__v1__feed__user_timeline_graphql_connection?: {
      edges?: { node?: IgMedia }[];
      page_info?: { end_cursor?: string | null; has_next_page?: boolean };
    } | null;
  } | null;
}

const https = (url: string | null | undefined): string | null => (url?.startsWith("https://") ? url : null);

const codeOf = (m: IgMedia): string | null => (m.code ?? m.shortcode ?? "").trim() || null;

const captionOf = (m: IgMedia): string =>
  stripHtml(m.caption?.text ?? m.edge_media_to_caption?.edges?.[0]?.node?.text);

const takenAt = (m: IgMedia): number | null => m.taken_at ?? m.taken_at_timestamp ?? null;

/** The picture or clip a post offers: the largest image candidate, and its video when it has one. */
function mediaOf(m: IgMedia): { thumbnail: string | null; video: RawItem["video"] } {
  const candidates = (m.image_versions2?.candidates ?? []).filter((c) => c.url?.startsWith("https://"));
  const best = candidates.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
  const file = https(m.video_versions?.find((v) => v.url?.startsWith("https://"))?.url) ?? https(m.video_url);
  return {
    thumbnail: https(best?.url) ?? https(m.display_url),
    video: file ? { kind: "file", url: file } : null,
  };
}

/** The first slide of a carousel (the rest stay behind the post link). */
function firstSlide(m: IgMedia): IgMedia {
  return m.carousel_media?.[0] ?? m.edge_sidecar_to_children?.edges?.[0]?.node ?? m;
}

/** One post or reel as a story; null when it has no code at all. */
export function parseIgMedia(m: IgMedia): RawItem | null {
  const code = codeOf(m);
  if (!code) return null;
  const author = m.user?.username ?? m.owner?.username ?? "";
  const caption = captionOf(m);
  const reel = m.product_type === "clips" || m.media_type === 2;
  const { thumbnail, video } = mediaOf(firstSlide(m));
  const title = clip(caption, 140) || (author ? `@${author} on Instagram` : "Instagram post");
  const metrics: RawItem["metrics"] = {};
  const score = m.like_count ?? m.edge_liked_by?.count;
  if (score) metrics.score = score;
  const comments = m.comment_count ?? m.edge_media_to_comment?.count;
  if (comments) metrics.comments = comments;
  const views = m.play_count ?? m.view_count;
  if (views) metrics.views = views;
  return {
    platform: "instagram",
    title,
    url: `https://www.instagram.com/${reel ? "reel" : "p"}/${code}/`,
    author: author ? `@${author}` : "",
    description: caption && caption !== title ? clip(caption) : "",
    publishedAt: epochIso(takenAt(m)),
    discussionUrl: null,
    video,
    thumbnail,
    metrics,
  };
}

const parseAll = (posts: readonly (IgMedia | null | undefined)[]): RawItem[] =>
  posts.map((p) => (p ? parseIgMedia(p) : null)).filter((i): i is RawItem => i !== null);

export function parseIgProfile(data: IgProfile): { items: RawItem[]; next: string | null } {
  const media = data.data?.user?.edge_owner_to_timeline_media;
  const items = parseAll((media?.edges ?? []).map((e) => e.node));
  return { items, next: media?.page_info?.has_next_page ? (media.page_info.end_cursor ?? null) : null };
}

/** The profile tab's posts (xdt_api__v1__feed__user_timeline_graphql_connection) and its next cursor. */
export function parseIgFeed(data: IgFeedPage): { items: RawItem[]; next: string | null } {
  const media = data.data?.xdt_api__v1__feed__user_timeline_graphql_connection;
  const items = parseAll((media?.edges ?? []).map((e) => e.node));
  return { items, next: media?.page_info?.has_next_page ? (media.page_info.end_cursor ?? null) : null };
}

// ---- live feed ----

/** The accounts whose posts fill the feed (INSTAGRAM_ACCOUNTS), at most MAX_ACCOUNTS of them. */
function feedAccounts(): string[] {
  return config.instagramAccounts
    .split(/[,\s]+/)
    .map((a) => a.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, ""))
    .filter(Boolean)
    .slice(0, MAX_ACCOUNTS);
}

let feedTurn = 0;

/** Accounts whose timeline ran out; deep paging moves on to the next account instead of stopping at 24 posts. */
const exhaustedAccounts = new Set<string>();

function nextAccount(current: string, accounts: string[]): string | undefined {
  const start = accounts.indexOf(current);
  for (let i = 1; i <= accounts.length; i += 1) {
    const name = accounts[(start + i) % accounts.length]!;
    if (name !== current && !exhaustedAccounts.has(name)) return name;
  }
  return undefined;
}

interface FeedCursor {
  username: string;
  after: string | null;
}

const encodeCursor = (cursor: FeedCursor): string => Buffer.from(JSON.stringify(cursor)).toString("base64url");

function decodeCursor(value: string): FeedCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString()) as FeedCursor;
    return typeof parsed.username === "string" && parsed.username ? { username: parsed.username, after: parsed.after ?? null } : null;
  } catch {
    return null;
  }
}

/** The query and variables the web app sends for a profile's posts tab. */
const profileVariables = (username: string, after: string | null) => ({
  data: {
    count: 33,
    include_reel_media_seen_timestamp: true,
    include_relationship_info: true,
    latest_besties_reel_media: true,
    latest_reel_media: true,
  },
  after,
  before: null,
  first: 33,
  last: null,
  include_multi_captions: true,
  pass_links_in_media_enabled: true,
  pass_product_tag_indicator_enabled: true,
  username,
  __relay_internal__pv__PolarisProductTagIndicatorEnabledrelayprovider: true,
  __relay_internal__pv__PolarisLinksInMediaEnabledrelayprovider: true,
  __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: true,
  __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
  __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
  __relay_internal__pv__PolarisThreadsStyleCommentsEnabledrelayprovider: false,
  __relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider: false,
});

/** One page of an account's timeline (the web app's posts-tab query). */
async function profilePage(username: string, after: string | null): Promise<{ items: RawItem[]; next: string | null }> {
  const data = await igGraphql<IgFeedPage>(PROFILE_POSTS_DOC, "PolarisProfilePostsTabContentQuery_connection", profileVariables(username, after), `${WEB}/${username}/`);
  return parseIgFeed(data);
}

/**
 * One page of an account's posts: through monid when it is set up, so the Instagram account is not used (and
 * not locked) for reading; otherwise through the account.
 */
type AccountPage = { items: RawItem[]; next: string | null };
const firstPages = new Map<string, { at: number; page: AccountPage }>();
const cookieReads: number[] = [];

async function accountPage(username: string, after: string | null, use: "feed" | "search"): Promise<AccountPage> {
  const now = Date.now();
  const hit = after ? undefined : firstPages.get(username);
  if (hit && now - hit.at < FIRST_PAGE_TTL_MS) return hit.page;
  // a server just woken from sleep can fail its first connection ("fetch failed"): one quick retry, not a 10-minute wait
  const page = await readAccount(username, after, use, now).catch(async (err: unknown) => {
    if ((err as Error).message !== "fetch failed") throw err;
    await new Promise<void>((done) => setTimeout(() => done(), NETWORK_RETRY_MS));
    return readAccount(username, after, use, Date.now());
  });
  if (!after) {
    firstPages.delete(username);
    firstPages.set(username, { at: now, page });
    if (firstPages.size > 300) firstPages.delete(firstPages.keys().next().value!);
  }
  return page;
}

/** monid while it has room; the account when monid is full or fails, within its own hourly budget and rests. */
async function readAccount(username: string, after: string | null, use: "feed" | "search", now: number): Promise<AccountPage> {
  const viaMonid = after ? after.startsWith(MONID_CURSOR) : monidHasRoom(use, now);
  let monidError: unknown = null;
  if (viaMonid) {
    try {
      const page = await monidInstagramReels(username, after?.slice(MONID_CURSOR.length) || null, use);
      return { items: page.items, next: page.next ? MONID_CURSOR + page.next : null };
    } catch (err) {
      if (after) throw err; // monid's cursor means nothing to the account
      monidError = err;
    }
  }
  if (!hasInstagram()) throw monidError ?? new Error("Instagram needs MONID_API_KEY or INSTAGRAM_SESSION_ID cookies in server/.env");
  if (now < lockedUntil) throw new Error(`Instagram: monid is full and the account rests until ${new Date(lockedUntil).toISOString().slice(11, 16)} UTC; showing saved posts`);
  while (cookieReads.length > 0 && now - cookieReads[0]! > 60 * 60_000) cookieReads.shift();
  if (cookieReads.length >= COOKIE_READ_HOUR_BUDGET) throw new Error("Instagram: monid and the account both used this hour's safe share; showing saved posts");
  cookieReads.push(now);
  try {
    return await profilePage(username, after);
  } catch (err) {
    if (LOCKED.test((err as Error).message)) lockedUntil = now + LOCK_PAUSE_MS;
    throw err;
  }
}

/**
 * Live first page: the newest posts of the next account in INSTAGRAM_ACCOUNTS (one account per refresh, so a
 * long list is read evenly instead of all at once). `cursor` continues an account's older posts.
 */
export async function fetchInstagram(cursor: string | null = null): Promise<Page> {
  const accounts = feedAccounts();
  const resumed = cursor ? decodeCursor(cursor) : null;
  // no INSTAGRAM_ACCOUNTS: each refresh takes the next interest's top account (any topic), not a fixed list
  const target = resumed ?? { username: accounts.length > 0 ? accounts[feedTurn % accounts.length]! : await topicAccount(feedTurn), after: null };
  if (!cursor) feedTurn += 1;
  const { items, next } = await accountPage(target.username, target.after, "feed");
  if (items.length === 0 && !target.after) throw new Error(`Instagram returned no posts for @${target.username} (private account, or the session is not following it)`);
  if (next) exhaustedAccounts.delete(target.username);
  else exhaustedAccounts.add(target.username);
  // A finished timeline continues with the next account's newest posts, so scrolling reads every account, not just one.
  const following = next ? null : (nextAccount(target.username, accounts) ?? null);
  return { items, next: next ? encodeCursor({ username: target.username, after: next }) : following ? encodeCursor({ username: following, after: null }) : null };
}

// ---- search ----

/** The top account for interest number `step` (wrapping), so a feed without INSTAGRAM_ACCOUNTS still covers every topic. */
async function topicAccount(step: number): Promise<string> {
  const users = await searchUsers(topicAt(step));
  if (users.length === 0) throw new Error("Instagram needs INSTAGRAM_ACCOUNTS in server/.env (e.g. INSTAGRAM_ACCOUNTS=nasa,natgeo), or the session cookies to find accounts by topic");
  return users[0]!;
}

interface IgTopSearch {
  list?: { user?: { username?: string; is_verified?: boolean }; hashtag?: { name?: string } }[];
  message?: string;
  status?: string;
}

const searchUsersCache = new Map<string, { at: number; users: string[] }>();
const verifiedUsers = new Set<string>(); // official accounts: every post counts; others only posts naming the topic

/**
 * Node's fetch always adds Sec-Fetch-Mode, which the mobile endpoint answers with "SecFetch Policy violation";
 * a plain https.get keeps the request to the headers below.
 */
function httpsJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = httpsGet(url, { headers, timeout: TIMEOUT_MS }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const status = res.statusCode ?? 0;
        if (status === 302 || status === 303) reject(new Error("Instagram search: login expired, copy fresh INSTAGRAM_SESSION_ID cookies"));
        else if (status === 401) reject(new Error("Instagram search: session rejected (401), copy fresh INSTAGRAM_SESSION_ID cookies"));
        else if (status === 429) reject(new Error("Instagram search: rate limit (429), try again shortly"));
        else if (status === 403) reject(new Error("Instagram search: checkpoint (403), clear it in the browser"));
        else if (status === 400 && Buffer.concat(chunks).toString().includes("challenge_required"))
          reject(new Error("Instagram search: challenge required, open instagram.com in the browser and confirm it is you"));
        else if (status !== 200) reject(new Error(`Instagram search HTTP ${status}`));
        else {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()) as T);
          } catch {
            reject(new Error("Instagram search: invalid JSON"));
          }
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("Instagram search timed out")));
    req.on("error", (error) => reject(error));
  });
}

/**
 * The accounts Instagram's own top search returns for a query (the endpoint the app uses; it needs a mobile
 * user agent even though the session came from the web).
 */
async function topsearchUsers(query: string): Promise<string[]> {
  const params = new URLSearchParams({ context: "blended", query, timezone_offset: "0" });
  const headers = {
    Cookie: cookieHeader(),
    "User-Agent": MOBILE_UA,
    "X-IG-App-ID": MOBILE_APP_ID,
    "X-IG-Capabilities": "36r/F/8=",
    "X-IG-Connection-Type": "WiFi",
    "X-IG-WWW-Claim": "0",
    "Accept-Language": "en-US,en;q=0.9",
    Accept: "*/*",
  };
  const data = await igQueue(() => httpsJson<IgTopSearch>(`https://i.instagram.com/api/v1/fbsearch/topsearch_flat/?${params}`, headers));
  if (data.status === "fail") throw new Error(`Instagram search: ${data.message ?? "request failed"}`);
  // verified accounts first: a short name ("ado") otherwise brings up personal accounts before the artist's
  const users = (data.list ?? []).map((entry) => entry.user).filter((u): u is { username: string; is_verified?: boolean } => Boolean(u?.username));
  for (const u of users) if (u.is_verified) verifiedUsers.add(u.username);
  return [...new Set([...users.filter((u) => u.is_verified), ...users.filter((u) => !u.is_verified)].map((u) => u.username))];
}

let lockedUntil = 0;
const topsearchTimes: number[] = [];
const LOCKED = /checkpoint|challenge|login expired|session rejected|rate limit/;

export function resetInstagramSearchGuard(): void {
  lockedUntil = 0;
  topsearchTimes.splice(0);
  searchUsersCache.clear();
  firstPages.clear();
  cookieReads.splice(0);
}

/** Asks the account, unless it is paused after a lock or has asked enough this hour. */
async function guardedTopsearch(query: string, now = Date.now()): Promise<string[]> {
  if (!hasInstagram()) throw new Error("Instagram search needs INSTAGRAM_SESSION_ID cookies to find a topic's accounts");
  if (now < lockedUntil) throw new Error(`Instagram search paused until ${new Date(lockedUntil).toISOString().slice(11, 16)} UTC: the account was locked, so it rests`);
  while (topsearchTimes.length > 0 && now - topsearchTimes[0]! > 60 * 60_000) topsearchTimes.shift();
  if (topsearchTimes.length >= TOPSEARCH_HOUR_BUDGET) throw new Error("Instagram search: enough new topics this hour, to keep the account safe");
  topsearchTimes.push(now);
  try {
    return await topsearchUsers(query);
  } catch (err) {
    if (LOCKED.test((err as Error).message)) lockedUntil = now + LOCK_PAUSE_MS;
    throw err;
  }
}

async function searchUsers(query: string): Promise<string[]> {
  const key = query.toLowerCase();
  const hit = searchUsersCache.get(key);
  if (hit && Date.now() - hit.at < TOPSEARCH_TTL_MS) return hit.users;
  const users = await guardedTopsearch(query);
  searchUsersCache.delete(key);
  searchUsersCache.set(key, { at: Date.now(), users });
  if (searchUsersCache.size > 200) searchUsersCache.delete(searchUsersCache.keys().next().value!);
  return users;
}

const userPagers = new Map<string, QueryPager<string>>();

function pagerFor(username: string): QueryPager<string> {
  let pager = userPagers.get(username);
  if (!pager) {
    pager = new QueryPager<string>();
    userPagers.set(username, pager);
    if (userPagers.size > 200) userPagers.delete(userPagers.keys().next().value!);
  }
  return pager;
}

/**
 * Live search: the query's top accounts from Instagram's top search, then each one's posts, page after page.
 * Instagram's hashtag-post search needs a signed Comet request the server cannot produce, so accounts stand in
 * for hashtags; the collected pool is searched too.
 */
export async function searchInstagram(query: string, page: number): Promise<RawItem[]> {
  // a failure is reported next to the results, which the collected pool still fills; an empty list would hide it
  let users: string[];
  let unasked: unknown = null;
  try {
    users = await searchUsers(query);
  } catch (err) {
    // no account to ask: a topic that is itself an account name (nasa, f1) still reads through monid
    const guess = query.toLowerCase().replace(/[^a-z0-9._]/g, "");
    if (!hasMonid() || !guess) throw err;
    users = [guess];
    unasked = err;
  }
  const settled = await Promise.allSettled(
    users.slice(0, SEARCH_USERS).map((username) =>
      pagerFor(username).page(`${query.toLowerCase()}\u0000${username}`, page, async (after) => accountPage(username, after ?? null, "search")),
    ),
  );
  const found = new Map<string, RawItem>();
  const picked = users.slice(0, SEARCH_USERS);
  settled.forEach((result, n) => {
    if (result.status !== "fulfilled") return;
    // a fan or news page posts about many things: keep its posts on the topic; the topic's own account keeps all
    const own = unasked !== null || verifiedUsers.has(picked[n]!);
    for (const item of own ? result.value : filterByQuery(result.value, (i) => `${i.title} ${i.description}`, query)) found.set(item.url, item);
  });
  if (found.size === 0 && unasked && page === 0) throw unasked;
  // every account failed (monid's limit, a timeout): say why instead of showing "no posts"
  const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (found.size === 0 && failed && settled.every((r) => r.status === "rejected")) throw failed.reason;
  return [...found.values()];
}
