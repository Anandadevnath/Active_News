import { remember } from "../search-cache.js";
import type { RawItem } from "../types.js";
import { QueryPager } from "./pager.js";
import { innertube, parseEntry, videoToEntry } from "./youtube.js";

/** A video in a channel's own list (youtubei.js LockupView). */
interface Lockup {
  content_id?: string;
  content_type?: string;
  content_image?: { overlays?: { badges?: { text?: string }[] }[] };
  metadata?: { title?: { toString(): string }; metadata?: { metadata_rows?: { metadata_parts?: { text?: { toString(): string } }[] }[] } };
}

interface Feed {
  videos: Lockup[];
  has_continuation: boolean;
  getContinuation(): Promise<Feed>;
}

interface Owner {
  id: string;
  name: string;
  avatar?: string;
}

const SCALE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };

export function lockupToItem(v: Lockup, owner: Pick<Owner, "name" | "avatar">): RawItem | null {
  if (v.content_type !== "VIDEO" || !v.content_id) return null;
  const parts = (v.metadata?.metadata?.metadata_rows ?? []).flatMap((r) => r.metadata_parts ?? []).map((p) => p.text?.toString() ?? "");
  const views = parts.map((p) => /^([\d.,]+)\s*([KMB])?(?:\s*(?:views?|watching))?$/.exec(p)).find(Boolean);
  const badges = (v.content_image?.overlays ?? []).flatMap((o) => o.badges ?? []).map((b) => b.text ?? "");
  const length = badges.find((b) => /^\d+(:\d\d)+$/.test(b));
  return parseEntry({
    id: v.content_id,
    title: v.metadata?.title?.toString(),
    channel: owner.name,
    avatar: owner.avatar,
    published: parts.find((p) => / ago$/.test(p)),
    view_count: views ? Math.round(Number(views[1]!.replace(/,/g, "")) * (SCALE[views[2] ?? ""] ?? 1)) : 0,
    duration: length?.split(":").reduce((total, n) => total * 60 + Number(n), 0),
    live_status: badges.includes("LIVE") ? "is_live" : null,
  });
}

/** A Short in a channel's list names no channel. */
function shortToItem(v: object, owner: Owner): RawItem | null {
  return parseEntry({ ...videoToEntry(v), channel: owner.name, avatar: owner.avatar });
}

const owners = new Map<string, Owner>(); // video id -> its channel, so later pages ask only for videos
const pager = new QueryPager<Feed>();
const MAX_OWNERS = 500;

async function ownerOf(videoId: string): Promise<Owner> {
  const known = owners.get(videoId);
  if (known) return known;
  const yt = await innertube();
  const id = (await yt.getBasicInfo(videoId)).basic_info.channel_id;
  if (!id) throw new Error("YouTube names no channel for this video");
  const { metadata } = await yt.getChannel(id);
  const owner = { id, name: metadata.title ?? "", avatar: metadata.avatar?.[0]?.url };
  remember(owners, videoId, owner, MAX_OWNERS);
  return owner;
}

/** One page of the videos of the channel that posted `videoId`, newest first. */
export async function loadChannel(videoId: string, page: number): Promise<{ name: string; avatar?: string; items: RawItem[]; hasMore: boolean }> {
  const owner = await ownerOf(videoId);
  let hasMore = false;
  const items = await pager.page(owner.id, page, async (cursor) => {
    let feed = cursor ? await cursor.getContinuation() : null;
    if (!feed) {
      const channel = await (await innertube()).getChannel(owner.id);
      if (!channel.has_videos && !channel.has_shorts) return { items: [], next: null };
      // a channel of Shorts alone has no Videos tab
      feed = (await (channel.has_videos ? channel.getVideos() : channel.getShorts())) as unknown as Feed;
    }
    hasMore = feed.has_continuation;
    const found = feed.videos.map((v) => (v.content_type ? lockupToItem(v, owner) : shortToItem(v, owner))).filter((i): i is RawItem => i !== null);
    return { items: found, next: hasMore ? feed : null };
  });
  return { name: owner.name, avatar: owner.avatar, items, hasMore };
}
