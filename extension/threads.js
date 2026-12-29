// Threads pages -> Active News NewsItem: the reader's own home feed and Threads' search, from the JSON inside each page.
// Mirrors the server's parser (server/src/sources/threads.ts), so seen and story lookup agree.

import { webTokens } from "./facebook.js";
import { clip, scoreRaw } from "./util.js";

export const WEB = "https://www.threads.com";
export const GRAPHQL = `${WEB}/api/graphql`;
export const SEARCH_QUERY = "BarcelonaSearchResultsRefetchableWWWQuery"; // what the web app asks for when a search is scrolled
const SEARCH_DOC = "27427267016970437";
const SEARCH_COUNT = 20;

// feature switches the web app sends with every search (a missing one is "missing_required_variable_value")
const FLAGS = `
HasCommunitiesOrLoggedOut HasCommunityCustomizationPermission HasCommunityFounderCard HasWebFavicons MessagesHasLiveChatMessaging HasSERPHeader
HasMiddlemistCreation HasCommunityTopContributors HasCommunityBobbleheads HasCommunityTrendingBadging HasMiddlemistConsumption IsInternalUser
IsLoggedIn ShouldFetchPostAuthorFullName HasLocalPopularInLabel HasLocalTrendLabelInFeed HasInlineReplyComposer HasDearAlgoConsumption
HasMetaAiContentAttachments HasMWRConsumption HasEventBadge HasAMAConsumption MessagingHasMetaAIBot HasMembersOnlyReplyConsumption
QuotedPostParentCaptionEnabled HasNativeIGVideos IsSearchDiscoveryEnabled HasCommunities HasCommunityHovercards HasGameScoreShare
HasPublicViewCountCard HasRankedLists HasCommunityEntityCard HasCommunityIntroCard HasCommunityChampionCard HasScorecardCommunity
HasSportTeamAllegianceCard HasStitchedAttachment HasMessaging HasProfileUpdatePost HasLiveChatCardRedesign HasThreadsFriendsApplication
HasSpoilersDwell OptionalCookiesEnabled HasUnseenReplies IsCrawler HasDearAlgoWebProduction IsDesktop HasTopLevelSaveButton HasUFINotInterested
HasReactionsUFI HasCustomLikesConsumption HasReactionsWebRollout HasReactionsConsumption HasViewerReplied HasPrivateRepliesDeprecation
HasGhostPostEmojiActivation HasGhostPostProduction HasKeyboardShortcuts HasNewsletterLinkPreview IsLoggedOutShareTestEnabled HasAdditionalLikeCount
HasPodcastTranscriptConsumption HasPodcastV2Consumption HasInsightsMetricShareCard HasPublicViewCountShareCard HasScorecardReminder
ShouldShowFediverseM075Features
`.trim().split(/\s+/);
const RELAY = Object.fromEntries(FLAGS.map((f) => [`__relay_internal__pv__Barcelona${f}relayprovider`, f === "IsLoggedIn"]));

const https = (url) => (url?.startsWith("https://") ? url : undefined);

function parsePost(p) {
  const name = p.user?.username;
  const text = p.caption?.text?.trim();
  if (!name || !/^[\w.]+$/.test(name) || !p.code || !/^[\w-]+$/.test(p.code) || !text) return null;
  const media = p.carousel_media?.[0] ?? p;
  const video = https(media.video_versions?.[0]?.url);
  const url = `${WEB}/@${name}/post/${p.code}`;
  const metrics = {};
  if (p.like_count) metrics.score = p.like_count;
  if (p.text_post_app_info?.direct_reply_count) metrics.comments = p.text_post_app_info.direct_reply_count;
  return {
    platform: "threads",
    title: clip(text, 300),
    url,
    author: `@${name}`,
    avatar: https(p.user?.profile_pic_url),
    verified: p.user?.is_verified || undefined,
    description: text.length <= 4000 ? text : clip(text, 4000), // the whole post, line breaks and all: the story page shows it
    publishedAt: p.taken_at ? new Date(p.taken_at * 1000).toISOString() : null,
    discussionUrl: url,
    video: video ? { kind: "file", url: video } : null,
    thumbnail: https(media.image_versions2?.candidates?.[0]?.url) ?? null,
    metrics,
  };
}

/** A signed-out page carries posts too, so a login cookie alone does not make them the reader's: the page must name an account. */
export function isLoggedIn(html) {
  const user = /"CurrentUserInitialData",\[\],\{([^{}]*)\}/.exec(html)?.[1] ?? "";
  return /"(ACCOUNT_ID|USER_ID|NON_FACEBOOK_USER_ID|IG_USER_EIMU)":"?[1-9]/.test(user);
}

/** The posts of every thread in these JSON values, and where the next search page starts. Throws when they carry no post list at all. */
function read(values, now) {
  const found = new Map();
  let listed = false;
  let next = null;
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "searchResults" || key === "feedData" || key === "mediaData") listed = true; // mediaData: a profile page
      if (key === "searchResults" && child?.page_info?.has_next_page) next = child.page_info.end_cursor ?? null;
      if (key === "thread_items" && Array.isArray(child)) {
        const item = child[0]?.post && parsePost(child[0].post);
        if (item) found.set(item.url, item);
      } else walk(child);
    }
  };
  values.forEach(walk);
  if (!listed) throw new Error("Threads' page could not be read: it may have changed");
  return { items: scoreRaw([...found.values()], now), next };
}

const blocks = (html) =>
  [...html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)]
    .filter(([, block]) => /thread_items|searchResults|feedData|mediaData/.test(block))
    .map(([, block]) => JSON.parse(block));

export const pageItems = (html, now = Date.now()) => read(blocks(html), now).items;

/** The POST body for one page of a search's posts; `cursor` null = the first. */
export function searchBody(tokens, query, sessionId, cursor) {
  const variables = { query, search_surface: "default", recent: 0, serp_session_id: sessionId, first: SEARCH_COUNT, after: cursor, ...RELAY };
  return new URLSearchParams({
    fb_dtsg: tokens.fbDtsg,
    lsd: tokens.lsd,
    fb_api_req_friendly_name: SEARCH_QUERY,
    variables: JSON.stringify(variables),
    doc_id: SEARCH_DOC,
  }).toString();
}

export const graphqlItems = (text, now = Date.now()) => read([JSON.parse(text.split("\n")[0].replace(/^for \(;;\);/, ""))], now);
