import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { RawItem } from "../types.js";
import { fetchPublicText } from "./http.js";
import { limiter } from "./spaced.js";

const ARTICLE_TIMEOUT_MS = 8_000;
const ARTICLE_MAX_BYTES = 1024 * 1024; // the meta tags are in the <head>
const DESCRIPTION_SELECTORS = ['meta[property="og:description"]', 'meta[name="description"]', 'meta[name="twitter:description"]'];
const IMAGE_SELECTORS = ['meta[property="og:image"]', 'meta[property="og:image:url"]', 'meta[name="twitter:image"]', 'meta[name="twitter:image:src"]'];
const ARTICLE_CONCURRENCY = 6; // each page is up to 1 MB in memory while it is read and parsed
const BLOCKED_HOSTS = ["reddit.com", "redd.it"]; // Reddit answers 403 here; never worth the wait

function firstContent($: cheerio.CheerioAPI, selectors: readonly string[]): string {
  for (const sel of selectors) {
    const value = $(sel).attr("content")?.trim();
    if (value) return value;
  }
  return "";
}

export function parseMetaDescription(html: string): string {
  return clip(firstContent(cheerio.load(html), DESCRIPTION_SELECTORS));
}

/** The page's preview image as an absolute https URL, or null. */
export function parseMetaImage(html: string, pageUrl: string): string | null {
  const raw = firstContent(cheerio.load(html), IMAGE_SELECTORS);
  if (!raw) return null;
  try {
    const abs = new URL(raw, pageUrl);
    return abs.protocol === "https:" ? abs.href : null;
  } catch {
    return null;
  }
}

const META_MAX = 5_000;
const articleSlot = limiter(ARTICLE_CONCURRENCY); // shared by every source, so a refresh of hundreds of links queues

/** The page up to </head>: the meta tags live there, and parsing the body would only cost memory. */
function headOf(html: string): string {
  const end = html.search(/<\/head>/i);
  return end >= 0 ? html.slice(0, end) : html;
}

interface Meta {
  description: string;
  thumbnail: string | null;
}
const metas = new Map<string, Promise<Meta>>(); // one read per article: a feed lists the same stories on every refresh

function metaOf(url: string): Promise<Meta> {
  const known = metas.get(url);
  if (known) return known;
  const meta = articleSlot(async () => headOf(await fetchPublicText(url, ARTICLE_TIMEOUT_MS, ARTICLE_MAX_BYTES)))
    .then((head) => ({ description: parseMetaDescription(head), thumbnail: parseMetaImage(head, url) }))
    .catch(() => ({ description: "", thumbnail: null })); // article sites fail often; the story still shows without them
  metas.set(url, meta);
  if (metas.size > META_MAX) metas.delete(metas.keys().next().value!);
  return meta;
}

/**
 * Fill a missing description and/or preview image from the linked article's meta tags, waiting at most `waitMs`.
 * A slower article is still read to the end, so the story has its picture the next time it is listed.
 */
export const withArticleMeta = (waitMs: number) => async (item: RawItem): Promise<RawItem> => {
  const needsText = !item.description;
  const needsImage = !item.thumbnail && !item.video;
  if ((!needsText && !needsImage) || item.url === item.discussionUrl || !URL.canParse(item.url)) return item; // one bad link must not fail the page
  const host = new URL(item.url).hostname;
  if (BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return item;
  const meta = await Promise.race([metaOf(item.url), new Promise<null>((r) => setTimeout(() => r(null), waitMs).unref())]);
  if (!meta) return item;
  return { ...item, description: needsText ? meta.description : item.description, thumbnail: needsImage ? meta.thumbnail : item.thumbnail };
};
