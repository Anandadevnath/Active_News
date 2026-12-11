import type { Page, Platform } from "../types.js";
import { fetchText } from "./http.js";
import { stepOf } from "./interests.js";
import { parseOutletFeed } from "./outlets.js";
import { spaced } from "./spaced.js";

/** Platforms that are plain RSS / Atom feeds: Product Hunt, Substack publications, arXiv. */
const FEED_MAX_BYTES = 5 * 1024 * 1024;

async function readFeeds(platform: Platform, urls: readonly string[]): Promise<Page["items"]> {
  const pages = await Promise.allSettled(urls.map(async (url) => parseOutletFeed(await fetchText(url, 10_000, FEED_MAX_BYTES), platform, 100)));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  if (items.length === 0) throw new Error(`${platform} feeds returned no stories`);
  return items;
}

const PH_CATEGORIES = ["artificial-intelligence", "developer-tools", "productivity", "design-tools", "marketing", "fintech", "health-and-fitness", "saas", "no-code", "social-media", "education", "games", "music", "e-commerce", "web3", "hardware", "open-source", "writing", "photography", "travel"];

/** cursor null (live refresh) = today's launches; cursor n = the n-th category's latest 50. */
export async function fetchProductHunt(cursor: string | null): Promise<Page> {
  const step = stepOf(cursor);
  const url = step === 0 ? "https://www.producthunt.com/feed" : `https://www.producthunt.com/feed?category=${PH_CATEGORIES[step - 1]}`;
  return { items: await readFeeds("producthunt", [url]), next: step < PH_CATEGORIES.length ? String(step + 1) : null };
}

const SUBSTACKS = ["www.astralcodexten.com", "www.platformer.news", "noahpinion.substack.com", "www.lennysnewsletter.com", "newsletter.pragmaticengineer.com", "www.slowboring.com", "heathercoxrichardson.substack.com", "thezvi.substack.com", "garymarcus.substack.com", "www.thefp.com", "www.exponentialview.co", "www.notboring.co", "www.construction-physics.com", "www.theintrinsicperspective.com", "www.interconnects.ai", "www.dwarkesh.com", "www.bensbites.com", "www.hottakes.space"];

/** Popular publications' newsletters: each feed lists its newest ~20 posts, so one pass is the whole set. */
export async function fetchSubstack(): Promise<Page> {
  return { items: await readFeeds("substack", SUBSTACKS.map((h) => `https://${h}/feed`)), next: null };
}

const ARXIV_CATEGORIES = ["cs.AI", "cs.LG", "cs.CL", "cs.CV", "physics", "math", "q-bio", "stat", "econ", "astro-ph"];
const ARXIV_PER_PAGE = 10;
const ARXIV_MAX_START = 300;
const arxivQueue = spaced(3_000); // arXiv asks for one request every 3 s

/** cursor null (live refresh) = the newest papers of each category; cursor n = the n-th paper onward. */
export async function fetchArxiv(cursor: string | null): Promise<Page> {
  const start = stepOf(cursor);
  const urls = ARXIV_CATEGORIES.map((cat) => `https://export.arxiv.org/api/query?search_query=cat:${cat}&sortBy=submittedDate&sortOrder=descending&start=${start}&max_results=${ARXIV_PER_PAGE}`);
  const items = (await Promise.all(urls.map((url) => arxivQueue(async () => parseOutletFeed(await fetchText(url, 15_000, FEED_MAX_BYTES), "arxiv"))))).flat();
  return { items, next: items.length > 0 && start + ARXIV_PER_PAGE < ARXIV_MAX_START ? String(start + ARXIV_PER_PAGE) : null };
}
