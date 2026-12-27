import type { Platform } from "@/lib/types";

/** Full class strings per platform (Tailwind only sees literal class names). */
export const ACCENT: Record<Platform, { text: string; tint: string }> = {
  youtube: { text: "text-youtube", tint: "bg-youtube/10" },
  hackernews: { text: "text-hackernews", tint: "bg-hackernews/10" },
  "4chan": { text: "text-4chan", tint: "bg-4chan/10" },
  bluesky: { text: "text-bluesky", tint: "bg-bluesky/10" },
  mastodon: { text: "text-mastodon", tint: "bg-mastodon/10" },
  lemmy: { text: "text-lemmy", tint: "bg-lemmy/10" },
  instagram: { text: "text-instagram", tint: "bg-instagram/10" },
  x: { text: "text-x", tint: "bg-x/10" },
  facebook: { text: "text-facebook", tint: "bg-facebook/10" },
  quora: { text: "text-quora", tint: "bg-quora/10" },
  reddit: { text: "text-reddit", tint: "bg-reddit/10" },
  news: { text: "text-news", tint: "bg-news/10" },
  trends: { text: "text-trends", tint: "bg-trends/10" },
  substack: { text: "text-substack", tint: "bg-substack/10" },
  devto: { text: "text-devto", tint: "bg-devto/10" },
  threads: { text: "text-threads", tint: "bg-threads/10" },
};

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";

/** Slide and fade for a popover or dialog, in and out. `display` and `overlay` are transitioned so it stays up while leaving. */
export const SLIDE_DOWN = "opacity-0 transition-[opacity,translate,display,overlay] transition-discrete duration-200 ease-out-expo open:opacity-100 open:translate-y-0 starting:open:opacity-0 motion-safe:-translate-y-2 motion-safe:starting:open:-translate-y-2";
export const SLIDE_UP = "opacity-0 transition-[opacity,translate,display,overlay] transition-discrete duration-300 ease-out-expo open:opacity-100 open:translate-y-0 starting:open:opacity-0 motion-safe:translate-y-4 motion-safe:starting:open:translate-y-4";
export const SLIDE_RIGHT = "opacity-0 transition-[opacity,translate,display,overlay] transition-discrete duration-300 ease-out-expo open:opacity-100 open:translate-x-0 starting:open:opacity-0 motion-safe:-translate-x-full motion-safe:starting:open:-translate-x-full";
