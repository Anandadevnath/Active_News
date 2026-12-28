// Facebook web JSON -> Active News NewsItem, and the Facebook requests the worker sends: the reader's own News Feed
// (CometNewsFeedPaginationQuery), their Reels tab (FBUnifiedVideoContainerQuery) and Facebook's post search
// (SearchCometResultsPaginatedResultsQuery), as the web app sends them.

import { clip, find, scoreRaw } from "./util.js";

export const WEB = "https://www.facebook.com";
export const GRAPHQL = `${WEB}/api/graphql/`;
export const FEED_QUERY = "CometNewsFeedPaginationQuery";
export const FEED_DOC = "29125085703859895"; // current web build; `cursor: null` is the first page
export const SEARCH_QUERY = "SearchCometResultsPaginatedResultsQuery";
export const SEARCH_DOC = "29683516857965664";
export const REELS_QUERY = "FBUnifiedVideoContainerQuery"; // "For you" in the Reels tab of a logged-in reader; logged-out pages use another query
export const REELS_DOC = "29461920476811591";
const PAGE_COUNT = 10; // stories asked per request; the News Feed answers with two posts and a row of six reels whatever is asked, the Reels tab with up to ten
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
// the same for the Reels tab's query
const REELS_RELAY = {
  __relay_internal__pv__CometReels_enable_e2e_logging_gkrelayprovider: false,
  __relay_internal__pv__FBUnifiedVideoMediaContentContainer_comet_video_document_picture_in_picture_gkrelayprovider: false,
  __relay_internal__pv__FBUnifiedVideoMediaContentContainer_enable_chapters_pill_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoCometVideoMedia_comet_photosensitive_content_warning_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoMediaHeaderControls_enable_chapters_pill_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoMediaFooter_comet_enable_reels_ads_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoMediaFooter_organic_ad_cta_on_comet_gkrelayprovider: false,
  __relay_internal__pv__FBUnifiedVideoMediaFooter_enable_meta_ai_pill_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoMediaFooter_enable_ai_embodiment_chat_pill_gkrelayprovider: false,
  __relay_internal__pv__FBUnifiedVideoMediaFooter_enable_video_augment_pills_gkrelayprovider: true,
  __relay_internal__pv__CometFBSeries_comet_fb_series_prototype_gkrelayprovider: false,
  __relay_internal__pv__FBUnifiedVideoPlayerScrubber_fb_comet_vpv_heatmap_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoDescriptionWithEntities_comet_translations_revamp_sync_caption_with_audio_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoFeedbackBar_comet_reels_save_button_gkrelayprovider: false,
  __relay_internal__pv__usePushPipEngagementCounts_comet_video_document_picture_in_picture_gkrelayprovider: false,
  __relay_internal__pv__FBReels_enable_view_dubbed_audio_type_gkrelayprovider: true,
  __relay_internal__pv__FBUnifiedVideoMenu_fb_reels_ranking_debug_tool_gkrelayprovider: false,
  __relay_internal__pv__CometAudioLanguageUtils_comet_translations_revamp_preferred_languages_gkrelayprovider: true,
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

/** The form body for one page of the reader's Reels tab. */
export function reelsBody(tokens, userId, cursor, sessionId) {
  return form(tokens, userId, REELS_QUERY, REELS_DOC, {
    count: PAGE_COUNT,
    cursor,
    scale: 1,
    should_include_comet_reels_seo_llm_content: false,
    should_use_stream: false,
    stream_initial_count: 0,
    useDefaultActor: false,
    video_feed_context_data: {
      arltw_feed_section_type: "FB_SHORTS_CHAINING",
      client_viewer_session_id: sessionId,
      in_session_watched_video: null,
      is_async_ads_enabled: true,
      is_async_ads_headload_coupling_enabled: true,
      player_behavior: "UNIFIED_PLAYER_VDD",
      real_time_ranking_context_data: { recent_vpvs_v2: [] },
      referral_source: "fb_shorts_tab",
      request_type: "NORMAL",
      seed_video_id: null,
      shorts_search_params: {},
      surface_type: "TAB",
      tracking_code: "",
      video_channel_entry_point: "VIDEOS_TAB",
    },
    ...REELS_RELAY,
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

/** `f:<cursor>` (feed), `r:<cursor>` (Reels tab) or `s:<cursor>` (search) -> the cursor; null = the first page; undefined = refused. */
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
  const author = find(bag, "actors", (a) => Array.isArray(a) && typeof a[0]?.name === "string")?.[0].name ?? ["owning_profile", "video_owner"].map((key) => find(bag, key, (p) => typeof p?.name === "string")?.name).find(Boolean) ?? "";
  // the picture sits on a second copy of the author (the header's), so match it by name: never a sharer's or a commenter's
  const pictureOf = (p) => (p?.name === author ? https(p.profile_picture?.uri ?? p.displayPicture?.uri) : null);
  const avatar = author
    ? pictureOf(find(bag, "actors", (a) => Array.isArray(a) && pictureOf(a[0]))?.[0]) ?? ["owning_profile", "video_owner"].map((key) => pictureOf(find(bag, key, pictureOf))).find(Boolean)
    : null;
  const written = (find(bag, "message", (m) => typeof m?.text === "string" && m.text.trim() !== "")?.text ?? "").trim();
  const message = clip(written, 4000);
  const headlineText = find(bag, "title", (t) => typeof t?.text === "string" && t.text.trim() !== "")?.text ?? "";
  const videoUrl = https(find(attachments, "browser_native_hd_url", https) ?? find(attachments, "browser_native_sd_url", https) ?? find(attachments, "playable_url", https));
  const title = clip(message, 140) || clip(headlineText, 140) || (author ? `${author} on Facebook` : videoUrl ? "Facebook video" : "Facebook post");
  let thumbnail = null;
  for (const key of ["photo_image", "viewer_image", "large_share_image", "flexible_height_share_image", "image"]) {
    thumbnail = https(find(attachments, key, (v) => https(v?.uri))?.uri);
    if (thumbnail) break;
  }
  const metrics = {};
  const reactions = ["reaction_count", "unified_reactors"].map((key) => find(bag, key, (v) => typeof v?.count === "number")?.count).find(Boolean);
  if (reactions) metrics.score = reactions;
  const comments = find(bag, "comments", (v) => typeof v?.total_count === "number")?.total_count ?? find(bag, "total_comment_count", Number.isFinite);
  if (comments) metrics.comments = comments;
  const seconds = find(bag, "creation_time", Number.isFinite) ?? find(bag, "publish_time", Number.isFinite);
  return {
    platform: "facebook",
    title,
    url,
    author,
    ...(avatar && { avatar }),
    // the whole post, with its own line breaks: the story page shows it all
    description: message && message !== title ? (written.length <= 4000 ? written : message) : "",
    publishedAt: seconds ? new Date(seconds * 1000).toISOString() : null,
    discussionUrl: null,
    video: videoUrl ? { kind: "file", url: videoUrl } : null,
    thumbnail,
    metrics,
  };
}

const videoId = (o) => /\/(?:reel|videos)\/(\d+)/.exec(find(o, "permalink_url", fbUrl))?.[1];

/** The reels row between the News Feed's posts, as posts; one without a link or a file that plays is left out. */
const reels = (row) =>
  (row.showcase_item ?? [])
    .map((item) => parseStory({ post_id: videoId(item), attachments: [item?.attachment], item }))
    .filter((i) => i?.video);

function toPage(edges, pageInfo, kind, now) {
  const seen = new Set();
  const posts = (edges ?? [])
    .flatMap((e) => (e?.node?.__typename === "ShowcaseFeedUnit" ? reels(e.node) : [parseStory(e?.node?.__typename === "Story" || kind === "s" ? e : null)]))
    .filter((i) => i !== null && !seen.has(i.url) && seen.add(i.url));
  const end = pageInfo?.has_next_page ? pageInfo.end_cursor : null;
  return { items: scoreRaw(posts, now), next: typeof end === "string" && CURSOR_RE.test(end) ? `${kind}:${end}` : null };
}

/** A News Feed answer as NewsItems plus the next cursor. */
export function feedItems(json, now = Date.now()) {
  const feed = json?.data?.viewer?.news_feed;
  return toPage(feed?.edges, feed?.page_info, "f", now);
}

/**
 * A Reels tab answer as NewsItems plus the next cursor. Its first line holds the videos; who posted each, the text, the date and the
 * counts come in later lines, each with its place (`path`).
 */
export function reelItems(text, now = Date.now()) {
  const feed = firstLine(text)?.data?.viewer?.video_feed_unit_feed;
  const edges = (feed?.edges ?? []).map((e) => ({ post_id: videoId(e), ...e, told: [] }));
  for (const line of text.split("\n").slice(1)) {
    const { path, data } = line.trim() ? JSON.parse(line) : {};
    if (path?.length === 5 && path[2] === "edges" && path[4] === "node") edges[path[3]]?.told.push(data);
  }
  return toPage(edges.filter((e) => !find(e, "sponsored_data", Boolean)), feed?.page_info, "r", now);
}

/** A post-search answer as NewsItems plus the next cursor. */
export function searchItems(json, now = Date.now()) {
  const results = json?.data?.serpResponse?.results;
  return toPage(results?.edges, results?.page_info, "s", now);
}
