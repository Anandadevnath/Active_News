import type { Video } from "./types.js";

const DESCRIPTION_MAX = 280;
const YOUTUBE_ID_RE = /^[\w-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"]);
const VIDEO_FILE_RE = /^https:\/\/[^\s"']+\.(mp4|webm)(\?[^\s"']*)?$/i;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'", "#39": "'", nbsp: " " };

export function clip(text: string | null | undefined, limit = DESCRIPTION_MAX): string {
  const flat = (text ?? "").split(/\s+/).filter(Boolean).join(" ");
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

/** A post's first sentence when it is a readable headline (20-limit chars), else its clipped text. */
export function headline(text: string | null | undefined, limit = 140): string {
  const flat = clip(text, Number.MAX_SAFE_INTEGER);
  const first = new RegExp(`^(.{20,${limit - 1}}?[.!?])(\\s|$)`).exec(flat)?.[1];
  return first ?? clip(flat, limit);
}

// a number past Unicode's end would throw: such a reference stays as written
const char = (code: number, raw: string) => (code <= 0x10ffff ? String.fromCodePoint(code) : raw);

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => char(parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec: string) => ENTITIES[`#${dec}`] ?? char(Number(dec), m))
    .replace(/&(\w+);/g, (m, name: string) => ENTITIES[name] ?? m);
}

export function stripHtml(html: string | null | undefined): string {
  return decodeEntities((html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).trim();
}

export function youtubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!YOUTUBE_HOSTS.has(parsed.hostname)) return null;
  const parts = parsed.pathname.split("/");
  const candidate = parsed.hostname.endsWith("youtu.be")
    ? parts[1]
    : ["shorts", "embed", "live"].includes(parts[1] ?? "")
      ? parts[2]
      : parsed.searchParams.get("v");
  return candidate && YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

/** A link to a picture file. */
export const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;

export function isVideoFile(url: unknown): url is string {
  return typeof url === "string" && VIDEO_FILE_RE.test(url);
}

/** The link when it is https, else null: the page shows and opens nothing else. */
export const https = (url: string | null | undefined): string | null => (url?.startsWith("https://") ? url : null);

export function videoFor(url: string, fileUrl?: string | null): Video | null {
  const youtube = youtubeId(url);
  if (youtube) return { kind: "youtube", id: youtube };
  return fileUrl && isVideoFile(fileUrl) ? { kind: "file", url: fileUrl } : null;
}

export function youtubeThumb(video: Video | null): string | null {
  return video?.kind === "youtube" ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : null;
}

export function epochIso(seconds: number | null | undefined): string | null {
  return seconds ? new Date(seconds * 1000).toISOString() : null;
}

/** A post's words without its links, for a title; the text as it is when it is only links. */
export function withoutLinks(text: string): string {
  return text.replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim() || text;
}
