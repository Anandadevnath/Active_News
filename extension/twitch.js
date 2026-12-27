// Twitch GraphQL answers -> Active News NewsItem. Mirrors the server's parser (server/src/sources/twitch.ts).

import { scoreRaw } from "./util.js";

const STREAM = "title viewersCount createdAt previewImageURL(width:440,height:248) game{displayName} broadcaster{login displayName profileImageURL(width:70) roles{isPartner}}";
export const FOLLOWED_QUERY = `{currentUser{followedLiveUsers(first:30){edges{node{stream{${STREAM}}}}}}}`;

function parseStream(s) {
  const who = s?.broadcaster;
  if (!who?.login || !/^\w+$/.test(who.login) || !s.title?.trim()) return null;
  const url = `https://www.twitch.tv/${who.login}`;
  return {
    platform: "twitch",
    title: s.title.trim(),
    url,
    author: who.displayName || who.login,
    avatar: who.profileImageURL ?? undefined,
    verified: who.roles?.isPartner || undefined,
    description: s.game?.displayName ?? "",
    publishedAt: s.createdAt ?? null,
    discussionUrl: null,
    video: null,
    live: true,
    thumbnail: s.previewImageURL ?? null,
    metrics: { views: s.viewersCount ?? 0 },
  };
}

/** The followed channels that are live now. */
export const followedItems = (user, now = Date.now()) => scoreRaw((user.followedLiveUsers?.edges ?? []).flatMap((e) => parseStream(e.node?.stream) ?? []), now);
