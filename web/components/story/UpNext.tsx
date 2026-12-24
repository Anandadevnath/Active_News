"use client";

import { useEffect, useState } from "react";

import { getFeed, newSeed } from "@/lib/api";
import { alreadyRead, isExtensionOnly } from "@/lib/extension";
import { openStory, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type Filter, type NewsItem, type Platform } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { AuthorName, metricsText, StoryPicture } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";

const UP_NEXT = 20;

function UpNextCard({ item }: { item: NewsItem }) {
  const age = useAge(item.publishedAt);
  const meta = [metricsText(item).split(" · ")[0], age].filter(Boolean).join(" · ");
  return (
    <li>
      <a href={storyHref(item)} onClick={(e) => openStory(item, e)} className={`group flex gap-2 rounded-lg ${FOCUS}`}>
        <span className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-white/[0.06]">
          <StoryPicture item={item} className="size-full object-cover" logo="size-9" />
        </span>
        <span className="min-w-0 py-0.5">
          <span className="line-clamp-2 text-sm leading-snug font-medium text-zinc-100 [overflow-wrap:anywhere]">{item.title}</span>
          <span className="mt-1 block text-xs text-zinc-400">
            <AuthorName name={item.author || PLATFORM_LABEL[item.platform]} verified={item.verified} />
          </span>
          <span className="block truncate text-xs text-zinc-400">
            <span className={ACCENT[item.platform].text}>{PLATFORM_LABEL[item.platform]}</span>
            {meta && ` · ${meta}`}
          </span>
        </span>
      </a>
    </li>
  );
}

/** More stories beside the one being read: from the same platform, or from everywhere. */
export function UpNext({ platform, current }: { platform: Platform; current: string }) {
  // the server has no posts of a platform read with the reader's own login: only those this page already read
  const own = isExtensionOnly(platform) ? alreadyRead(platform, current) : null;
  const [filter, setFilter] = useState<Filter>(own?.length === 0 ? "all" : platform);
  const [items, setItems] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    (isExtensionOnly(filter) ? Promise.resolve(alreadyRead(filter, current)) : getFeed(filter, 0, UP_NEXT + 1, newSeed(), "hot", ctrl.signal).then((page) => page.items))
      .then((found) => setItems(found.filter((i) => i.url !== current).slice(0, UP_NEXT)))
      .catch(() => !ctrl.signal.aborted && setItems([]));
    return () => ctrl.abort();
  }, [filter, current]);

  const chip = (value: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === value}
      onClick={() => {
        setItems(null);
        setFilter(value);
      }}
      className={`h-8 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors ${filter === value ? "bg-white text-black" : "bg-white/10 text-zinc-100 hover:bg-white/20"} ${FOCUS}`}
    >
      {label}
    </button>
  );

  return (
    <aside aria-label="Up next" className="min-w-0">
      <div className="mb-3 flex gap-2">
        {own?.length !== 0 && chip(platform, `From ${PLATFORM_LABEL[platform]}`)}
        {chip("all", "All")}
      </div>
      {items === null ? (
        <ul aria-busy="true" className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex gap-2">
              <div className="aspect-video w-40 shrink-0 rounded-lg bg-white/[0.06] motion-safe:animate-pulse" />
              <div className="flex-1 space-y-2 py-1">
                <div className="h-3 w-full rounded bg-white/10" />
                <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => (
            <UpNextCard key={i.id} item={i} />
          ))}
        </ul>
      )}
    </aside>
  );
}
