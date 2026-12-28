// Keep in sync with web/lib/types.ts (the browser-side copy).

export const PLATFORMS = ["youtube", "hackernews", "4chan", "bluesky", "mastodon", "lemmy", "instagram", "x", "facebook", "quora", "reddit", "news", "trends", "substack", "devto", "threads"] as const;
export type Platform = (typeof PLATFORMS)[number];

export type Video = { kind: "youtube"; id: string } | { kind: "file"; url: string };

export interface Metrics {
  score?: number;
  comments?: number;
  views?: number;
}

/** What a source returns: no id or heat yet. */
export interface RawItem {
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
}

export interface NewsItem extends RawItem {
  id: string;
  rank: number; // position in the platform's own trending order, 0 = top
  heat: number; // 0..100, relative to the hottest item on the same platform
  rising: boolean; // engagement grew fastest since the previous refresh
}

/** One page from a source. `next` is an opaque cursor for the following page, null when exhausted. */
export interface Page {
  items: RawItem[];
  next: string | null;
}

export interface SourceStatus {
  platform: Platform;
  count: number;
  error: string | null;
  updatedAt: string | null;
  refreshing: boolean;
  exhausted: boolean; // no deeper pages left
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
  images?: string[]; // every picture of a post that has more than the card's one
}

export type Filter = Platform | "all";

/**
 * hot: heat, shuffled per visit; latest: newest first; rising: gaining fastest, then fresh (6 h) and hot;
 * top: most engagement among the last 24 h's posts; discussed: most comments.
 */
export const SORTS = ["hot", "latest", "rising", "top", "discussed"] as const;
export type Sort = (typeof SORTS)[number];

export const KINDS = ["video", "post"] as const;
export type Kind = (typeof KINDS)[number];

/** Video: anything that plays, plus reels and Shorts told by their link (server Instagram reels carry no video file). Post: the rest. */
export function kindOf(item: { url: string; video: unknown; live?: boolean }): Kind {
  return item.video || item.live || /^https:\/\/[^/]*(youtube|instagram|facebook)\.com\/(?:[^?#]*\/)?(shorts|reels?)\//.test(item.url) ? "video" : "post";
}
