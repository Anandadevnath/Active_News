// X (Twitter) timeline JSON -> Active News NewsItem, and the X requests the worker sends. Mirrors parseTweet /
// parseTimeline and the request shapes in server/src/sources/x.ts, and headline in server/src/media.ts; keep in sync.

import { clip, decodeEntities, scoreRaw } from "./util.js";

// X web's public app token, the same one every browser sends
export const BEARER = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
export const API_DOC = "https://cdn.jsdelivr.net/gh/fa0311/TwitterInternalAPIDocument@master/docs/json/API.json";
export const APP_SHELL = "https://x.com/i/jf/"; // the page the transaction-id signer reads its keys from
const TITLE_MAX = 140;
const HOME_COUNT = 20;
const LIST_COUNT = 40;
// The feed reads a few pages of the reader's own "For you" timeline, then the topic lists in turn (lists, not search:
// X allows 500 list reads per 15 min but only 50 searches)
export const HOME_PAGES = 3;

// keep in sync with `xList` in server/src/sources/interests.ts (x.test.js checks)
export const X_LISTS = ["980264908536266752", "1327301764786257921", "1179844739765620744", "1227426", "989664780314071041", "904899966346305536", "1477278377900113922", "1398518972870541312", "1510243728203698181", "1444673932817272833", "725350014176903168", "1413171926311346182", "1406500915511586819", "232860007", "1287046177582542848"];

/** Last known ids (Dec 2026); the live document replaces them. */
export const FALLBACK_IDS = {
  HomeTimeline: "KmJCeZ__ef1fNos7tKN_fg",
  HomeLatestTimeline: "wMAJeFu5zFKGqVJYUtf1KA",
  ListLatestTweetsTimeline: "UMc_lPEeKz_WiKSY8ZT7yw",
  SearchTimeline: "vLHjqbDv7TPFMBkIIO1nOA",
  TweetDetail: "lAupyVZsL-_LtGuRfwzAaQ",
  UserByScreenName: "AMIBMjtxEEATh4z8V9GtRg",
  UserTweets: "mN2hRhHZqFTDnh7vOo1O7A",
};
export const FALLBACK_FEATURES = Object.fromEntries(
  [
    "rweb_cashtags_enabled", "profile_label_improvements_pcf_label_in_post_enabled", "responsive_web_profile_redirect_enabled",
    "creator_subscriptions_tweet_preview_api_enabled", "responsive_web_graphql_timeline_navigation_enabled",
    "communities_web_enable_tweet_community_results_fetch", "c9s_tweet_anatomy_moderator_badge_enabled", "articles_preview_enabled",
    "responsive_web_edit_tweet_api_enabled", "graphql_is_translatable_rweb_tweet_is_translatable_enabled", "view_counts_everywhere_api_enabled",
    "longform_notetweets_consumption_enabled", "responsive_web_twitter_article_tweet_consumption_enabled", "freedom_of_speech_not_reach_fetch_enabled",
    "standardized_nudges_misinfo", "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled", "longform_notetweets_rich_text_read_enabled",
  ].map((k) => [k, true]),
);

/** A post's first sentence when it is a readable headline (20-limit chars), else its clipped text. */
export function headline(text, limit = TITLE_MAX) {
  const flat = clip(text, Number.MAX_SAFE_INTEGER);
  const first = new RegExp(`^(.{20,${limit - 1}}?[.!?])(\\s|$)`).exec(flat)?.[1];
  return first ?? clip(flat, limit);
}

const unwrap = (t) => (t?.__typename === "TweetWithVisibilityResults" ? t.tweet : t);

/** Text as the reader sees it: long-post text when there is one, t.co links expanded, the media link dropped. `lines` keeps the breaks, for the post's own page. */
function tweetText(t, lines = false) {
  const legacy = t.legacy ?? {};
  let text = t.note_tweet?.note_tweet_results?.result?.text ?? legacy.full_text ?? "";
  for (const m of legacy.entities?.media ?? []) if (m.url) text = text.split(m.url).join("");
  for (const u of legacy.entities?.urls ?? []) if (u.url && u.expanded_url) text = text.split(u.url).join(u.expanded_url);
  return decodeEntities(text).replace(lines ? /[^\S\n]+/g : /\s+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function tweetMedia(legacy) {
  const media = legacy.extended_entities?.media?.[0];
  const thumbnail = media?.media_url_https?.startsWith("https://") ? media.media_url_https : null;
  const best = (media?.video_info?.variants ?? [])
    .filter((v) => v.content_type === "video/mp4" && v.url?.startsWith("https://"))
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
  return { video: best?.url ? { kind: "file", url: best.url } : null, thumbnail };
}

/** One post as a story; a repost becomes the original post. Null for tombstones and posts marked sensitive. */
export function parseTweet(raw) {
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
    avatar: user?.avatar?.image_url ?? user?.legacy?.profile_image_url_https,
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

/** A timeline page: its posts (ads skipped, conversations flattened) and the cursor for the next page. */
export function parseTimeline(instructions) {
  const entries = (instructions ?? []).flatMap((i) => [...(i.entries ?? []), ...(i.entry ? [i.entry] : [])]);
  const items = [];
  let next = null;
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

const X_CURSOR_RE = /^\S{1,8000}$/; // X's own opaque token, longer with every page: it only goes into the JSON variables

/**
 * The feed position the page hands back: null = the top of "For you", or of "Following" for Latest; `h:<page>:<X cursor>` and
 * `n:<X cursor>` = a later page of them; `l:<n>` = the newest posts of topic list n. Anything else is refused (null).
 */
export function parseFeedCursor(after, sort) {
  if (after === null || after === undefined) return sort === "latest" ? { kind: "following", cursor: null } : { kind: "home", page: 0, cursor: null };
  if (typeof after !== "string") return null;
  if (after.startsWith("n:")) return X_CURSOR_RE.test(after.slice(2)) ? { kind: "following", cursor: after.slice(2) } : null;
  const home = /^h:(\d{1,2}):(.+)$/s.exec(after);
  if (home && Number(home[1]) < HOME_PAGES && X_CURSOR_RE.test(home[2])) return { kind: "home", page: Number(home[1]), cursor: home[2] };
  const list = /^l:(\d{1,4})$/.exec(after);
  if (list && Number(list[1]) < X_LISTS.length) return { kind: "list", step: Number(list[1]) };
  return null;
}

/** The GraphQL operation and variables for a feed position. */
export function feedRequest(position) {
  if (position.kind === "home" || position.kind === "following") {
    const home = position.kind === "home";
    return {
      op: home ? "HomeTimeline" : "HomeLatestTimeline",
      variables: {
        count: HOME_COUNT,
        includePromotedContent: false,
        latestControlAvailable: true,
        ...(position.cursor ? { cursor: position.cursor } : { requestContext: "launch" }),
        ...(home ? { withCommunity: true } : {}),
      },
    };
  }
  return { op: "ListLatestTweetsTimeline", variables: { listId: X_LISTS[position.step], count: LIST_COUNT } };
}

/** The position after this one: the next page of the reader's timeline while there is one, then the lists. */
export function nextFeedCursor(position, xNext) {
  if (position.kind === "following") return xNext ? `n:${xNext}` : "l:0";
  if (position.kind === "home") {
    return xNext && position.page + 1 < HOME_PAGES ? `h:${position.page + 1}:${xNext}` : "l:0";
  }
  return position.step + 1 < X_LISTS.length ? `l:${position.step + 1}` : null;
}

/** The timeline instructions inside a HomeTimeline, HomeLatestTimeline, SearchTimeline or ListLatestTweetsTimeline answer. */
export function timelineOf(op, body) {
  if (op === "HomeTimeline" || op === "HomeLatestTimeline") return body?.data?.home?.home_timeline_urt?.instructions;
  if (op === "SearchTimeline") return body?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions;
  return body?.data?.list?.tweets_timeline?.timeline?.instructions;
}

const SEARCH_COUNT = 20;

/** A query id from the public API document: it becomes part of a signed-in URL, so only its own shape is accepted. */
export const queryId = (id, fallback) => (typeof id === "string" && /^[\w-]{1,64}$/.test(id) ? id : fallback);

/** Search position: null = the first page; `c:<X cursor>` = the page after it. Anything else is refused (undefined). */
export function parseSearchCursor(after) {
  if (after === null || after === undefined) return { cursor: null };
  const m = typeof after === "string" ? /^c:(.+)$/s.exec(after) : null;
  return m && X_CURSOR_RE.test(m[1]) ? { cursor: m[1] } : undefined;
}

/**
 * X's own search, as the web app sends it: Latest for the pills about now, else Top. Top today asks for the last day with X's
 * own "since:" word, which counts whole days.
 */
export function searchRequest(query, cursor, sort, now = Date.now()) {
  const rawQuery = sort === "top" ? `${query} since:${new Date(now - 86_400_000).toISOString().slice(0, 10)}` : query;
  return {
    op: "SearchTimeline",
    variables: { rawQuery, count: SEARCH_COUNT, querySource: "typed_query", product: sort === "latest" || sort === "rising" ? "Latest" : "Top", withGrokTranslatedBio: false, ...(cursor ? { cursor } : {}) },
  };
}

/** A parsed timeline page as NewsItems. */
export function timelineItems(instructions, now = Date.now()) {
  const page = parseTimeline(instructions);
  return { items: scoreRaw(page.items, now), next: page.next };
}

const POST_URL_RE = /^https:\/\/x\.com\/\w{1,20}\/status\/(\d{1,25})$/;
const MAX_REPLIES = 300; // the server's caps for a discussion (capComments in server/src/story.ts)
const MAX_DEPTH = 6;

/** The GraphQL request for one post's conversation; null when the address is not a post of X's. */
export function repliesRequest(url) {
  const id = typeof url === "string" ? POST_URL_RE.exec(url)?.[1] : undefined;
  if (!id) return null;
  const variables = { focalTweetId: id, rankingMode: "Relevance", with_rux_injections: false, includePromotedContent: false, withCommunity: true, withQuickPromoteEligibilityTweetFields: false, withBirdwatchNotes: false, withVoice: true };
  return { op: "TweetDetail", id, variables };
}

/** A conversation as the post's photos and its replies, each under the reply it answers. */
export function conversation(body, focalId) {
  const entries = (body?.data?.threaded_conversation_with_injections_v2?.instructions ?? []).flatMap((i) => i.entries ?? []);
  const nodes = new Map();
  const comments = [];
  let images = [];
  let text = "";
  for (const e of entries) {
    const contents = e.content?.itemContent ? [e.content.itemContent] : (e.content?.items ?? []).map((x) => x.item?.itemContent);
    for (const c of contents) {
      if (!c || c.promotedMetadata) continue;
      const t = unwrap(c.tweet_results?.result);
      const legacy = t?.legacy;
      if (!legacy) continue;
      if (t.rest_id === focalId) {
        text = tweetText(t, true);
        images = (legacy.extended_entities?.media ?? []).filter((m) => m.type === "photo" && m.media_url_https?.startsWith("https://")).map((m) => m.media_url_https);
        continue;
      }
      const up = nodes.get(legacy.in_reply_to_status_id_str);
      if (!up && legacy.in_reply_to_status_id_str !== focalId) continue; // what the post itself answers
      const user = t.core?.user_results?.result;
      const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
      const date = Date.parse(legacy.created_at ?? "");
      const reply = tweetText(t, true).replace(/^(@\w+\s+)+/, ""); // X hides the names a reply opens with
      const depth = up ? up.depth + 1 : 0;
      if (!handle || !reply || nodes.size >= MAX_REPLIES || depth >= MAX_DEPTH) continue;
      const node = { author: `@${handle}`, text: reply, publishedAt: Number.isNaN(date) ? null : new Date(date).toISOString(), score: legacy.favorite_count ?? 0, replies: [] };
      nodes.set(t.rest_id, { node, depth });
      (up ? up.node.replies : comments).push(node);
    }
  }
  return { text, comments, images };
}
