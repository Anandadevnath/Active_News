// YouTube pages and API answers -> Active News NewsItem: the reader's own home feed and YouTube's search, as the web app
// loads them. Item shape matches the server's (server/src/sources/youtube.ts), so seen and story lookup agree.

import { clip, find, scoreRaw } from "./util.js";

export const WEB = "https://www.youtube.com";
const ID_RE = /^[\w-]{11}$/;
const CURSOR_RE = /^c:([\w%=+/-]{1,16000})$/; // YouTube's own opaque continuation token
const CLOCK_RE = /^\d+(:\d\d)+$/;
const AGE_RE = /(\d+)\s*(second|minute|hour|day|week|month|year|sec|min|mo|[smhdwy])s?\b/i;
const UNIT_MS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, y: 31536e6, mo: 2592e6 };
const SCALE = { k: 1e3, m: 1e6, b: 1e9, thousand: 1e3, million: 1e6, billion: 1e9 };

/** `c:<token>` as the token; null = the first page; undefined = refused. */
export function parseCursor(after) {
  if (after === null || after === undefined) return null;
  return typeof after === "string" ? CURSOR_RE.exec(after)?.[1] : undefined;
}

export const searchPageUrl = (query) => `${WEB}/results?${new URLSearchParams({ search_query: query })}`;

/** The JSON object written right after `marker` in a page, or null. */
export function jsonAfter(html, marker) {
  const start = html.indexOf(marker);
  if (start < 0 || html[start + marker.length] !== "{") return null;
  let depth = 0;
  let inString = false;
  for (let i = start + marker.length; i < html.length; i += 1) {
    const c = html[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth += 1;
    else if (c === "}" && (depth -= 1) === 0) {
      try {
        return JSON.parse(html.slice(start + marker.length, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** A page's data, login state and what the next pages have to be asked with. */
export function readPageHtml(html) {
  return {
    data: jsonAfter(html, "var ytInitialData = "),
    loggedIn: /"LOGGED_IN":true/.test(html),
    config: {
      context: jsonAfter(html, '"INNERTUBE_CONTEXT":'),
      authUser: /"SESSION_INDEX":"?(\d+)/.exec(html)?.[1] ?? "0",
      pageId: /"DELEGATED_SESSION_ID":"(\d+)"/.exec(html)?.[1] ?? null,
    },
  };
}

/** An API answer that says it was served signed out; a silent logout must not pass for the reader's feed. */
export const answeredSignedOut = (data) => (data?.responseContext?.serviceTrackingParams ?? []).some((s) => (s.params ?? []).some((p) => p.key === "logged_in" && p.value === "0"));

const text = (v) => v?.simpleText ?? v?.content ?? v?.runs?.map((r) => r.text).join("") ?? "";

function isoTime(value, now) {
  const [, count, unit] = AGE_RE.exec(value ?? "") ?? [];
  if (!unit) return null;
  const u = unit.toLowerCase();
  const key = u.startsWith("mo") ? "mo" : u.startsWith("mi") ? "m" : u[0];
  return new Date(now - Number(count) * UNIT_MS[key]).toISOString();
}

/** "167,727 views", "396K views", "1.1 million views" -> number. */
function viewCount(value) {
  const [, n, scale] = /([\d.,]+)\s*(thousand|million|billion|[kmb])?\b/i.exec(value ?? "") ?? [];
  return n ? Math.round(Number(n.replaceAll(",", "")) * (SCALE[scale?.toLowerCase()] ?? 1)) || 0 : 0;
}

/** "3:07:11" -> 11231; undefined without a length. */
const seconds = (value) => (CLOCK_RE.test(value) ? value.split(":").reduce((sum, n) => sum * 60 + Number(n), 0) : undefined);

/** The first picture in a part of an answer; its links to pages start with "/". */
const picture = (node) => find(node, "url", (url) => /^https:/.test(url));

function story({ id, short = false, title, author = "", avatar, verified, description = "", publishedAt = null, duration, live, views = 0 }) {
  if (!ID_RE.test(id ?? "") || !title) return null;
  return {
    platform: "youtube",
    title,
    url: short ? `${WEB}/shorts/${id}` : `${WEB}/watch?v=${id}`,
    author,
    avatar,
    verified: verified || undefined,
    description: clip(description),
    publishedAt,
    discussionUrl: null,
    video: { kind: "youtube", id },
    duration,
    live: live || undefined,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    metrics: { views },
  };
}

// the three shapes YouTube draws a video in
const PARSERS = {
  videoRenderer: (v, now) =>
    story({
      id: v.videoId,
      title: text(v.title),
      author: text(v.ownerText ?? v.longBylineText ?? v.shortBylineText),
      avatar: picture(v.channelThumbnailSupportedRenderers),
      verified: v.ownerBadges?.length > 0,
      description: text(v.detailedMetadataSnippets?.[0]?.snippetText ?? v.descriptionSnippet),
      publishedAt: isoTime(text(v.publishedTimeText), now),
      duration: seconds(text(v.lengthText)),
      live: v.badges?.some((b) => b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_LIVE_NOW"),
      views: viewCount(text(v.viewCountText)),
    }),
  lockupViewModel: (v, now) => {
    if (v.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null; // playlists and mixes
    const about = v.metadata?.lockupMetadataViewModel;
    // home writes channel, views and age in one row, the watch page in two; only the counts and the age carry words to be read aloud
    const parts = (about?.metadata?.contentMetadataViewModel?.metadataRows ?? []).flatMap((r) => r.metadataParts ?? []);
    const channel = parts.find((p) => !p.accessibilityLabel);
    const facts = parts.flatMap((p) => p.accessibilityLabel ?? []);
    return story({
      id: v.contentId,
      title: text(about?.title),
      author: text(channel?.text).trim(),
      avatar: picture(about?.image),
      verified: Boolean(channel?.icon),
      publishedAt: isoTime(facts.find((p) => /\bago$/.test(p)), now),
      duration: seconds(find(v.contentImage, "text", (t) => CLOCK_RE.test(t))),
      live: find(v.contentImage, "badgeStyle", (s) => /_LIVE$/.test(s)) !== undefined,
      views: viewCount(facts.find((p) => /view|watching/i.test(p))),
    });
  },
  shortsLockupViewModel: (v, now) => {
    const label = v.accessibilityText ?? "";
    return story({
      id: v.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId,
      short: true,
      title: text(v.overlayMetadata?.primaryText),
      // anchored to the end: a title may itself say "1 million views"
      views: viewCount(/([\d.,]+ (?:thousand |million |billion )?)views?(?:, [^,]+ ago)? - play Short$/.exec(label)?.[1]),
      publishedAt: isoTime(/([^,]+ ago)/.exec(label)?.[1], now),
    });
  },
};

/** What a Short's own answer tells of it: the lists show one without its channel, age or length. */
export function shortDetails(answer) {
  const author = (find(answer, "author") ?? find(answer, "simpleText") ?? "").trim();
  if (!author) return {};
  const posted = Date.parse(find(answer, "publishDate"));
  return { author, avatar: picture(answer), duration: Number(find(answer, "lengthSeconds")) || undefined, ...(posted && { publishedAt: new Date(posted).toISOString() }) };
}

/** Every video in a page or API answer, in order, plus the next cursor. Ads are not entered. */
export function videoItems(data, now = Date.now()) {
  const found = [];
  let token = null;
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (/^ad[A-Z]|promoted/i.test(key)) continue;
      if (Object.hasOwn(PARSERS, key)) found.push(PARSERS[key](value, now));
      else {
        if (key === "continuationItemRenderer") {
          // only the list's own "more": comment and panel continuations are not the next page
          const command = value?.continuationEndpoint?.continuationCommand;
          if (/_(BROWSE|SEARCH)$/.test(command?.request)) token = command.token ?? token;
        }
        walk(value);
      }
    }
  };
  walk(data);
  const seen = new Set();
  const items = found.filter((i) => i !== null && !seen.has(i.url) && seen.add(i.url));
  return { items: scoreRaw(items, now), next: token && CURSOR_RE.test(`c:${token}`) ? `c:${token}` : null };
}
