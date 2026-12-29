"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { getFeed, newSeed } from "@/lib/api";
import { openStory, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { AuthorName, metricsText, StoryPicture } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";

/** Put round the list where it stands beside the post: on a wide screen it stays in view and scrolls by itself. */
export const RAIL = "min-w-0 lg:sticky lg:top-14 lg:max-h-[calc(100dvh-3.5rem)] lg:self-start lg:overflow-y-auto lg:[scrollbar-width:thin]";

const scrollerOf = (el: Element) => {
  const rail = el.closest("[data-rail]");
  return rail && getComputedStyle(rail).overflowY === "auto" ? rail : el.closest('[role="dialog"]');
};

const UP_NEXT = 20;
export const LIST = "grid gap-3 @xl:grid-cols-2 @xl:gap-x-4 @xl:gap-y-6 @3xl:grid-cols-3"; // rows in a narrow column, cards in a wide one
const EMPTY_ROUNDS = 3; // pages with nothing new before the list gives up

export function UpNextCard({ item }: { item: NewsItem }) {
  const age = useAge(item.publishedAt);
  const meta = [metricsText(item).split(" · ")[0], age].filter(Boolean).join(" · ");
  return (
    <li className="slide-in">
      <a href={storyHref(item)} onClick={(e) => openStory(item, e)} className={`group flex gap-2 rounded-lg @xl:flex-col ${FOCUS}`}>
        <span className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-white/[0.06] @xl:w-full @xl:rounded-xl">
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

/** Each new story goes to the column that ends higher, so both reach the bottom together. Heights are reckoned, not waited for. */
function deal(fresh: NewsItem[], wide: HTMLElement | null, side: HTMLElement | null) {
  if (!wide || !side) return fresh.map((item) => ({ item, under: false }));
  let a = wide.getBoundingClientRect().bottom;
  let b = side.getBoundingClientRect().bottom;
  const across = wide.clientWidth >= 768 ? 3 : wide.clientWidth >= 576 ? 2 : 1; // LIST's @3xl and @xl
  const card = (((wide.clientWidth - 16 * (across - 1)) / across) * (9 / 16) + 134) / across; // picture, words and gap, shared by the line
  return fresh.map((item) => {
    const under = a <= b;
    if (under) a += card;
    else b += 92; // a row and its gap
    return { item, under };
  });
}

/** The placeholders of cards on their way. */
export function Waiting({ count }: { count: number }) {
  return (
    <ul aria-hidden="true" className={LIST}>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex gap-2 @xl:flex-col">
          <div className="aspect-video w-28 shrink-0 rounded-lg bg-white/[0.06] motion-safe:animate-pulse @xl:w-full" />
          <div className="flex-1 space-y-2 py-1">
            <div className="h-3 w-full rounded bg-white/10" />
            <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Other stories, more of them as their end is reached. With a `lead` (a post of words): it is framed on the left with cards under it, beside a narrow list. */
function Stories({ current, lead }: { current: string; lead?: ReactNode }) {
  const [items, setItems] = useState<ReturnType<typeof deal> | null>(null);
  const wide = useRef<HTMLUListElement>(null);
  const side = useRef<HTMLUListElement>(null);
  const [rounds, setRounds] = useState(0); // a finished page: the end is watched again
  const [done, setDone] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const sideEnd = useRef<HTMLDivElement>(null);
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
        const dealt = deal(fresh, wide.current, side.current);
        setItems((old) => [...(old ?? []), ...dealt]);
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

    // the list scrolls in its own rail where there is one, else the story page does. The large top margin: a long discussion can carry the reader past the end of this list
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { root: scrollerOf(el), rootMargin: "100000px 0px 3000px 0px" });
    watch.observe(el);
    // beside a long post the narrow list runs out far above that foot
    if (sideEnd.current) watch.observe(sideEnd.current);
    return () => {
      ctrl.abort();
      at.busy = false;
      watch.disconnect();
    };
  }, [current, seed, rounds, done]);

  const list = (under: boolean, ref: typeof side) => {
    const own = items?.filter((d) => d.under === under) ?? [];
    return (
      <>
        <ul ref={ref} className={LIST}>
          {own.map(({ item }) => (
            <UpNextCard key={item.id} item={item} />
          ))}
        </ul>
        {!done && (
          <div className={own.length ? "mt-3 @xl:mt-6" : ""}>
            <Waiting count={items === null ? 6 : under ? 3 : 2} />
          </div>
        )}
      </>
    );
  };
  // watched at the foot of the whole thing, whichever column is longer
  const foot = !done && <div ref={end} role="status" aria-label="Loading more stories" className="h-px" />;
  if (lead === undefined) {
    return (
      <>
        {list(false, side)}
        {foot}
      </>
    );
  }
  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="@container min-w-0">
          {/* Facebook's and Reddit's posts are cards already: no frame round those */}
          <div className="rounded-xl bg-zinc-950 p-4 ring-1 ring-white/10 sm:p-6 has-[[data-card]]:bg-transparent has-[[data-card]]:p-0 has-[[data-card]]:ring-0 sm:has-[[data-card]]:p-0">{lead}</div>
          <h2 className="mt-8 mb-3 text-sm font-semibold text-zinc-100">More stories</h2>
          {list(true, wide)}
        </div>
        <aside aria-label="Up next" className="@container min-w-0">
          <h2 className="mb-3 text-sm font-semibold text-zinc-100">Up next</h2>
          {list(false, side)}
          {!done && <div ref={sideEnd} className="h-px" />}
        </aside>
      </div>
      {foot}
    </>
  );
}

/** More stories beside or under the one being read, from everywhere. */
export function UpNext({ current, lead }: { current: string; lead?: ReactNode }) {
  if (lead !== undefined) return <Stories current={current} lead={lead} />;
  return (
    <aside aria-label="Up next" className="@container min-w-0">
      <h2 className="mb-3 text-sm font-semibold text-zinc-100">Up next</h2>
      <Stories current={current} />
    </aside>
  );
}
