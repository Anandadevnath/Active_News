// Instagram web JSON -> Active News NewsItem, and the Instagram requests the worker sends. Mirrors parseIgMedia /
// parseIgFeed / webTokens / profileVariables in server/src/sources/instagram.ts and stripHtml in server/src/media.ts.

import { clip, decodeEntities, find, scoreRaw } from "./util.js";

export const WEB = "https://www.instagram.com";
export const GRAPHQL = `${WEB}/api/graphql`;
export const IG_APP_ID = "936619743392459"; // Instagram web's public app id, sent by every browser request
export const PROFILE_POSTS_DOC = "29059488230420563"; // PolarisProfilePostsTabContentQuery_connection (current web build)
export const PROFILE_POSTS_QUERY = "PolarisProfilePostsTabContentQuery_connection";

// The public accounts the feed reads, one per refresh, taking turns. Edit, then `npm run pack:extension`.
export const INSTAGRAM_ACCOUNTS = ["natgeo", "nasa", "bbcnews", "espn", "reuters", "time"];

// The reader's own home feed (the posts of the accounts they follow), the query the web app sends to /graphql/query.
export const HOME_URL = `${WEB}/graphql/query`;
export const HOME_DOC = "41037008622611514"; // PolarisFeedRootPaginationCachedQuery_subscribe (current web build); `after: null` is the first page
export const HOME_QUERY = "PolarisFeedRootPaginationCachedQuery_subscribe";
const HOME_FEED = "xdt_api__v1__feed__timeline__connection"; // where an answer holds the feed
const HOME_CURSOR_RE = /^([hn]):([A-Za-z0-9+/=_-]{1,20000})?$/;

const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const END_CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,400}$/;

export function stripHtml(html) {
  return decodeEntities((html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).trim();
}

const https = (url) => (typeof url === "string" && url.startsWith("https://") ? url : null);
const codeOf = (m) => (m.code ?? m.shortcode ?? "").trim() || null;
const captionOf = (m) => stripHtml(m.caption?.text ?? m.edge_media_to_caption?.edges?.[0]?.node?.text);
const takenAt = (m) => m.taken_at ?? m.taken_at_timestamp ?? null;

/** The picture or clip a post offers: the largest image candidate, and its video when it has one. */
function mediaOf(m) {
  const candidates = (m.image_versions2?.candidates ?? []).filter((c) => c.url?.startsWith("https://"));
  const best = candidates.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
  const file = https(m.video_versions?.find((v) => v.url?.startsWith("https://"))?.url) ?? https(m.video_url);
  return { thumbnail: https(best?.url) ?? https(m.display_url), video: file ? { kind: "file", url: file } : null };
}

const firstSlide = (m) => m.carousel_media?.[0] ?? m.edge_sidecar_to_children?.edges?.[0]?.node ?? m;

/** One post or reel as a story; null when it has no code at all. */
export function parseIgMedia(m) {
  const code = codeOf(m);
  if (!code) return null;
  const author = m.user?.username ?? m.owner?.username ?? "";
  const caption = captionOf(m);
  const reel = m.product_type === "clips" || m.media_type === 2;
  const { thumbnail, video } = mediaOf(firstSlide(m));
  const title = clip(caption, 140) || (author ? `@${author} on Instagram` : "Instagram post");
  const metrics = {};
  const score = m.like_count ?? m.edge_liked_by?.count;
  if (score) metrics.score = score;
  const comments = m.comment_count ?? m.edge_media_to_comment?.count;
  if (comments) metrics.comments = comments;
  const views = m.play_count ?? m.view_count;
  if (views) metrics.views = views;
  const seconds = takenAt(m);
  const avatar = https(m.user?.profile_pic_url ?? m.owner?.profile_pic_url);
  return {
    platform: "instagram",
    title,
    url: `https://www.instagram.com/${reel ? "reel" : "p"}/${code}/`,
    author: author ? `@${author}` : "",
    ...(avatar && { avatar }),
    description: caption && caption !== title ? clip(caption) : "",
    publishedAt: seconds ? new Date(seconds * 1000).toISOString() : null,
    discussionUrl: null,
    video,
    thumbnail,
    metrics,
  };
}

/** The profile tab's posts (xdt_api__v1__feed__user_timeline_graphql_connection) and its next cursor. */
export function parseIgFeed(data) {
  const media = data?.data?.xdt_api__v1__feed__user_timeline_graphql_connection;
  const items = (media?.edges ?? []).map((e) => (e?.node ? parseIgMedia(e.node) : null)).filter((i) => i !== null);
  return { items, next: media?.page_info?.has_next_page ? (media.page_info.end_cursor ?? null) : null };
}

/** The tokens the web app sends with its api/graphql queries, read from the logged-in start page; null when logged out. */
export function webTokens(html) {
  const grab = (re) => html.match(re)?.[1];
  const fbDtsg = grab(/"DTSGInitialData",\[\],\{[^{}]*"token":"([^"]+)"/);
  const lsd = grab(/"LSD",\[\],\{[^{}]*"token":"([^"]+)"/);
  const av = grab(/"IG_USER_EIMU":"?(\d+)/);
  return fbDtsg && lsd && av ? { fbDtsg, lsd, av } : null;
}

const jazoest = (fbDtsg) => `2${[...fbDtsg].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)}`;

/** The form body the web app posts for one page of an account's posts tab. */
export function profileBody(tokens, username, after) {
  const variables = {
    data: { count: 12, include_reel_media_seen_timestamp: true, include_relationship_info: true, latest_besties_reel_media: true, latest_reel_media: true },
    after,
    before: null,
    first: 12,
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
  };
  return new URLSearchParams({
    av: tokens.av,
    __d: "www",
    __user: "0",
    __a: "1",
    __req: "1",
    fb_dtsg: tokens.fbDtsg,
    jazoest: jazoest(tokens.fbDtsg),
    lsd: tokens.lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: PROFILE_POSTS_QUERY,
    server_timestamps: "true",
    variables: JSON.stringify(variables),
    doc_id: PROFILE_POSTS_DOC,
  }).toString();
}

/**
 * The feed position the page hands back: null = the newest posts of account `turn` (the worker takes turns);
 * `i:<start>:<n>:<cursor>` = account n (older posts when there is a cursor) in a visit that began at account start.
 * Anything else is refused (null).
 */
export function parseFeedCursor(after, turn) {
  const count = INSTAGRAM_ACCOUNTS.length;
  if (after === null || after === undefined) return { start: turn % count, index: turn % count, after: null };
  const m = typeof after === "string" ? /^i:(\d{1,2}):(\d{1,2}):(.*)$/s.exec(after) : null;
  if (!m || Number(m[1]) >= count || Number(m[2]) >= count || (m[3] && !END_CURSOR_RE.test(m[3]))) return null;
  return { start: Number(m[1]), index: Number(m[2]), after: m[3] || null };
}

/** The position after a page: older posts of the same account, else the next account's newest; null after all of them. */
export function nextFeedCursor(position, endCursor) {
  const { start, index } = position;
  if (endCursor && END_CURSOR_RE.test(endCursor)) return `i:${start}:${index}:${endCursor}`;
  const following = (index + 1) % INSTAGRAM_ACCOUNTS.length;
  return following === start ? null : `i:${start}:${following}:`;
}

export const validUsername = (name) => typeof name === "string" && USERNAME_RE.test(name);

/** A parsed posts-tab answer as NewsItems. */
export function feedItems(data, now = Date.now()) {
  const page = parseIgFeed(data);
  return { items: scoreRaw(page.items, now), next: page.next };
}

/** The form body the web app posts for one page of the reader's home feed, or of its "Following" view (newest first). */
export function homeBody(tokens, { after, variant }, deviceId) {
  const variables = {
    after,
    before: null,
    data: { device_id: deviceId, is_async_ads_double_request: "0", is_async_ads_in_headload_enabled: "0", is_async_ads_rti: "0", rti_delivery_backend: "0" },
    first: 50, // ~24 posts of followed accounts a request (12 gives 7), the rest suggested posts and ads. Each request costs ~2 s whatever it asks for
    last: null,
    variant,
    __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
    __relay_internal__pv__PolarisProductTagIndicatorEnabledrelayprovider: true,
    __relay_internal__pv__PolarisLinksInMediaEnabledrelayprovider: true,
    __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: false,
    __relay_internal__pv__PolarisFeaturesViewCountEnabledrelayprovider: true,
    __relay_internal__pv__PolarisThreadsStyleCommentsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider: false,
    __relay_internal__pv__PolarisLegalReportEnabledrelayprovider: false,
    __relay_internal__pv__PolarisAdDebugToolEnabledrelayprovider: false,
    __relay_internal__pv__PolarisSuggestedUserFeedUnitCardsEnabledrelayprovider: true,
  };
  return new URLSearchParams({
    av: tokens.av,
    __d: "www",
    __user: "0",
    __a: "1",
    __req: "1",
    fb_dtsg: tokens.fbDtsg,
    jazoest: jazoest(tokens.fbDtsg),
    lsd: tokens.lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: HOME_QUERY,
    server_timestamps: "true",
    variables: JSON.stringify(variables),
    doc_id: HOME_DOC,
  }).toString();
}

/** The post of one feed entry: at `media`, or at `explore_story` when Instagram suggests it from an account the reader does not follow. Ads, account cards and the end marker give null. */
function postOf(node) {
  const media = node?.media ?? node?.explore_story?.media;
  return media && !node.ad ? parseIgMedia(media) : null;
}

/** A home-feed answer as NewsItems, plus the next cursor. */
export function homeItems(data, variant = "home", now = Date.now()) {
  const conn = data?.data?.[HOME_FEED];
  const posts = (conn?.edges ?? []).map((e) => postOf(e?.node)).filter((i) => i !== null);
  const end = conn?.page_info?.has_next_page ? conn.page_info.end_cursor : null;
  return { items: scoreRaw(posts, now), next: typeof end === "string" && /^[A-Za-z0-9+/=_-]{1,20000}$/.test(end) ? `${variant === "following" ? "n" : "h"}:${end}` : null };
}

/** The home feed's first posts out of the logged-in start page, which holds them for its first screen; none when it does not. */
export function firstScreen(html, now = Date.now()) {
  for (const [, json] of html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)) {
    if (!json.includes(HOME_FEED)) continue;
    try {
      const { items } = homeItems({ data: { [HOME_FEED]: find(JSON.parse(json), HOME_FEED) } }, "home", now);
      if (items.length > 0) return items;
    } catch {} // not the JSON it was: the feed is asked for as before
  }
  return [];
}

/** `h:<cursor>` is a page of the home feed and `n:<cursor>` one of "Following"; null = the first page of the one the sort asks for. Anything else is refused (undefined). */
export function parseHomeCursor(after, sort) {
  if (after === null || after === undefined) return { after: null, variant: sort === "latest" ? "following" : "home" };
  const m = typeof after === "string" ? HOME_CURSOR_RE.exec(after) : null;
  return m ? { after: m[2] ?? null, variant: m[1] === "n" ? "following" : "home" } : undefined;
}

// Topic search: the web app's search box (PolarisSearchBoxRefetchableQuery) answers a topic with its top accounts.
export const SEARCH_DOC = "27706427925724183";
export const SEARCH_QUERY = "PolarisSearchBoxRefetchableQuery";
const SEARCH_ACCOUNTS = 8;

/** The form body the web app posts for one search-box query. */
export function searchBody(tokens, query, sessionId) {
  return new URLSearchParams({
    av: tokens.av,
    __d: "www",
    __user: "0",
    __a: "1",
    __req: "1",
    fb_dtsg: tokens.fbDtsg,
    jazoest: jazoest(tokens.fbDtsg),
    lsd: tokens.lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: SEARCH_QUERY,
    server_timestamps: "true",
    variables: JSON.stringify({ data: { context: "blended", include_reel: "true", query, rank_token: "", search_session_id: sessionId, search_surface: "web_top_search" }, hasQuery: true }),
    doc_id: SEARCH_DOC,
  }).toString();
}

/** The top accounts of a search answer: { username, verified }, at most SEARCH_ACCOUNTS. */
export function searchAccounts(data) {
  const users = data?.data?.xdt_api__v1__fbsearch__topsearch_connection?.users ?? [];
  return users
    .map((u) => ({ username: u?.user?.username, verified: u?.user?.is_verified === true }))
    .filter((u) => validUsername(u.username))
    .slice(0, SEARCH_ACCOUNTS);
}

/** Whether a story names the topic: a verified (official) account keeps every post, any other keeps only posts that do. */
export function onTopic(item, query, verified) {
  if (verified) return true;
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
  const text = `${item.title} ${item.description ?? ""}`.toLowerCase();
  return words.length === 0 || words.some((w) => text.includes(w));
}

const SEARCH_CURSOR_RE = /^s:(\d{1,2})$/;
/** Search position: null = the first accounts; `s:<n>` = from account n. Anything else is refused (undefined). */
export function parseSearchCursor(after) {
  if (after === null || after === undefined) return 0;
  const m = typeof after === "string" ? SEARCH_CURSOR_RE.exec(after) : null;
  return m ? Number(m[1]) : undefined;
}

// Topic search, the way the web app's search page does it: Instagram's own post search (PolarisKeywordSearchExplorePage*).
// The first page and every later page are different queries; a later one carries the previous page's end cursor.
export const KEYWORD_QUERY = "PolarisKeywordSearchExplorePageRelayQuery";
export const KEYWORD_DOC = "29404914069173580";
export const KEYWORD_PAGE_QUERY = "PolarisKeywordSearchExplorePageRelayPaginationQuery";
export const KEYWORD_PAGE_DOC = "30789496420650397";
const KEYWORD_CURSOR_RE = /^k:([A-Za-z0-9+/=_-]{1,20000})$/;

/** Search position: null = the first page; `k:<cursor>` = the page after that cursor. Anything else is refused (undefined). */
export function parseKeywordCursor(after) {
  if (after === null || after === undefined) return { after: null };
  const m = typeof after === "string" ? KEYWORD_CURSOR_RE.exec(after) : null;
  return m ? { after: m[1] } : undefined;
}

/** The friendly name and form body for one page of a topic search. */
export function keywordRequest(tokens, query, after, sessionId) {
  const first = after === null;
  const variables = first ? { query, search_session_id: sessionId, serp_session_id: sessionId } : { after, first: 24, query, search_session_id: sessionId, serp_session_id: sessionId };
  const friendly = first ? KEYWORD_QUERY : KEYWORD_PAGE_QUERY;
  const body = new URLSearchParams({
    av: tokens.av,
    __d: "www",
    __user: "0",
    __a: "1",
    __req: "1",
    fb_dtsg: tokens.fbDtsg,
    jazoest: jazoest(tokens.fbDtsg),
    lsd: tokens.lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: friendly,
    server_timestamps: "true",
    variables: JSON.stringify(variables),
    doc_id: first ? KEYWORD_DOC : KEYWORD_PAGE_DOC,
  }).toString();
  return { friendly, body };
}

/** A topic-search answer as NewsItems: the posts in its media grids (the header and account units carry none), plus the next cursor. */
export function keywordItems(data, now = Date.now()) {
  const conn = data?.data?.xdt_fbsearch__top_serp_graphql;
  const posts = (conn?.edges ?? []).flatMap((e) => e?.node?.items ?? []).map((m) => (m ? parseIgMedia(m) : null)).filter((i) => i !== null);
  const end = conn?.page_info?.has_next_page ? conn.page_info.end_cursor : null;
  return { items: scoreRaw(posts, now), next: typeof end === "string" && /^[A-Za-z0-9+/=_-]{1,20000}$/.test(end) ? `k:${end}` : null };
}
