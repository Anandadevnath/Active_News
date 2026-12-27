"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { LOGIN_URL, hasExtension, isExtensionOnly, type LivePlatform } from "@/lib/extension";
import { timeAgo } from "@/lib/format";
import { recordSeen } from "@/lib/seen";
import { PLATFORM_LABEL, fixHint } from "@/lib/types";
import { useNow } from "@/lib/useNow";

import { NewsCard } from "./NewsCard";
import { RisingShelf } from "./RisingShelf";
import { SkeletonCard } from "./SkeletonCard";
import { useFeedPages, type FeedQuery } from "./useFeedPages";
import { ArrowUpIcon, LogoMark } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] items-stretch gap-x-4 gap-y-10";
const TEXT_LINK = "font-semibold text-zinc-100 underline underline-offset-4 hover:text-white";
const SEEN_FLUSH_MS = 3000;
const SEEN_VISIBLE_RATIO = 0.6;

let storiesShownOnce = false; // the loading screen is for the first load of a visit; later tabs show the skeletons alone

interface FeedListProps extends FeedQuery {
  heading: string;
  onShowSeen: () => void;
}

/** Says how old the stories are when they are the cached ones. Its own component: the clock redraws only this line. */
function SavedNote({ at }: { at: number }) {
  const age = timeAgo(new Date(at).toISOString(), useNow());
  return (
    <p data-saved role="status" className="mb-4 text-sm text-amber-300">
      Showing stories saved {age}.
    </p>
  );
}

/** The stories as an endless grid, and what stands at its end. useFeedPages reads the pages. */
function FeedListImpl({ filter, sort, kind, query, topics, heading, includeSeen, initial, onShowSeen }: FeedListProps) {
  const { savedAt, items, shown, shelf, hasMore, paused, error, liveNew, hiddenCount, searchErrors, pending, sentinel, tryAgain, keepLooking, showLiveNew } = useFeedPages({ filter, sort, kind, query, topics, includeSeen, initial });
  const [cols, setCols] = useState(1); // grid columns right now: the shelf goes after the first row
  const pendingSeen = useRef(new Set<string>());
  const cardObserver = useRef<IntersectionObserver | null>(null);
  const gridObserver = useRef<ResizeObserver | null>(null);
  const isSearch = query.length > 0;
  const [firstLoad] = useState(() => !storiesShownOnce);
  useEffect(() => {
    if (items.length > 0) storiesShownOnce = true;
  }, [items.length]);

  const shownCount = useMemo(() => items.filter(shown).length, [items, shown]);

  useEffect(() => {
    if (isSearch) return;
    const flush = () => {
      if (pendingSeen.current.size === 0) return;
      recordSeen(pendingSeen.current);
      pendingSeen.current.clear();
    };
    const id = setInterval(flush, SEEN_FLUSH_MS);
    window.addEventListener("pagehide", flush);
    return () => {
      clearInterval(id);
      window.removeEventListener("pagehide", flush);
      flush();
      cardObserver.current?.disconnect();
    };
  }, [isSearch]);

  const observeCard = useCallback(
    (el: HTMLElement | null) => {
      if (!el || isSearch) return;
      cardObserver.current ??= new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.id;
            if (e.isIntersecting && id) {
              pendingSeen.current.add(id);
              cardObserver.current?.unobserve(e.target);
            }
          }
        },
        { threshold: SEEN_VISIBLE_RATIO },
      );
      cardObserver.current.observe(el);
      return () => cardObserver.current?.unobserve(el);
    },
    [isSearch],
  );

  // Count the grid's columns as it resizes, so the shelf sits after the first row in reading order too.
  const gridRef = useCallback((el: HTMLDivElement | null) => {
    gridObserver.current?.disconnect();
    if (!el) return;
    gridObserver.current = new ResizeObserver(() => setCols(getComputedStyle(el).gridTemplateColumns.split(" ").length));
    gridObserver.current.observe(el);
  }, []);

  const shelfIds = useMemo(() => new Set(shelf.map((i) => i.id)), [shelf]);
  const shelfShown = shelf.filter(shown);
  const gridItems = items.filter((i) => !shelfIds.has(i.id) && shown(i));
  const shelfAfter = Math.min(cols, gridItems.length) - 1;

  const initialLoading = items.length === 0 && hasMore && !error;
  const caughtUp = !hasMore && !isSearch && hiddenCount > 0;
  const notSearched = searchErrors.length > 0 ? `Not searched: ${searchErrors.map((e) => PLATFORM_LABEL[e.platform]).join(", ")}` : "";

  return (
    <>
      {initialLoading && firstLoad && (
        <div aria-hidden="true" className="mb-10 flex animate-rise flex-col items-center gap-3 py-8 motion-reduce:animate-none">
          <LogoMark className="size-16 motion-safe:animate-pulse" />
          <p className="font-serif text-2xl font-bold tracking-tight text-white">Active News</p>
          <div className="h-1 w-40 overflow-hidden rounded-full bg-white/10">
            <div className="h-full w-1/3 rounded-full bg-live motion-safe:animate-sweep" />
          </div>
          <p className="text-sm text-zinc-400">Gathering stories</p>
        </div>
      )}
      {initialLoading && (
        <div className={GRID} aria-busy="true" aria-label="Loading stories">
          {/* few enough to stay within the load trigger's 1200px reach on a phone, where each is ~350px tall */}
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      )}

      {items.length > 0 && (
        <>
          <h2 className={isSearch ? "mb-4 text-xl font-semibold text-white" : "sr-only"}>{heading}</h2>
          {isSearch && notSearched && (
            <details className="-mt-2 mb-4 text-sm text-zinc-500">
              <summary className="cursor-pointer hover:text-zinc-300">{notSearched}</summary>
              <ul className="mt-1">
                {searchErrors.map((e) => (
                  <li key={e.platform}>
                    <strong>{PLATFORM_LABEL[e.platform]}:</strong> {fixHint(e.error) ?? e.error}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {savedAt !== null && error && <SavedNote at={savedAt} />}
          {liveNew.length > 0 && (
            <button type="button" onClick={showLiveNew} className={`mb-4 flex animate-rise items-center gap-1.5 motion-reduce:animate-none rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
              <ArrowUpIcon className="size-4" />
              {liveNew.length} new from {filter === "all" ? "" : PLATFORM_LABEL[filter]}
            </button>
          )}
          {pending.length > 0 && (
            <p className="-mt-2 mb-4 text-sm text-zinc-300" aria-live="polite">
              <span aria-hidden="true" className="mr-2 inline-block size-3 rounded-full border-2 border-zinc-500 border-t-transparent align-[-1px] motion-safe:animate-spin" />
              {pending.length} {pending.length === 1 ? "source" : "sources"} loading
            </p>
          )}
          <div ref={gridRef} className={`${GRID} [grid-auto-flow:dense] [html[data-own-view]_&]:invisible`}>
            {gridItems.map((item, i) => (
              <Fragment key={item.id}>
                <NewsCard item={item} ownTab={filter === item.platform} cardRef={observeCard} first={i === 0} />
                {i === shelfAfter && shelfShown.length > 0 && <RisingShelf items={shelfShown} />}
              </Fragment>
            ))}
          </div>
        </>
      )}

      <div ref={sentinel} className="py-12 text-center text-sm text-zinc-400" aria-live="polite">
        {error ? (
          <p>
            {error}{" "}
            {error.startsWith("Log in to ") && filter in LOGIN_URL && (
              <a href={LOGIN_URL[filter as LivePlatform]} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
                Log in
              </a>
            )}{" "}
            <button type="button" className={TEXT_LINK} onClick={tryAgain}>
              Try again
            </button>
          </p>
        ) : hasMore ? (
          items.length > 0 && (
            <>
              <div className={`${GRID} text-left`}>
                {Array.from({ length: 3 }, (_, i) => (
                  <SkeletonCard key={i} />
                ))}
              </div>
              <p className="sr-only">Loading more stories…</p>
            </>
          )
        ) : caughtUp ? (
          <p>
            You are all caught up. {hiddenCount} stories you already saw are hidden.{" "}
            <button type="button" className={TEXT_LINK} onClick={onShowSeen}>
              Show them
            </button>
          </p>
        ) : paused ? (
          <p>
            {kind ? `No ${shownCount > 0 ? "more " : ""}${kind}s on the last pages.` : "Nothing to show on the last pages."}{" "}
            <button type="button" className={TEXT_LINK} onClick={keepLooking}>
              Keep looking
            </button>
          </p>
        ) : (
          <p>{shownCount === 0 ? (kind ? `No ${kind}s here yet.` : isSearch ? `No stories match that search yet. ${notSearched}` : isExtensionOnly(filter) && hasExtension() ? `${PLATFORM_LABEL[filter]} sent no posts for your account.` : "No stories yet. The server checks again in a few minutes.") : isSearch ? "End of results." : "That is everything for now. New stories appear at the top as they arrive."}</p>
        )}
      </div>
    </>
  );
}

// memoised: typing in the search box, status events and the clock re-render the parent, not the list
export const FeedList = memo(FeedListImpl);
