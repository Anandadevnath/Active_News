import type { Page, Platform } from "../types.js";
import { fetchText } from "./http.js";
import { parseOutletFeed } from "./outlets.js";

/** Platforms that are plain RSS / Atom feeds: Product Hunt, Substack publications, arXiv. */
const FEED_MAX_BYTES = 5 * 1024 * 1024;

async function readFeeds(platform: Platform, urls: readonly string[]): Promise<Page> {
  const pages = await Promise.allSettled(urls.map(async (url) => parseOutletFeed(await fetchText(url, 10_000, FEED_MAX_BYTES), platform)));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  if (items.length === 0) throw new Error(`${platform} feeds returned no stories`);
  return { items, next: null };
}

/** Today's launches. */
export const fetchProductHunt = () => readFeeds("producthunt", ["https://www.producthunt.com/feed"]);

/** Popular publications' newsletters (each feed lists the newest ~20 posts). */
export const fetchSubstack = () =>
  readFeeds("substack", ["https://www.astralcodexten.com/feed", "https://www.platformer.news/feed", "https://noahpinion.substack.com/feed", "https://www.lennysnewsletter.com/feed", "https://newsletter.pragmaticengineer.com/feed", "https://www.slowboring.com/feed", "https://heathercoxrichardson.substack.com/feed"]);

/** The newest papers in the biggest fields (cs.AI, cs.LG, physics, math, q-bio, econ). */
export const fetchArxiv = () =>
  readFeeds("arxiv", ["cs.AI", "cs.LG", "cs.CL", "physics", "math", "q-bio"].map((cat) => `https://export.arxiv.org/api/query?search_query=cat:${cat}&sortBy=submittedDate&sortOrder=descending&max_results=15`));
