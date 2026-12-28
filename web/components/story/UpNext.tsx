"use client";

import { useEffect, useRef, useState } from "react";

import { getFeed, newSeed } from "@/lib/api";
import { openStory, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";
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
        <span className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-white/[0.06]">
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
function Stories({ current }: { current: string }) {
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

    const read = async () => {
      const page = await getFeed("all", at.offset, UP_NEXT, seed, "hot", ctrl.signal);
      at.offset += page.items.length;
      return { items: page.items, more: page.hasMore && page.items.length > 0 };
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
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { root: el.closest('[role="dialog"]'), rootMargin: "100000px 0px 3000px 0px" });
    watch.observe(el);
    return () => {
      ctrl.abort();
      at.busy = false;
      watch.disconnect();
    };
  }, [current, seed, rounds, done]);

  return (
    <>
      {items !== null && (
        <ul className="space-y-3">
          {items.map((i) => (
            <UpNextCard key={i.id} item={i} />
          ))}
        </ul>
      )}
      {!done && (
        <div ref={end}>
          <ul aria-busy="true" aria-label="Loading more stories" className={items?.length ? "mt-3 space-y-3" : "space-y-3"}>
            {Array.from({ length: items === null ? 6 : 2 }, (_, i) => (
              <li key={i} className="flex gap-2">
                <div className="aspect-video w-28 shrink-0 rounded-lg bg-white/[0.06] motion-safe:animate-pulse" />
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

/** More stories beside the one being read, from everywhere. */
export function UpNext({ current }: { current: string }) {
  return (
    <aside aria-label="Up next" className="min-w-0">
      <h2 className="mb-3 text-sm font-semibold text-zinc-100">Up next</h2>
      <Stories current={current} />
    </aside>
  );
}
