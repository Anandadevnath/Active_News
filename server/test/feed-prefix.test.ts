import { describe, expect, it } from "vitest";

import { byHeat, interleave, roundsFor, shuffleByHeat, topByShuffledHeat } from "../src/feed.js";
import type { SourceDef } from "../src/sources/index.js";
import { NewsStore } from "../src/store.js";
import type { NewsItem, Page, Platform, RawItem } from "../src/types.js";

/** Deterministic pseudo-random numbers, so a failure can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** A platform's scored list as the store keeps it: sorted by byHeat, with ties, zeros and rising stories. */
function scoredList(platform: Platform, n: number, random: () => number): NewsItem[] {
  const items = Array.from({ length: n }, (_, i) => {
    const r = random();
    const heat = r < 0.1 ? 0 : r < 0.2 ? 100 : Math.round(random() * 1000) / 10; // zeros, a block of ties at 100, the rest spread
    return { id: `${platform}-${i}`, platform, rank: i, heat, rising: random() < 0.05 } as NewsItem;
  });
  return items.sort(byHeat);
}

describe("feed prefixes (only the stories a page needs, in the same order)", () => {
  it("topByShuffledHeat equals the first k of the full shuffle", () => {
    const random = rng(1);
    for (let trial = 0; trial < 200; trial += 1) {
      const list = scoredList("mastodon", 1 + Math.floor(random() * 300), random);
      const seed = Math.floor(random() * 2 ** 31);
      const k = Math.floor(random() * (list.length + 5));
      expect(topByShuffledHeat(list, seed, k).map((i) => i.id)).toEqual(shuffleByHeat(list, seed).slice(0, k).map((i) => i.id));
    }
  });

  it("roundsFor gives enough interleave rounds for n stories, and no more", () => {
    expect(roundsFor([5, 2, 0], 0)).toBe(0);
    expect(roundsFor([5, 2, 0], 4)).toBe(2); // 2 + 2
    expect(roundsFor([5, 2, 0], 5)).toBe(3); // 2 + 2 + 1
    expect(roundsFor([5, 2, 0], 99)).toBe(5); // everything
  });

  it("interleaving each list's prefix gives the first n of the full interleave", () => {
    const random = rng(2);
    const platforms: Platform[] = ["mastodon", "bluesky", "lemmy", "news"];
    for (let trial = 0; trial < 50; trial += 1) {
      const lists = platforms.map((p) => scoredList(p, Math.floor(random() * 200), random));
      const seed = Math.floor(random() * 2 ** 31);
      const n = Math.floor(random() * 500);
      const full = interleave(lists.map((l) => shuffleByHeat(l, seed))).slice(0, n);
      const rounds = roundsFor(lists.map((l) => l.length), n);
      const prefix = interleave(lists.map((l) => topByShuffledHeat(l, seed, Math.min(l.length, rounds)))).slice(0, n);
      expect(prefix.map((i) => i.id)).toEqual(full.map((i) => i.id));
    }
  });
});

describe("NewsStore feed pages", () => {
  const raw = (platform: Platform, i: number, score: number): RawItem => ({
    platform,
    title: `${platform} ${i}`,
    url: `https://${platform}/${i}`,
    author: "",
    description: "",
    publishedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    discussionUrl: null,
    video: null,
    thumbnail: null,
    metrics: { score },
  });
  const source = (platform: Platform, n: number, random: () => number): SourceDef => ({
    intervalMs: 60_000,
    fetch: async (): Promise<Page> => ({ items: Array.from({ length: n }, (_, i) => raw(platform, i, Math.floor(random() * 5000))), next: null }),
  });

  it("serve exactly the pages of the full ordering, for every filter, sort and seed", async () => {
    const random = rng(3);
    const store = new NewsStore({ mastodon: source("mastodon", 400, random), bluesky: source("bluesky", 150, random), lemmy: source("lemmy", 60, random) });
    await Promise.all((["mastodon", "bluesky", "lemmy"] as const).map((p) => store.refresh(p)));
    for (const filter of ["all", "mastodon", "lemmy"] as const) {
      for (const sort of ["hot", "latest"] as const) {
        for (const seed of [undefined, 7, 123456]) {
          const full = store.items(filter, seed, sort);
          for (const offset of [0, 30, 270, 590]) {
            const page = await store.feed(filter, offset, 30, seed, sort);
            expect(page.items.map((i) => i.id)).toEqual(full.slice(offset, offset + 30).map((i) => i.id));
            expect(page.total).toBe(full.length);
          }
        }
      }
    }
  });
});
