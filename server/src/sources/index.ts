import type { Page, Platform, RawItem, Sort } from "../types.js";
import { fetchArxiv, fetchProductHunt, fetchSubstack } from "./feeds.js";
import { fetchBluesky, searchBluesky } from "./bluesky.js";
import { fetchFourchan, searchFourchan } from "./fourchan.js";
import { fetchDevTo } from "./devto.js";
import { fetchGitHub } from "./github.js";
import { fetchHackerNews, searchHackerNews, watchHackerNews } from "./hackernews.js";
import { fetchInstagram, hasInstagram, searchInstagram } from "./instagram.js";
import { fetchLemmy, searchLemmy } from "./lemmy.js";
import { fetchMastodon, searchMastodon } from "./mastodon.js";
import { hasMonid } from "./monid.js";
import { fetchNews, searchNews } from "./news.js";
import { fetchReddit, searchReddit } from "./reddit.js";
import { fetchTelegram } from "./telegram.js";
import { fetchTrends } from "./trends.js";
import { fetchWikipedia } from "./wikipedia.js";
import { fetchX, hasX, searchX } from "./x.js";
import { fetchYouTube, searchYouTube } from "./youtube.js";

const MINUTE = 60_000;

export interface SourceDef {
  /** cursor null = the live first page (used for refresh); otherwise a deeper page. */
  fetch: (cursor: string | null) => Promise<Page>;
  /** Live search on the platform itself (newest first for "latest" where it can); without one, only the collected pool is searched. */
  search?: (query: string, page: number, sort: Sort) => Promise<RawItem[]>;
  intervalMs: number;
  /** The first page is the platform's complete live set: drop collected items it no longer lists. */
  replaceOnRefresh?: boolean;
  /** A live stream: calls `push` with new stories the moment the platform publishes them; returns a stop function. */
  live?: (push: (items: RawItem[]) => void) => () => void;
  /** Stories kept ready past the reader's next screenful (default 10); more for slow platforms, so a page is fetched before it is needed. */
  readAhead?: number;
  /** How soon an empty platform retries after a failed refresh (default 30 s); longer for platforms that punish retries. */
  retryMs?: number;
}

const SOURCES: Record<Platform, SourceDef> = {
  hackernews: { fetch: fetchHackerNews, search: searchHackerNews, live: watchHackerNews, intervalMs: 1 * MINUTE }, // new stories arrive live
  "4chan": { fetch: fetchFourchan, search: searchFourchan, intervalMs: 3 * MINUTE, replaceOnRefresh: true }, // one pass reads ~50 boards, 1 per second
  reddit: { fetch: fetchReddit, search: searchReddit, intervalMs: 2 * MINUTE },
  youtube: { fetch: fetchYouTube, search: searchYouTube, intervalMs: 3 * MINUTE },
  bluesky: { fetch: fetchBluesky, search: searchBluesky, intervalMs: 1 * MINUTE }, // public API, no login; one request per refresh
  mastodon: { fetch: fetchMastodon, search: searchMastodon, intervalMs: 2 * MINUTE }, // mastodon.social public API
  lemmy: { fetch: fetchLemmy, search: searchLemmy, intervalMs: 2 * MINUTE }, // lemmy.world public API
  instagram: { fetch: fetchInstagram, search: searchInstagram, intervalMs: 10 * MINUTE, retryMs: 10 * MINUTE, readAhead: 12 }, // logged-in private API: a 429 means back off, not retry in 30 s
  x: { fetch: fetchX, search: searchX, intervalMs: 3 * MINUTE, retryMs: 5 * MINUTE }, // logged-in private API, requests spaced 1.5 s
  news: { fetch: fetchNews, search: searchNews, intervalMs: 5 * MINUTE }, // Google News RSS, spaced 2 s apart
  trends: { fetch: fetchTrends, intervalMs: 10 * MINUTE, replaceOnRefresh: true }, // today's trending searches: the whole live set
  wikipedia: { fetch: fetchWikipedia, intervalMs: 30 * MINUTE, replaceOnRefresh: true }, // daily "in the news" + most-read feed
  telegram: { fetch: fetchTelegram, intervalMs: 3 * MINUTE }, // public channels' web previews, no login
  github: { fetch: fetchGitHub, intervalMs: 30 * MINUTE, replaceOnRefresh: true }, // trending repos page
  producthunt: { fetch: fetchProductHunt, intervalMs: 15 * MINUTE },
  substack: { fetch: fetchSubstack, intervalMs: 15 * MINUTE },
  arxiv: { fetch: fetchArxiv, intervalMs: 30 * MINUTE }, // arXiv asks for no more than one request per 3 s; a pass is 6 requests every 30 min
  devto: { fetch: fetchDevTo, intervalMs: 5 * MINUTE },
};

/** The sources this server can actually read: Instagram and X need session cookies, so each is left out until set. */
export function enabledSources(): Partial<Record<Platform, SourceDef>> {
  const limits: Partial<Record<Platform, boolean>> = { instagram: hasInstagram() || hasMonid(), x: hasX() };
  return Object.fromEntries(Object.entries(SOURCES).filter(([p]) => limits[p as Platform] !== false)) as Partial<Record<Platform, SourceDef>>;
}
