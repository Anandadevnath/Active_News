"use client";

import { useEffect, useRef, useState } from "react";

import { getFeed, newSeed } from "@/lib/api";
import { alreadyRead, extensionFeedPage, hasExtension, isExtensionOnly } from "@/lib/extension";
import { openStory, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type Filter, type NewsItem, type Platform } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { AuthorName, metricsText, StoryPicture } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";

const UP_NEXT = 20;
const EMPTY_ROUNDS = 3; // pages with nothing new before the list gives up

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

/** One list of other stories that grows as its end is reached. */
function Stories({ filter, current }: { filter: Filter; current: string }) {
  const [items, setItems] = useState<NewsItem[] | null>(null);
  const [rounds, setRounds] = useState(0); // a finished page: the end is watched again
  const [done, setDone] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const [seed] = useState(newSeed);
  const paging = useRef({ offset: 0, empty: 0, busy: false, seen: new Set([current]) });

  useEffect(() => {
    const el = end.current;
    if (!el || done) return;
    const ctrl = new AbortController();
    const at = paging.current;

    const read = async (): Promise<{ items: readonly NewsItem[]; more: boolean }> => {
      if (!isExtensionOnly(filter)) {
        const page = await getFeed(filter, at.offset, UP_NEXT, seed, "hot", ctrl.signal);
        at.offset += page.items.length;
        return { items: page.items, more: page.hasMore && page.items.length > 0 };
      }
      // first what this page already read, which asks the reader's account for nothing; more only when the end is reached
      const held = rounds === 0 ? alreadyRead(filter, current) : [];
      if (held.length > 0 || !hasExtension()) return { items: held, more: hasExtension() };
      const page = await extensionFeedPage(filter, seed, "hot", UP_NEXT);
      return { items: page.items, more: page.hasMore };
    };

    const load = async () => {
      if (at.busy) return;
      at.busy = true;
      try {
        const page = await read();
        if (ctrl.signal.aborted) return;
        const fresh = page.items.filter((i) => !at.seen.has(i.url) && at.seen.add(i.url));
        at.empty = fresh.length ? 0 : at.empty + 1;
        setItems((old) => [...(old ?? []), ...fresh]);
        if (!page.more || at.empty >= EMPTY_ROUNDS) setDone(true);
        setRounds((n) => n + 1);
      } catch {
        if (!ctrl.signal.aborted) {
          setItems((old) => old ?? []);
          setDone(true);
        }
      } finally {
        at.busy = false;
      }
    };

    // the story page scrolls, not the window. The large top margin: a long discussion can carry the reader past the end of this list
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { root: el.closest('[role="dialog"]'), rootMargin: "100000px 0px 600px 0px" });
    watch.observe(el);
    return () => {
      ctrl.abort();
      at.busy = false;
      watch.disconnect();
    };
  }, [filter, current, seed, rounds, done]);

  return (
    <>
      {items !== null && (
        <ul className="space-y-2">
          {items.map((i) => (
            <UpNextCard key={i.id} item={i} />
          ))}
        </ul>
      )}
      {!done && (
        <div ref={end}>
          <ul aria-busy="true" aria-label="Loading more stories" className={items?.length ? "mt-2 space-y-2" : "space-y-2"}>
            {Array.from({ length: items === null ? 6 : 2 }, (_, i) => (
              <li key={i} className="flex gap-2">
                <div className="aspect-video w-40 shrink-0 rounded-lg bg-white/[0.06] motion-safe:animate-pulse" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-3 w-full rounded bg-white/10" />
                  <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** More stories beside the one being read: from the same platform, or from everywhere. */
export function UpNext({ platform, current }: { platform: Platform; current: string }) {
  // without the extension, a platform read with the reader's own login has only what this page already read
  const none = isExtensionOnly(platform) && !hasExtension() && alreadyRead(platform, current).length === 0;
  const [filter, setFilter] = useState<Filter>(none ? "all" : platform);

  const chip = (value: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === value}
      onClick={() => setFilter(value)}
      className={`h-8 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors ${filter === value ? "bg-white text-black" : "bg-white/10 text-zinc-100 hover:bg-white/20"} ${FOCUS}`}
    >
      {label}
    </button>
  );

  return (
    <aside aria-label="Up next" className="min-w-0">
      <div className="mb-3 flex gap-2">
        {!none && chip(platform, `From ${PLATFORM_LABEL[platform]}`)}
        {chip("all", "All")}
      </div>
      <Stories key={filter} filter={filter} current={current} />
    </aside>
  );
}
