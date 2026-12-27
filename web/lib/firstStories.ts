// The home page's first stories, read by the server so they are in the HTML. Public feed only: no cookie, login or
// extension post is involved, so one copy serves every visitor.
import { cacheLife } from "next/cache";

import type { CachedView } from "./cache";
import { pickShelf } from "./format";
import { PLATFORMS, type NewsItem } from "./types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const COUNT = 12; // a couple of screens; the browser then reads the full page in the same order
const PAGE = 30; // the browser's page: the shelf is picked from the same stories it will be
const WAIT_MS = 3000;

let lastGood: CachedView | null = null; // served while the API does not answer

export async function firstStories(): Promise<CachedView | null> {
  "use cache";
  const seed = Math.floor(Date.now() / 60_000) % 2_147_483_647; // one order per minute, not per visitor
  try {
    const resp = await fetch(`${API_URL}/api/feed?platform=all&offset=0&limit=${PAGE}&seed=${seed}&sort=hot`, { signal: AbortSignal.timeout(WAIT_MS) });
    const { items } = (await resp.json()) as { items?: NewsItem[] };
    const known = resp.ok && Array.isArray(items) ? items.filter((i) => PLATFORMS.includes(i.platform)) : [];
    if (known.length > 0) {
      cacheLife({ stale: 300, revalidate: 60, expire: 3600 }); // served at once, renewed behind the visitor; `stale` under 300 leaves it out of the App Shell
      return (lastGood = { at: Date.now(), seed, items: known.slice(0, COUNT), shelf: pickShelf(known) });
    }
  } catch {
    // unreachable or slow: the page goes out without new stories, and the browser asks itself
  }
  cacheLife({ stale: 300, revalidate: 30, expire: 300 }); // nothing to keep: ask again soon
  return lastGood;
}
