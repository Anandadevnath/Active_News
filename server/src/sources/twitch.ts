import type { Page, RawItem } from "../types.js";
import { isoOrNull, rawItem } from "./feedItem.js";
import { fetchJson } from "./http.js";

/**
 * Twitch's live streams through the GraphQL endpoint its own site calls signed out. Unofficial, and paging by cursor
 * fails Twitch's integrity check, so each read is one pass: the top streams of the top categories, and one page of search.
 */
// the public client ID Twitch's own web page sends from every browser
const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const STREAM = "title viewersCount createdAt previewImageURL(width:440,height:248) game{displayName} broadcaster{login displayName profileImageURL(width:70) roles{isPartner}}";

interface Stream {
  title?: string | null;
  viewersCount?: number;
  createdAt?: string;
  previewImageURL?: string | null;
  game?: { displayName?: string } | null;
  broadcaster?: { login?: string; displayName?: string; profileImageURL?: string | null; roles?: { isPartner?: boolean } | null } | null;
}
interface Streams {
  edges: { node: Stream }[];
}

export function parseStream(s: Stream): RawItem | null {
  const who = s.broadcaster;
  if (!who?.login || !/^\w+$/.test(who.login) || !s.title?.trim()) return null;
  return rawItem("twitch", {
    title: s.title.trim(),
    url: `https://www.twitch.tv/${who.login}`,
    author: who.displayName || who.login,
    avatar: who.profileImageURL ?? undefined,
    verified: who.roles?.isPartner || undefined,
    description: s.game?.displayName ?? "",
    publishedAt: isoOrNull(s.createdAt),
    live: true,
    thumbnail: s.previewImageURL ?? null,
    metrics: { views: s.viewersCount ?? 0 },
  });
}

/** GraphQL answers a refusal with HTTP 200 and the field set to null. */
async function ask<T>(query: string, field: string, variables?: Record<string, string>): Promise<T> {
  const res = await fetchJson<{ data?: Record<string, T | null>; errors?: { message?: string }[] }>("https://gql.twitch.tv/gql", undefined, {
    method: "POST",
    headers: { "Client-Id": CLIENT_ID },
    body: JSON.stringify({ query, variables }),
  });
  const data = res.data?.[field];
  if (!data) throw new Error(`Twitch refused the request: ${res.errors?.[0]?.message ?? "no data"}`);
  return data;
}

const toItems = (streams: Stream[]): RawItem[] => [...new Map(streams.flatMap((s) => parseStream(s) ?? []).map((i) => [i.url, i])).values()];

export async function fetchTwitch(): Promise<Page> {
  const games = await ask<{ edges: { node: { streams: Streams | null } }[] }>(`{games(first:20){edges{node{streams(first:20){edges{node{${STREAM}}}}}}}}`, "games");
  const items = toItems(games.edges.flatMap((g) => g.node.streams?.edges.map((e) => e.node) ?? []));
  if (items.length === 0) throw new Error("Twitch returned no live streams");
  return { items, next: null };
}

export async function searchTwitch(query: string, page: number): Promise<RawItem[]> {
  if (page > 0) return [];
  const found = await ask<Streams>(`query($q:String!){searchStreams(userQuery:$q,first:30){edges{node{${STREAM}}}}}`, "searchStreams", { q: query });
  return toItems(found.edges.map((e) => e.node));
}
