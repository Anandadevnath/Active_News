// Reddit listing JSON -> Active News NewsItem. Mirrors parseListing (server/src/sources/reddit.ts),
// the media helpers (server/src/media.ts) and scoreItems (server/src/heat.ts); keep them in sync.

const DESCRIPTION_MAX = 280;
const YOUTUBE_ID_RE = /^[\w-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"]);
const VIDEO_FILE_RE = /^https:\/\/[^\s"']+\.(mp4|webm)(\?[^\s"']*)?$/i;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'", "#39": "'", nbsp: " " };
const UNKNOWN_AGE_HOURS = 6;
const GRAVITY = 1.5;

export function clip(text, limit = DESCRIPTION_MAX) {
  const flat = (text ?? "").split(/\s+/).filter(Boolean).join(" ");
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

export function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => ENTITIES[`#${dec}`] ?? String.fromCodePoint(Number(dec)))
    .replace(/&(\w+);/g, (m, name) => ENTITIES[name] ?? m);
}

function youtubeId(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!YOUTUBE_HOSTS.has(parsed.hostname)) return null;
  const parts = parsed.pathname.split("/");
  const candidate = parsed.hostname.endsWith("youtu.be")
    ? parts[1]
    : ["shorts", "embed", "live"].includes(parts[1] ?? "")
      ? parts[2]
      : parsed.searchParams.get("v");
  return candidate && YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

function videoFor(url, fileUrl) {
  const youtube = youtubeId(url);
  if (youtube) return { kind: "youtube", id: youtube };
  return typeof fileUrl === "string" && VIDEO_FILE_RE.test(fileUrl) ? { kind: "file", url: fileUrl } : null;
}

/** Posts of one listing page, in Reddit's order, without stickied or removed ones. */
export function parseListing(listing) {
  return (listing?.data?.children ?? [])
    .map((c) => c?.data)
    .filter((p) => p && typeof p.title === "string" && typeof p.permalink === "string")
    .filter((p) => !p.stickied && !p.removed_by_category && !/^\[\s*(removed|deleted)/i.test(p.title) && p.selftext !== "[removed]")
    .map((p) => {
      const discussionUrl = `https://www.reddit.com${p.permalink}`;
      const url = p.url && !p.url.startsWith("/") ? p.url : discussionUrl;
      const video = videoFor(url, p.media?.reddit_video?.fallback_url);
      const preview = p.preview?.images?.[0]?.source?.url;
      return {
        platform: "reddit",
        title: decodeEntities(p.title),
        url,
        author: p.subreddit ? `r/${p.subreddit} · u/${p.author ?? ""}` : (p.author ?? ""),
        description: clip(p.selftext),
        publishedAt: p.created_utc ? new Date(p.created_utc * 1000).toISOString() : null,
        discussionUrl,
        video,
        thumbnail: video?.kind === "youtube" ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : preview ? decodeEntities(preview) : null,
        metrics: { score: p.score ?? 0, comments: p.num_comments ?? 0 },
      };
    });
}

/** Adds id, rank and heat (0-100 on this page) like the server's scoreItems, with no earlier refresh to compare. */
export function toNewsItems(listing, now = Date.now()) {
  return scoreRaw(parseListing(listing), now);
}

/** Any platform's parsed posts -> NewsItems: id, rank and heat (0-100 on this page). */
export function scoreRaw(items, now = Date.now()) {
  const raw = items.map((item, rank) => {
    const eng = (item.metrics.score ?? 0) + 2 * (item.metrics.comments ?? 0);
    const t = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
    const age = Number.isNaN(t) ? UNKNOWN_AGE_HOURS : Math.max(0, (now - t) / 3_600_000);
    return { item, rank, heat: eng > 0 ? eng / (age + 2) ** GRAVITY : 1 / (rank + 1) };
  });
  const max = Math.max(...raw.map((r) => r.heat), Number.EPSILON);
  return raw.map(({ item, rank, heat }) => ({ ...item, id: `${item.platform}:${item.url}`, rank, heat: Math.round((100 * heat) / max), rising: false }));
}

const AFTER_RE = /^t3_[a-z0-9]{1,16}$/i;

/** Reddit's own search URL; only the query text, sort and Reddit's `after` token come from the page. */
export function searchUrl(query, sort, after) {
  const params = new URLSearchParams({ q: query, sort: sort === "latest" ? "new" : "relevance", t: "all", limit: "50", raw_json: "1" });
  if (after && AFTER_RE.test(after)) params.set("after", after);
  return `https://www.reddit.com/search.json?${params}`;
}

// The feed's subreddits: keep in sync with `subreddits` in server/src/sources/interests.ts (reddit.test.js checks).
export const SUBREDDITS = ["worldnews", "news", "politics", "UpliftingNews", "technology", "gadgets", "programming", "Android", "apple", "artificial", "OpenAI", "singularity", "ChatGPT", "Futurology", "gaming", "Games", "pcgaming", "PS5", "NintendoSwitch", "Music", "hiphopheads", "popheads", "indieheads", "kpop", "movies", "television", "netflix", "marvelstudios", "boxoffice", "anime", "manga", "OnePiece", "Naruto", "anime_irl", "sports", "soccer", "nba", "nfl", "formula1", "Cricket", "science", "space", "askscience", "Physics", "EarthPorn", "business", "Economics", "personalfinance", "stocks", "CryptoCurrency", "food", "Cooking", "recipes", "AskCulinary", "FoodPorn", "Fitness", "health", "nutrition", "loseit", "travel", "solotravel", "backpacking", "cars", "Justrolledintotheshop", "funny", "memes", "interestingasfuck", "mildlyinteresting", "aww", "Damnthatsinteresting", "todayilearned", "explainlikeimfive", "LifeProTips", "AskReddit", "NoStupidQuestions", "Art", "DIY", "photography", "crafts", "books", "Fantasy", "suggestmeabook"];

/** The live feed: every feed subreddit at once, "hot" or newest first; only the sort and `after` come from the page. */
export function feedUrl(sort, after) {
  const params = new URLSearchParams({ limit: "100", raw_json: "1" });
  if (after && AFTER_RE.test(after)) params.set("after", after);
  if (sort === "top") params.set("t", "day");
  // discussed: Reddit has no such listing, hot comes closest
  const listing = sort === "latest" ? "new" : sort === "rising" || sort === "top" ? sort : "hot";
  return `https://www.reddit.com/r/${SUBREDDITS.join("+")}/${listing}.json?${params}`;
}
