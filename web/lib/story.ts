"use client";

import { useSyncExternalStore, type MouseEvent } from "react";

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
