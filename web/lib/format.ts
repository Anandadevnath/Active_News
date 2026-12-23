const YOUTUBE_ID_RE = /^[\w-]{11}$/;
const UNITS: [number, string][] = [
  [60, "s"],
  [60, "m"],
  [24, "h"],
  [7, "d"],
];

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

export function compact(n: number): string {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Only allow http(s) links from scraped data; anything else becomes inert. */
export function safeUrl(url: string | null | undefined): string | undefined {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

export function isYoutubeId(id: string): boolean {
  return YOUTUBE_ID_RE.test(id);
}
