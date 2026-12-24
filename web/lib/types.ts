// Browser-side copy of server/src/types.ts. Keep the two in sync.

export const PLATFORMS = ["youtube", "hackernews", "4chan", "bluesky", "mastodon", "lemmy", "instagram", "x", "facebook", "quora", "reddit", "news", "trends", "github", "producthunt", "substack", "devto"] as const;
export type Platform = (typeof PLATFORMS)[number];
/** One comment or reply, with its replies nested. */
export interface Comment {
  author: string;
  text: string;
  publishedAt: string | null;
  score?: number;
  replies: Comment[];
}

/** Everything the story page shows beyond the card: each part null or empty when the platform does not give it. */
export interface Story {
  item: NewsItem | null; // null when the story is no longer in the pool (the page keeps the card it came from)
  text: string | null; // the post's full text; cards carry only its start
  article: string[] | null; // paragraphs of the linked article ("## " headings, "• " list items)
  comments: Comment[];
  commentsError: string | null;
}

export type Filter = Platform | "all";

export const SORTS = ["hot", "latest", "rising", "top", "discussed"] as const;
export type Sort = (typeof SORTS)[number];

// orders a platform gives nothing to sort by: YouTube and Google Trends tell no comment counts, news sites and Product Hunt no counts at all
const NO_DATA: Partial<Record<Filter, readonly Sort[]>> = { youtube: ["discussed"], trends: ["discussed"], github: ["discussed"], news: ["rising", "discussed"], producthunt: ["rising", "top", "discussed"] };
const NO_DATA_IN_FEED: Partial<Record<Filter, readonly Sort[]>> = { github: ["latest"], substack: ["rising", "top", "discussed"] }; // their searches do tell

/** The orders a tab can really show. */
export const sortsFor = (filter: Filter, searching: boolean): Sort[] => SORTS.filter((s) => !NO_DATA[filter]?.includes(s) && (searching || !NO_DATA_IN_FEED[filter]?.includes(s)));

export type Video = { kind: "youtube"; id: string } | { kind: "file"; url: string };

export interface Metrics {
  score?: number;
  comments?: number;
  views?: number;
}

export interface NewsItem {
  id: string;
  platform: Platform;
  title: string;
  url: string;
  author: string;
  avatar?: string; // the author's picture
  verified?: boolean; // the platform's own tick beside the author
  description: string;
  publishedAt: string | null;
  discussionUrl: string | null;
  video: Video | null;
  duration?: number; // of the video, in seconds
  live?: boolean; // on air: `metrics.views` are the people watching
  thumbnail: string | null;
  metrics: Metrics;
  rank: number;
  heat: number;
  rising: boolean;
}

const timeOf = (i: NewsItem): number => (i.publishedAt ? Date.parse(i.publishedAt) || 0 : 0);
const engagement = ({ metrics: m }: NewsItem): number => (m.score ?? 0) + 2 * (m.comments ?? 0) + (m.views ?? 0) / 100;

/** One platform's posts with their heat over all of them, as `scoreItems` in server/src/heat.ts works it out: the extension's only compares the posts of one page. */
export function rescored(items: readonly NewsItem[], now: number): NewsItem[] {
  const raw = items.map((i) => engagement(i) / ((timeOf(i) ? Math.max(0, (now - timeOf(i)) / 3_600_000) : 6) + 2) ** 1.5);
  const max = Math.max(...raw, Number.EPSILON);
  return items.map((item, rank) => ({ ...item, rank, heat: Math.round((100 * raw[rank]!) / max) }));
}

/** Browser-side copy of `orderOf` in server/src/feed.ts, for the posts the extension reads. */
export function postOrder(sort: Exclude<Sort, "hot">, now: number): (a: NewsItem, b: NewsItem) => number {
  const byHeat = (a: NewsItem, b: NewsItem) => b.heat - a.heat || a.rank - b.rank || a.platform.localeCompare(b.platform);
  const fresh = (i: NewsItem, hours: number) => (timeOf(i) > now - hours * 3_600_000 ? 1 : 0);
  if (sort === "latest") return (a, b) => timeOf(b) - timeOf(a) || byHeat(a, b);
  if (sort === "rising") return (a, b) => Number(b.rising) - Number(a.rising) || fresh(b, 6) - fresh(a, 6) || byHeat(a, b);
  if (sort === "top") return (a, b) => fresh(b, 24) - fresh(a, 24) || engagement(b) - engagement(a) || byHeat(a, b);
  return (a, b) => (b.metrics.comments ?? 0) - (a.metrics.comments ?? 0) || byHeat(a, b);
}

/** `extras` put into `list`: each before the first story of `page` that ranks below it, or after the page's last one. */
export function placeInOrder(list: readonly NewsItem[], page: readonly NewsItem[], extras: readonly NewsItem[], order: (a: NewsItem, b: NewsItem) => number): NewsItem[] {
  const ids = new Set(page.map((i) => i.id));
  const last = list.findLastIndex((i) => ids.has(i.id));
  const waiting = [...extras].sort(order);
  const placed = list.flatMap((item, at) => {
    if (!ids.has(item.id)) return [item];
    const below = waiting.findIndex((e) => order(e, item) > 0);
    const before = waiting.splice(0, below < 0 ? waiting.length : below);
    return [...before, item, ...(at === last ? waiting.splice(0) : [])];
  });
  return [...placed, ...waiting];
}

export interface SourceStatus {
  platform: Platform;
  count: number;
  error: string | null;
  updatedAt: string | null;
  refreshing: boolean;
  exhausted: boolean;
}

export interface FeedPage {
  items: NewsItem[];
  hasMore: boolean;
  total: number;
}

export interface SearchPage {
  items: NewsItem[];
  hasMore: boolean;
  errors: { platform: Platform; error: string }[];
  partial?: boolean; // a quick first look while `pending` platforms are still searching; ask again for the full page
  pending?: Platform[];
}

/** Titles from the collected pool that continue what is being typed, hottest first. */
export interface Suggestion {
  title: string;
  platform: Platform;
}

export interface SuggestPage {
  suggestions: Suggestion[];
}


export const PLATFORM_LABEL: Record<Platform, string> = {
  youtube: "YouTube",
  hackernews: "Hacker News",
  "4chan": "4chan",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  lemmy: "Lemmy",
  instagram: "Instagram",
  x: "X",
  facebook: "Facebook",
  quora: "Quora",
  reddit: "Reddit",
  news: "News sites",
  trends: "Google Trends",
  github: "GitHub",
  producthunt: "Product Hunt",
  substack: "Substack",
  devto: "DEV",
};

/** Topics for the custom feed: each searches every platform for its query (labels match the server's interests). */
export const TOPICS: readonly { label: string; query: string }[] = [
  { label: "News", query: "news" },
  { label: "Tech", query: "technology" },
  { label: "AI", query: "AI" },
  { label: "Gaming", query: "gaming" },
  { label: "Music", query: "music" },
  { label: "Movies & TV", query: "movies" },
  { label: "Anime", query: "anime" },
  { label: "Sports", query: "sports" },
  { label: "Science & space", query: "science" },
  { label: "Money", query: "business" },
  { label: "Food", query: "food" },
  { label: "Health & fitness", query: "fitness" },
  { label: "Travel", query: "travel" },
  { label: "Cars", query: "cars" },
  { label: "Fun", query: "funny" },
  { label: "Learn", query: "explained" },
  { label: "Art & DIY", query: "art" },
  { label: "Books", query: "books" },
];

/** What the user can do when a platform fails, matched against the server's error text. */
export function fixHint(error: string): string | null {
  if (error.includes("Google News")) return "Google News is limiting requests from this network. It retries on its own in about 2 minutes.";
  if (error.includes("not found")) return "A required tool is missing. See the README setup steps.";
  if (error.includes("INSTAGRAM_SESSION_ID")) return "The Instagram login expired. Copy a fresh session cookie into server/.env (see the README).";
  if (error.includes("INSTAGRAM_USER_AGENT")) return "Instagram rejected the browser user agent. Set INSTAGRAM_USER_AGENT to the exact navigator.userAgent of the logged-in browser.";
  if (error.includes("Instagram checkpoint")) return "Instagram wants a security check. Open instagram.com in a browser, clear the prompt, then retry.";
  if (error.includes("Instagram rate limit")) return "Instagram is throttling this session. It retries on its own in a few minutes.";
  if (error.includes("Instagram 404")) return "Instagram answered a login wall. Check INSTAGRAM_SESSION_ID in server/.env, or that the account exists.";
  if (error.includes("X_AUTH_TOKEN")) return "The X login expired or was rejected. Copy fresh auth_token and ct0 cookies into server/.env (see the README).";
  if (error.includes("X rate limit")) return "X is throttling this session. It retries on its own in a few minutes.";
  if (error.includes("api.github.com")) return "GitHub allows 10 searches a minute from one network. It works again within a minute.";
  return null;
}

/** Why a search page is empty when a platform failed, which is not the end of the results. In "All" the first page may find nothing with a platform missing. */
export function searchFailure(page: SearchPage, filter: Filter, n: number): string | null {
  if (page.items.length > 0 || page.errors.length === 0 || (filter === "all" && n === 0)) return null;
  return page.errors.map((e) => fixHint(e.error) ?? `${PLATFORM_LABEL[e.platform]}: ${e.error}`).join(" ");
}

export const KINDS = ["video", "post"] as const;
export type Kind = (typeof KINDS)[number];

/** Video: anything that plays, plus reels and Shorts told by their link (server Instagram reels carry no video file). Post: the rest. */
export function kindOf(item: { url: string; video: unknown }): Kind {
  return item.video || /^https:\/\/[^/]*(youtube|instagram|facebook)\.com\/(?:[^?#]*\/)?(shorts|reels?)\//.test(item.url) ? "video" : "post";
}
