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
  github: { text: "text-github", tint: "bg-github/10" },
  producthunt: { text: "text-producthunt", tint: "bg-producthunt/10" },
  substack: { text: "text-substack", tint: "bg-substack/10" },
  devto: { text: "text-devto", tint: "bg-devto/10" },
};

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";
