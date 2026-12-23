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

/** See server/src/types.ts, which this list mirrors. */
export const SORTS = ["hot", "latest", "rising", "top", "discussed"] as const;
export type Sort = (typeof SORTS)[number];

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
  description: string;
  publishedAt: string | null;
  discussionUrl: string | null;
  video: Video | null;
  thumbnail: string | null;
  metrics: Metrics;
  rank: number;
  heat: number;
  rising: boolean;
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

/** Topic chips above the feed: each searches every platform for its query (labels match the server's interests). */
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
  return null;
}

export const KINDS = ["video", "post"] as const;
export type Kind = (typeof KINDS)[number];

/** Video: anything that plays, plus reels and Shorts told by their link (server Instagram reels carry no video file). Post: the rest. */
export function kindOf(item: { url: string; video: unknown }): Kind {
  return item.video || /^https:\/\/[^/]*(youtube|instagram|facebook)\.com\/(?:[^?#]*\/)?(shorts|reels?)\//.test(item.url) ? "video" : "post";
}
