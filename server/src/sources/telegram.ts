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

/** The newest posts of every channel, newest first; a failing channel is skipped. */
export async function fetchTelegram(): Promise<Page> {
  const pages = await Promise.allSettled(CHANNELS.map(async (c) => parseChannel(await fetchText(`https://t.me/s/${c}`, 10_000, MAX_BYTES), c)));
  const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
  if (items.length === 0) throw new Error("Telegram channels returned no posts");
  return { items: items.sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? "")), next: null };
}
