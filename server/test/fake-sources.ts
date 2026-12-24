import type { SourceDef } from "../src/sources/index.js";
import type { Page, Platform, RawItem } from "../src/types.js";

export const item = (url: string, score = 1, platform: Platform = "hackernews", title = url): RawItem => ({
  platform,
  title,
  url,
  author: "",
  description: "",
  publishedAt: null,
  discussionUrl: null,
  video: null,
  thumbnail: null,
  metrics: { score },
});

/** A source with `pages` deep pages of `size` items each. */
export function pagedSource(pages: number, size: number, platform: Platform = "hackernews"): SourceDef & { calls: (string | null)[] } {
  const calls: (string | null)[] = [];
  return {
    calls,
    intervalMs: 1000,
    fetch: async (cursor): Promise<Page> => {
      calls.push(cursor);
      const n = Number(cursor ?? 0);
      return {
        items: Array.from({ length: size }, (_, i) => item(`https://${platform}/${n}-${i}`, 100 - n * size - i, platform)),
        next: n + 1 < pages ? String(n + 1) : null,
      };
    },
  };
}
