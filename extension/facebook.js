// Facebook web JSON -> Active News NewsItem, and the Facebook requests the worker sends: the reader's own News Feed
// (CometNewsFeedPaginationQuery) and Facebook's post search (SearchCometResultsPaginatedResultsQuery), as the web app sends them.

import { clip, scoreRaw } from "./reddit.js";

export const WEB = "https://www.facebook.com";
export const GRAPHQL = `${WEB}/api/graphql/`;
export const FEED_QUERY = "CometNewsFeedPaginationQuery";
export const FEED_DOC = "29125085703859895"; // current web build; `cursor: null` is the first page
export const SEARCH_QUERY = "SearchCometResultsPaginatedResultsQuery";
export const SEARCH_DOC = "29683516857965664";
const PAGE_COUNT = 10; // stories asked per request; Facebook adds ads and suggestions, which are dropped
const CURSOR_RE = /^[\x20-\x7e]{1,20000}$/; // Facebook's own opaque cursor: it only goes back into the JSON variables

/** The tokens the web app sends with its GraphQL queries, read from the logged-in start page; null when logged out. */
export function webTokens(html) {
  const grab = (re) => html.match(re)?.[1];
  const fbDtsg = grab(/"DTSGInitialData",\[\],\{[^{}]*"token":"([^"]+)"/);
  const lsd = grab(/"LSD",\[\],\{[^{}]*"token":"([^"]+)"/);
  return fbDtsg && lsd ? { fbDtsg, lsd } : null;
}

const jazoest = (fbDtsg) => `2${[...fbDtsg].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)}`;

// feature switches the web app sends with every story query (a missing one is "missing_required_variable_value")
const RELAY = {
  __relay_internal__pv__GHLShouldChangeSponsoredAuctionDistanceFieldNamerelayprovider: true,
  __relay_internal__pv__GHLShouldUseSponsoredAuctionLabelFieldNameV1relayprovider: true,
  __relay_internal__pv__GHLShouldUseSponsoredAuctionLabelFieldNameV2relayprovider: false,
  __relay_internal__pv__GHLShouldChangeSponsoredDataFieldNamerelayprovider: true,
  __relay_internal__pv__GHLShouldChangeAdIdFieldNamerelayprovider: true,
  __relay_internal__pv__CometAdsSlotFillLoggingEnabledrelayprovider: false,
  __relay_internal__pv__CometFeedStory_enable_reactor_facepilerelayprovider: false,
  __relay_internal__pv__CometFeedStory_enable_post_permalink_white_space_clickrelayprovider: false,
  __relay_internal__pv__CometUFICommentActionLinksRewriteEnabledrelayprovider: false,
  __relay_internal__pv__IsWorkUserrelayprovider: false,
  __relay_internal__pv__CometUFICommentAvatarStickerAnimatedImagerelayprovider: false,
  __relay_internal__pv__CometUFICommentActionLinkStableIDsrelayprovider: false,
  __relay_internal__pv__ShowWorkplaceAgentAttributionrelayprovider: false,
  __relay_internal__pv__TestPilotShouldIncludeDemoAdUseCaserelayprovider: false,
  __relay_internal__pv__FBReels_deprecate_short_form_video_context_gkrelayprovider: true,
  __relay_internal__pv__CometUFI_dedicated_comment_routable_dialog_gkrelayprovider: true,
  __relay_internal__pv__FBReels_enable_view_dubbed_audio_type_gkrelayprovider: true,
  __relay_internal__pv__CometFeedShareMedia_shouldPrefetchShareImagerelayprovider: false,
  __relay_internal__pv__CometImmersivePhotoCanUserDisable3DMotionrelayprovider: false,
  __relay_internal__pv__WorkCometIsEmployeeGKProviderrelayprovider: false,
  __relay_internal__pv__IsMergQAPollsrelayprovider: false,
  __relay_internal__pv__FBReelsMediaFooter_comet_enable_reels_ads_gkrelayprovider: true,
  __relay_internal__pv__CometUFIReactionsEnableShortNamerelayprovider: false,
  __relay_internal__pv__CometUFICommentAutoTranslationTyperelayprovider: "AUTO_TRANSLATE",
  __relay_internal__pv__GeminiUFISaveToKnowledgeHubGKrelayprovider: false,
  __relay_internal__pv__CometUFIShareActionMigrationrelayprovider: true,
  __relay_internal__pv__CometUFISingleLineUFIrelayprovider: true,
  __relay_internal__pv__relay_provider_comet_ufi_ssr_seo_deferrelayprovider: true,
  __relay_internal__pv__FBReelsIFUTileContent_reelsIFUPlayOnHoverrelayprovider: true,
  __relay_internal__pv__GroupsCometGYSJFeedItemHeightrelayprovider: 206,
  __relay_internal__pv__StoriesShouldEnablePhotosensitiveContentWarningrelayprovider: true,
  __relay_internal__pv__ShouldEnableBakedInTextStoriesrelayprovider: false,
  __relay_internal__pv__StoriesShouldIncludeFbNotesrelayprovider: true,
};

function form(tokens, userId, friendly, doc, variables) {
  return new URLSearchParams({
    av: userId,
    __user: userId,
    __a: "1",
    __req: "a",
    dpr: "1",
    fb_dtsg: tokens.fbDtsg,
    jazoest: jazoest(tokens.fbDtsg),
    lsd: tokens.lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: friendly,
    server_timestamps: "true",
    variables: JSON.stringify(variables),
    doc_id: doc,
  }).toString();
}

/** The form body for one page of the reader's News Feed. */
export function feedBody(tokens, userId, cursor, clientQueryId) {
  return form(tokens, userId, FEED_QUERY, FEED_DOC, {
    RELAY_INCREMENTAL_DELIVERY: false,
    clientQueryId,
    clientSession: null,
    connectionClass: "EXCELLENT",
    count: PAGE_COUNT,
    cursor,
    experimentalValues: null,
    feedLocation: "NEWSFEED",
    feedStyle: "DEFAULT",
    feedbackSource: 1,
    focusCommentID: null,
    orderby: ["TOP_STORIES"],
    privacySelectorRenderLocation: "COMET_STREAM",
    recentVPVs: [],
    referringStoryRenderLocation: null,
    refreshMode: "AUTO",
    renderLocation: "homepage_stream",
    scale: 1,
    shouldChangeBRSLabelFieldName: false,
    shouldObfuscateCategoryField: true,
    shouldUseBRSLabelFieldNameV1: false,
    shouldUseBRSLabelFieldNameV2: false,
    spfSignals: null,
    useDefaultActor: false,
    ...RELAY,
  });
}

/** The form body for one page of a post search. */
export function searchBody(tokens, userId, query, cursor, sessionId) {
  return form(tokens, userId, SEARCH_QUERY, SEARCH_DOC, {
    allow_streaming: false,
    args: {
      callsite: "COMET_GLOBAL_SEARCH",
      config: { exact_match: false, high_confidence_config: null, intercept_config: null, sts_disambiguation: null, watch_config: null },
      context: { bsid: sessionId, tsid: null },
      experience: { client_defined_experiences: ["ADS_PARALLEL_FETCH"], encoded_server_defined_params: null, fbid: null, type: "GLOBAL_SEARCH" },
      filters: [],
      text: query,
    },
    count: PAGE_COUNT,
    cursor,
    feedLocation: "SEARCH",
    feedbackSource: 23,
    fetch_filters: true,
    focusCommentID: null,
    locale: null,
    privacySelectorRenderLocation: "COMET_STREAM",
    referringStoryRenderLocation: null,
    renderLocation: "search_results_page",
    scale: 1,
    stream_initial_count: 0,
    useDefaultActor: false,
    __relay_internal__pv__SearchCometRelatedSearchThumbnailDesignrelayprovider: true,
    ...RELAY,
  });
}

/** `f:<cursor>` (feed) or `s:<cursor>` (search) -> the cursor; null = the first page; undefined = refused. */
export function parseCursor(after, kind) {
  if (after === null || after === undefined) return null;
  if (typeof after !== "string" || !after.startsWith(`${kind}:`)) return undefined;
  const cursor = after.slice(2);
  return CURSOR_RE.test(cursor) ? cursor : undefined;
}

/** An answer's first JSON line (the rest are deferred patches); throws Facebook's own error message. */
export function firstLine(text) {
  const json = JSON.parse(text.split("\n")[0].replace(/^for \(;;\);/, ""));
  if (!json?.data && json?.errors?.length) throw new Error(`Facebook: ${String(json.errors[0]?.message ?? "error").slice(0, 160)}`);
  return json;
}

// ---- parsing ----

/** The first value stored under `key` anywhere in `o` that passes `ok`. */
function find(o, key, ok = () => true, depth = 0) {
  if (!o || typeof o !== "object" || depth > 18) return undefined;
  if (!Array.isArray(o) && key in o && ok(o[key])) return o[key];
  for (const v of Array.isArray(o) ? o : Object.values(o)) {
    const hit = v && typeof v === "object" ? find(v, key, ok, depth + 1) : undefined;
    if (hit !== undefined) return hit;
  }
  return undefined;
}

const https = (v) => (typeof v === "string" && v.startsWith("https://") ? v : null);
const fbUrl = (v) => (typeof v === "string" && /^https:\/\/(www\.)?facebook\.com\//.test(v) ? v : null);
const AD_STYLE = /AdStyle|ShareAd|Sponsored/;

function hasAd(attachments) {
  const walk = (o, depth = 0) => !!o && typeof o === "object" && depth < 12 && (typeof o.__typename === "string" && AD_STYLE.test(o.__typename) || Object.values(o).some((v) => walk(v, depth + 1)));
  return walk(attachments);
}

/** One post as a story from any object that holds it (a News Feed node or a search result); null for ads, suggestions and the rest. */
export function parseStory(bag) {
  const postId = find(bag, "post_id", (v) => typeof v === "string" && /^\d+$/.test(v));
  if (!postId) return null;
  const attachments = find(bag, "attachments", Array.isArray);
  if (hasAd(attachments)) return null;
  const url = fbUrl(find(bag, "wwwURL", fbUrl) ?? find(bag, "permalink_url", fbUrl)) ?? `${WEB}/${postId}`;
  const author = find(bag, "actors", (a) => Array.isArray(a) && typeof a[0]?.name === "string")?.[0].name ?? find(bag, "owning_profile", (p) => typeof p?.name === "string")?.name ?? "";
  const message = clip(find(bag, "message", (m) => typeof m?.text === "string" && m.text.trim() !== "")?.text ?? "", 4000);
  const headlineText = find(bag, "title", (t) => typeof t?.text === "string" && t.text.trim() !== "")?.text ?? "";
  const title = clip(message, 140) || clip(headlineText, 140) || (author ? `${author} on Facebook` : "Facebook post");
  let thumbnail = null;
  for (const key of ["photo_image", "viewer_image", "large_share_image", "flexible_height_share_image", "image"]) {
    thumbnail = https(find(attachments, key, (v) => https(v?.uri))?.uri);
    if (thumbnail) break;
  }
  const videoUrl = https(find(attachments, "browser_native_hd_url", https) ?? find(attachments, "browser_native_sd_url", https) ?? find(attachments, "playable_url", https));
  const metrics = {};
  const reactions = find(bag, "reaction_count", (v) => typeof v?.count === "number")?.count;
  if (reactions) metrics.score = reactions;
  const comments = find(bag, "comments", (v) => typeof v?.total_count === "number")?.total_count;
  if (comments) metrics.comments = comments;
  const seconds = find(bag, "creation_time", Number.isFinite);
  return {
    platform: "facebook",
    title,
    url,
    author,
    description: message && message !== title ? clip(message) : "",
    publishedAt: seconds ? new Date(seconds * 1000).toISOString() : null,
    discussionUrl: null,
    video: videoUrl ? { kind: "file", url: videoUrl } : null,
    thumbnail,
    metrics,
  };
}

function toPage(edges, pageInfo, kind, now) {
  const seen = new Set();
  const posts = (edges ?? []).map((e) => parseStory(e?.node?.__typename === "Story" || kind === "s" ? e : null)).filter((i) => i !== null && !seen.has(i.url) && seen.add(i.url));
  const end = pageInfo?.has_next_page ? pageInfo.end_cursor : null;
  return { items: scoreRaw(posts, now), next: typeof end === "string" && CURSOR_RE.test(end) ? `${kind}:${end}` : null };
}

/** A News Feed answer as NewsItems plus the next cursor. */
export function feedItems(json, now = Date.now()) {
  const feed = json?.data?.viewer?.news_feed;
  return toPage(feed?.edges, feed?.page_info, "f", now);
}

/** A post-search answer as NewsItems plus the next cursor. */
export function searchItems(json, now = Date.now()) {
  const results = json?.data?.serpResponse?.results;
  return toPage(results?.edges, results?.page_info, "s", now);
}
