import * as cheerio from "cheerio";

import { clip } from "../media.js";
import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchText } from "./http.js";

/** Telegram public channels through their web preview (t.me/s/<channel>): no login, the channel's latest ~20 posts. */
const CHANNELS = ["cnnbrk", "bbcbreaking", "nytimes", "bloomberg", "espn", "theeconomist", "telegram", "durov"] as const;
const MAX_BYTES = 2 * 1024 * 1024;

/** "1.2K" / "3M" / "845" -> number. */
const count = (raw: string): number | undefined => {
  const m = /^([\d.]+)\s*([KM]?)$/i.exec(raw.trim());
  return m ? Math.round(Number(m[1]) * ({ "": 1, K: 1e3, M: 1e6 }[m[2]!.toUpperCase() as "" | "K" | "M"] ?? 1)) : undefined;
};

export function parseChannel(html: string, channel: string): RawItem[] {
  const $ = cheerio.load(html);
  return $(".tgme_widget_message[data-post]")
    .toArray()
    .flatMap((el) => {
      const msg = $(el);
      const text = clip(msg.find(".tgme_widget_message_text").first().text(), 300);
      const post = msg.attr("data-post"); // "channel/123"
      if (!text || !post) return [];
      const photo = /url\('(https:[^']+)'\)/.exec(msg.find(".tgme_widget_message_photo_wrap").first().attr("style") ?? "")?.[1] ?? null;
      return [
        rawItem("telegram", {
          title: text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text,
          url: `https://t.me/${post}`,
          author: `@${channel}`,
          description: text.length > 140 ? text : "",
          publishedAt: isoOrNull(msg.find(".tgme_widget_message_date time").attr("datetime")),
          thumbnail: photo,
          metrics: { views: count(msg.find(".tgme_widget_message_views").first().text()) },
        }),
      ];
    });
}

/** The post number at the end of a t.me link. */
const idOf = (item: RawItem) => Number(item.url.split("/").pop());

/**
 * cursor null (live refresh) = every channel's newest posts. A cursor "channel:id,channel:id" asks each channel for the
 * posts before its oldest one seen, so the feed pages back through the channels' history. Ends when no channel has older posts.
 */
export async function fetchTelegram(cursor: string | null): Promise<Page> {
  const before = new Map(cursor ? cursor.split(",").map((p) => p.split(":") as [string, string]) : []);
  const pages = await Promise.allSettled(
    CHANNELS.filter((c) => !cursor || before.has(c)).map(async (c) => {
      const id = before.get(c);
      return { channel: c, items: parseChannel(await fetchText(`https://t.me/s/${c}${id ? `?before=${id}` : ""}`, 10_000, MAX_BYTES), c) };
    }),
  );
  const done = pages.flatMap((p) => (p.status === "fulfilled" ? [p.value] : []));
  const items = done.flatMap((p) => p.items);
  if (items.length === 0 && !cursor) throw new Error("Telegram channels returned no posts");
  const next = done.filter((p) => p.items.length > 0).map((p) => `${p.channel}:${Math.min(...p.items.map(idOf))}`);
  return { items: items.sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? "")), next: next.length > 0 ? next.join(",") : null };
}

/** Telegram's own per-channel search (t.me/s/<channel>?q=); one page, each channel's best matches. */
export async function searchTelegram(query: string, page: number): Promise<RawItem[]> {
  if (page > 0) return [];
  const pages = await Promise.allSettled(CHANNELS.map(async (c) => parseChannel(await fetchText(`https://t.me/s/${c}?q=${encodeURIComponent(query)}`, 10_000, MAX_BYTES), c)));
  return pages.flatMap((p) => (p.status === "fulfilled" ? p.value : [])).sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? ""));
}
