import { clip, epochIso, https, stripHtml } from "../media.js";
import type { RawItem } from "../types.js";

// ---- shapes of the private API (only the fields this source uses) ----

interface IgCandidate {
  url?: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * The same post comes in two shapes: the REST API (/feed/tag, /feed/reels_media) spells it code / image_versions2 /
 * video_versions, and the profile GraphQL spells it shortcode / display_url / video_url + is_video. Both are read.
 */
export interface IgMedia {
  code?: string | null;
  shortcode?: string | null;
  media_type?: number; // 1 image, 2 video, 8 carousel
  image_versions2?: { candidates?: IgCandidate[] };
  display_url?: string | null;
  video_versions?: { url?: string | null }[];
  video_url?: string | null;
  is_video?: boolean;
  carousel_media?: IgMedia[];
  edge_sidecar_to_children?: { edges?: { node?: IgMedia }[] };
  user?: { username?: string; full_name?: string; profile_pic_url?: string } | null;
  owner?: { username?: string; full_name?: string; profile_pic_url?: string } | null;
  caption?: { text?: string | null } | null;
  edge_media_to_caption?: { edges?: { node?: { text?: string | null } }[] };
  taken_at?: number;
  taken_at_timestamp?: number;
  like_count?: number;
  edge_liked_by?: { count?: number };
  comment_count?: number;
  edge_media_to_comment?: { count?: number };
  play_count?: number;
  view_count?: number;
  product_type?: string | null; // "clips" for reels
}

export interface IgFeedPage {
  data?: {
    xdt_api__v1__feed__user_timeline_graphql_connection?: {
      edges?: { node?: IgMedia }[];
      page_info?: { end_cursor?: string | null; has_next_page?: boolean };
    } | null;
  } | null;
}

const codeOf = (m: IgMedia): string | null => (m.code ?? m.shortcode ?? "").trim() || null;

const captionOf = (m: IgMedia): string =>
  stripHtml(m.caption?.text ?? m.edge_media_to_caption?.edges?.[0]?.node?.text);

const takenAt = (m: IgMedia): number | null => m.taken_at ?? m.taken_at_timestamp ?? null;

/** The picture or clip a post offers: the largest image candidate, and its video when it has one. */
function mediaOf(m: IgMedia): { thumbnail: string | null; video: RawItem["video"] } {
  const candidates = (m.image_versions2?.candidates ?? []).filter((c) => c.url?.startsWith("https://"));
  const best = candidates.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
  const file = https(m.video_versions?.find((v) => v.url?.startsWith("https://"))?.url) ?? https(m.video_url);
  return {
    thumbnail: https(best?.url) ?? https(m.display_url),
    video: file ? { kind: "file", url: file } : null,
  };
}

/** The first slide of a carousel (the rest stay behind the post link). */
function firstSlide(m: IgMedia): IgMedia {
  return m.carousel_media?.[0] ?? m.edge_sidecar_to_children?.edges?.[0]?.node ?? m;
}

/** One post or reel as a story; null when it has no code at all. */
export function parseIgMedia(m: IgMedia): RawItem | null {
  const code = codeOf(m);
  if (!code) return null;
  const author = m.user?.username ?? m.owner?.username ?? "";
  const caption = captionOf(m);
  const reel = m.product_type === "clips" || m.media_type === 2;
  const { thumbnail, video } = mediaOf(firstSlide(m));
  const title = clip(caption, 140) || (author ? `@${author} on Instagram` : "Instagram post");
  const metrics: RawItem["metrics"] = {};
  const score = m.like_count ?? m.edge_liked_by?.count;
  if (score) metrics.score = score;
  const comments = m.comment_count ?? m.edge_media_to_comment?.count;
  if (comments) metrics.comments = comments;
  const views = m.play_count ?? m.view_count;
  if (views) metrics.views = views;
  const avatar = m.user?.profile_pic_url ?? m.owner?.profile_pic_url;
  return {
    platform: "instagram",
    title,
    url: `https://www.instagram.com/${reel ? "reel" : "p"}/${code}/`,
    author: author ? `@${author}` : "",
    ...(avatar?.startsWith("https://") && { avatar }),
    description: caption && caption !== title ? clip(caption) : "",
    publishedAt: epochIso(takenAt(m)),
    discussionUrl: null,
    video,
    thumbnail,
    metrics,
  };
}

const parseAll = (posts: readonly (IgMedia | null | undefined)[]): RawItem[] =>
  posts.map((p) => (p ? parseIgMedia(p) : null)).filter((i): i is RawItem => i !== null);

/** The profile tab's posts (xdt_api__v1__feed__user_timeline_graphql_connection) and its next cursor. */
export function parseIgFeed(data: IgFeedPage): { items: RawItem[]; next: string | null } {
  const media = data.data?.xdt_api__v1__feed__user_timeline_graphql_connection;
  const items = parseAll((media?.edges ?? []).map((e) => e.node));
  return { items, next: media?.page_info?.has_next_page ? (media.page_info.end_cursor ?? null) : null };
}
