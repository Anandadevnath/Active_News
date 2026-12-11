import type { Platform } from "@/lib/types";

/** Full class strings per platform (Tailwind only sees literal class names). */
export const ACCENT: Record<Platform, { text: string; border: string; tint: string }> = {
  youtube: { text: "text-youtube", border: "border-youtube", tint: "bg-youtube/10" },
  reddit: { text: "text-reddit", border: "border-reddit", tint: "bg-reddit/10" },
  hackernews: { text: "text-hackernews", border: "border-hackernews", tint: "bg-hackernews/10" },
  "4chan": { text: "text-4chan", border: "border-4chan", tint: "bg-4chan/10" },
  bluesky: { text: "text-bluesky", border: "border-bluesky", tint: "bg-bluesky/10" },
  mastodon: { text: "text-mastodon", border: "border-mastodon", tint: "bg-mastodon/10" },
  lemmy: { text: "text-lemmy", border: "border-lemmy", tint: "bg-lemmy/10" },
  instagram: { text: "text-instagram", border: "border-instagram", tint: "bg-instagram/10" },
  x: { text: "text-x", border: "border-x", tint: "bg-x/10" },
  news: { text: "text-news", border: "border-news", tint: "bg-news/10" },
  trends: { text: "text-trends", border: "border-trends", tint: "bg-trends/10" },
  wikipedia: { text: "text-wikipedia", border: "border-wikipedia", tint: "bg-wikipedia/10" },
  telegram: { text: "text-telegram", border: "border-telegram", tint: "bg-telegram/10" },
  github: { text: "text-github", border: "border-github", tint: "bg-github/10" },
  producthunt: { text: "text-producthunt", border: "border-producthunt", tint: "bg-producthunt/10" },
  substack: { text: "text-substack", border: "border-substack", tint: "bg-substack/10" },
  arxiv: { text: "text-arxiv", border: "border-arxiv", tint: "bg-arxiv/10" },
  devto: { text: "text-devto", border: "border-devto", tint: "bg-devto/10" },
};

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";
