import type { Metrics, NewsItem, RawItem } from "./types.js";

/** Age assumed when a platform gives no timestamp (YouTube search is filtered to "today"). */
const UNKNOWN_AGE_HOURS = 6;
/** HN-style gravity: older items need much more engagement to stay hot. */
const GRAVITY = 1.5;
const RISING_TOP_N = 3;
/** A stream no list has shown for this long has most likely ended: YouTube's lists are all read again in about 40 minutes. */
const LIVE_HOURS = 1;
const MS_PER_HOUR = 3_600_000;
/** Growth is measured over at least this long: within one minute, a single upvote would read as 60 an hour. */
const GROWTH_WINDOW_MS = 15 * 60_000;

/** One reading of a story's engagement. */
export interface Seen {
  engagement: number;
  at: number; // epoch ms
}

/** The reading a story's growth is measured from, and the later one that replaces it once that is old enough itself. */
export interface Baseline extends Seen {
  next: Seen;
}

export function rebase(old: Baseline | undefined, reading: Seen): Baseline {
  if (!old) return { ...reading, next: reading };
  return reading.at - old.next.at >= GROWTH_WINDOW_MS ? { ...old.next, next: reading } : old;
}

export function engagement(m: Metrics): number {
  return (m.score ?? 0) + 2 * (m.comments ?? 0) + (m.views ?? 0) / 100;
}

export function itemId(item: RawItem): string {
  return `${item.platform}:${item.url}`;
}

function ageHours(publishedAt: string | null, now: number, unlisted: number): number {
  const t = publishedAt ? Date.parse(publishedAt) : NaN;
  return Number.isNaN(t) ? UNKNOWN_AGE_HOURS + unlisted : Math.max(0, (now - t) / MS_PER_HOUR);
}

/**
 * Score one platform's items. Heat = the larger of
 *   - engagement per hour of age (with gravity), and
 *   - measured engagement growth per hour since the reading in `previous`,
 * normalised so the hottest item on the platform is 100. Items without any
 * metrics, and every item of a `ranked` platform, go by the platform's own order.
 * `lastSeen`: when the platform last listed each item; one without a date or metrics cools down from then on.
 */
export function scoreItems(items: readonly RawItem[], previous: ReadonlyMap<string, Seen>, now: number, { ranked = false, lastSeen = [] }: { ranked?: boolean; lastSeen?: readonly number[] } = {}): NewsItem[] {
  const measured = items.map((item, rank) => {
    const id = itemId(item);
    const eng = engagement(item.metrics);
    const before = previous.get(id);
    const growth = before ? ((eng - before.engagement) * MS_PER_HOUR) / Math.max(now - before.at, GROWTH_WINDOW_MS) : 0;
    const unlisted = Math.max(0, now - (lastSeen[rank] ?? now)) / MS_PER_HOUR;
    if (ranked || eng <= 0) return { item, id, rank, growth, unlisted, raw: 1 / ((rank + 1) * (1 + unlisted)) };
    return { item, id, rank, growth, unlisted, raw: Math.max(eng / (ageHours(item.publishedAt, now, unlisted) + 2) ** GRAVITY, growth) };
  });

  const maxRaw = Math.max(...measured.map((m) => m.raw), Number.EPSILON);
  const risingIds = new Set(
    measured
      .filter((m) => m.growth > 0)
      .sort((a, b) => b.growth - a.growth)
      .slice(0, RISING_TOP_N)
      .map((m) => m.id),
  );

  return measured.map(({ item, id, rank, unlisted, raw }) => ({
    ...item,
    // an ended stream: its count was of people watching, never its views
    ...(item.live && unlisted >= LIVE_HOURS && { live: undefined, metrics: { ...item.metrics, views: undefined } }),
    id,
    rank,
    heat: Math.round((100 * raw) / maxRaw),
    rising: risingIds.has(id),
  }));
}
