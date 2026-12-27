import type { NewsItem } from "./types";

const YOUTUBE_ID_RE = /^[\w-]{11}$/;
const UNITS: [number, string][] = [
  [60, "s"],
  [60, "m"],
  [24, "h"],
  [7, "d"],
];

/** How a script scrolls: at once for a reader who asked for less motion. */
export const smoothScroll = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/** The first page's rising stories with a picture, for the shelf; fewer than four make none. */
export function pickShelf(items: readonly NewsItem[]): NewsItem[] {
  const rising = items.slice(0, 30).filter((i) => i.rising && safeUrl(i.thumbnail));
  return rising.length >= 4 ? rising.slice(0, 12) : [];
}

/** "12m ago" style relative time; null for missing or bad timestamps. */
export function timeAgo(iso: string | null, now: number | null): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t) || now === null) return null;
  let value = Math.max(0, Math.round((now - t) / 1000));
  for (const [size, unit] of UNITS) {
    if (value < size) return `${value}${unit} ago`;
    value = Math.floor(value / size);
  }
  // `value` is in weeks here
  const days = Math.floor((now - t) / 86_400_000);
  if (days < 30) return `${value}w ago`;
  return days < 365 ? `${Math.floor(days / 30)}mo ago` : `${Math.floor(days / 365)}y ago`;
}

const COMPACT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }); // slow to build, and every card needs it

export function compact(n: number): string {
  return COMPACT.format(n);
}

/** 11231 -> "3:07:11", 45 -> "0:45". */
export function clock(seconds: number): string {
  const two = (n: number) => String(Math.floor(n % 60)).padStart(2, "0");
  return seconds < 3600 ? `${Math.floor(seconds / 60)}:${two(seconds)}` : `${Math.floor(seconds / 3600)}:${two(seconds / 60)}:${two(seconds)}`;
}

/** Only allow http(s) links from scraped data; anything else becomes inert. */
export function safeUrl(url: string | null | undefined): string | undefined {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

export function isYoutubeId(id: string): boolean {
  return YOUTUBE_ID_RE.test(id);
}

/** A link's site without "www."; null without a link. */
export const hostOf = (url: string | undefined): string | null => (url ? new URL(url).hostname.replace(/^www\./, "") : null);

/** The text of anything thrown: not everything thrown is an Error. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
