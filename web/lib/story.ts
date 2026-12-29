"use client";

import { useSyncExternalStore, type MouseEvent } from "react";

import { readsProfiles } from "./extension";
import { PLATFORMS, type NewsItem, type Platform } from "./types";

/** Which story the page shows over the feed, read from the address so it can be shared and survives a reload. */
export interface OpenStory {
  platform: Platform;
  url: string;
  discussion: string | null;
  item: NewsItem | null; // the card it was opened from; null for a shared link
}

const CHANGE = "storychange";
const cards = new Map<string, NewsItem>(); // cards opened this visit, by link: the page shows them at once

export function storyHref(item: NewsItem): string {
  const params = new URLSearchParams({ story: item.platform, url: item.url });
  if (item.discussionUrl && item.discussionUrl !== item.url) params.set("discussion", item.discussionUrl);
  return `/?${params}`;
}

/** A plain click opens the story over the feed; ctrl/cmd/middle click keep the browser's own new-tab behaviour. */
export function openStory(item: NewsItem, e: MouseEvent, hash = ""): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  cards.set(item.url, item);
  history.pushState({ story: true }, "", storyHref(item) + hash);
  dispatchEvent(new Event(CHANGE));
}

/** Whose posts a profile page lists: told by one of their posts. */
export interface ProfileOf {
  platform: Platform;
  url: string; // that post's own page
  author: string;
}

const PROFILES: readonly Platform[] = ["youtube", "bluesky", "mastodon", "devto", "hackernews", "lemmy", "substack"];

// read by the extension, with the reader's own login
const EXTENSION_PROFILES: readonly Platform[] = ["x", "instagram", "reddit", "facebook", "threads", "quora"];

/** Null where the platform has no profile page here, or the post names nobody. */
export function profileOf(item: NewsItem | null): ProfileOf | null {
  if (!item || !item.author) return null;
  // a reel's or a group's link names no profile
  if (item.platform === "facebook" && /facebook\.com\/(watch|reel|reels|groups|share|photo|events|\d+)\b/.test(item.url)) return null;
  if (item.platform === "quora" && !/quora\.com\/(profile\/|[^?#]*\/answer\/)/.test(item.url)) return null;
  return PROFILES.includes(item.platform) || readsProfiles(item.platform) ? { platform: item.platform, url: item.platform === "youtube" || item.platform === "substack" ? item.url : (item.discussionUrl ?? item.url), author: item.author } : null;
}

/** Whether the link stands only where the extension is: the server's HTML has none, so it waits for hydration. */
export const needsExtension = (platform: Platform) => EXTENSION_PROFILES.includes(platform);

export const profileHref = ({ platform, url, author }: ProfileOf) => `/?${new URLSearchParams({ profile: platform, url, author })}`;

export function openProfile(who: ProfileOf, e: MouseEvent): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  history.pushState({ story: true }, "", profileHref(who));
  dispatchEvent(new Event(CHANGE));
}

let shown: { search: string; who: ProfileOf | null } = { search: "", who: null };

function readProfile(): ProfileOf | null {
  const search = location.search;
  if (search === shown.search) return shown.who;
  const q = new URLSearchParams(search);
  const platform = q.get("profile") as Platform | null;
  const url = q.get("url");
  const who = platform && url && (PROFILES.includes(platform) || EXTENSION_PROFILES.includes(platform)) && /^https?:\/\//.test(url) ? { platform, url, author: q.get("author") ?? "" } : null;
  shown = { search, who };
  return who;
}

export function useOpenProfile(): ProfileOf | null {
  return useSyncExternalStore(subscribe, readProfile, () => null);
}

/** Back to the feed: the browser's Back when the story was opened here, else drop it from the address. */
export function closeStory(): void {
  if ((history.state as { story?: boolean } | null)?.story) {
    history.back();
    return;
  }
  history.replaceState(null, "", "/");
  dispatchEvent(new Event(CHANGE));
}

let cached: { search: string; story: OpenStory | null } = { search: "", story: null };

function read(): OpenStory | null {
  const search = location.search;
  if (search === cached.search) return cached.story; // useSyncExternalStore needs the same object while nothing changed
  const q = new URLSearchParams(search);
  const platform = q.get("story");
  const url = q.get("url");
  const story =
    platform && url && (PLATFORMS as readonly string[]).includes(platform) && /^https?:\/\//.test(url)
      ? { platform: platform as Platform, url, discussion: q.get("discussion"), item: cards.get(url) ?? null }
      : null;
  cached = { search, story };
  return story;
}

function subscribe(onChange: () => void): () => void {
  addEventListener("popstate", onChange);
  addEventListener(CHANGE, onChange);
  return () => {
    removeEventListener("popstate", onChange);
    removeEventListener(CHANGE, onChange);
  };
}

export function useOpenStory(): OpenStory | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
