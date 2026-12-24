"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getFeed, newSeed, searchNews } from "@/lib/api";
import { LIVE, LOGIN_URL, extensionExtras, extensionFeedPage, extensionNew, extensionYoutubePage, hasExtension, hasOwnVideos, isExtensionOnly, prefetchLive, type LivePlatform } from "@/lib/extension";
import { safeUrl } from "@/lib/format";
import { isShown, useHidden } from "@/lib/hidden";
import { loadSeen, recordSeen } from "@/lib/seen";
import { PLATFORM_LABEL, fixHint, kindOf, placeInOrder, postOrder, searchFailure, type Filter, type Kind, type NewsItem, type Platform, type SearchPage, type Sort } from "@/lib/types";

import { NewsCard } from "./NewsCard";
import { RisingShelf } from "./RisingShelf";
import { FOCUS } from "@/components/platformStyle";

const PAGE_SIZE = 30;
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] items-stretch gap-x-4 gap-y-10";
const BAR = "rounded-full bg-white/[0.07]";
const SHELF_MIN = 4; // fewer rising stories with pictures than this: no shelf
const SHELF_MAX = 12;

/** Placeholder with the same slots and sizes as NewsCard, so nothing jumps when stories arrive. */
function SkeletonCard() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 motion-safe:animate-pulse">
      <div className="aspect-video w-full rounded-xl bg-white/[0.05] ring-1 ring-white/10" />
      <div className="flex gap-3">
        <div className="flex min-h-22 flex-1 flex-col gap-2.5 pt-1">
          <div className={`h-4 w-full ${BAR}`} />
          <div className={`h-4 w-3/4 ${BAR}`} />
          <div className={`mt-1 h-3 w-1/2 ${BAR}`} />
          <div className={`h-3 w-2/3 ${BAR}`} />
        </div>
      </div>
    </div>
  );
}
const MAX_EMPTY_PAGES = 5; // stop auto-skipping after this many pages of already-seen stories
// an empty screen keeps skipping seen stories much longer, so it never sits on loading cards; past this it says so
const MAX_FIRST_SCREEN_PAGES = 60;
// a kind filter on searches or the reader's own accounts reads only this many pages for one screen, never a burst
const MAX_KIND_PAGES = 3;
const SEEN_FLUSH_MS = 3000;
const SEEN_VISIBLE_RATIO = 0.6;

interface FeedListProps {
  filter: Filter;
  sort: Sort;
  kind?: Kind;
  query: string; // empty = live feed, otherwise search
  topics?: string[]; // custom feed: search each of these and interleave, instead of `query`
  heading: string;
  includeSeen: boolean;
  now: number | null;
  onShowSeen: () => void;
}

/**
 * Endless list. Feed mode pages through /api/feed and in Hot hides stories this browser has already
 * seen (snapshot taken on mount, so a reload starts with fresh stories). Search mode pages /api/search.
 * Remount (change `key`) to start over.
 */
function FeedListImpl({ filter, sort, kind, query, topics, heading, includeSeen, now, onShowSeen }: FeedListProps) {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [paused, setPaused] = useState(false); // stopped with more to read: only the reader's click goes on
  const [error, setError] = useState<string | null>(null);
  const [liveNew, setLiveNew] = useState<NewsItem[]>([]); // the account's posts that arrived while the page was open
  const [hiddenCount, setHiddenCount] = useState(0);
  const [searchErrors, setSearchErrors] = useState<SearchPage["errors"]>([]);
  const [pending, setPending] = useState<Platform[]>([]); // platforms still searching while a quick first page shows
  const [shelf, setShelf] = useState<NewsItem[]>([]); // rising stories picked once from the first page
  const [loads, setLoads] = useState(0); // pages with something to show: after each one, the list looks again whether its end is in reach
  const [cols, setCols] = useState(1); // grid columns right now: the shelf goes after the first row

  const cursor = useRef(0); // feed: server offset; search: page index
  const seed = useRef<number | null>(null); // one order per visit; set on first load
  const busy = useRef(false);
  const ended = useRef(false); // set at once, unlike hasMore: a call made before the re-render must not start over
  const ids = useRef(new Set<string>());
  const hidden = useRef<Set<string> | null>(null);
  const pendingSeen = useRef(new Set<string>());
  const sentinel = useRef<HTMLDivElement | null>(null);
  const cardObserver = useRef<IntersectionObserver | null>(null);
  const gridObserver = useRef<ResizeObserver | null>(null);
  const shelfDecided = useRef(false);
  const shownAny = useRef(false); // a story is on screen: later loads give up on seen pages sooner
  const gone = useRef(false); // another list took this one's place: what it still loads nobody sees
  const isSearch = query.length > 0;
  const hiddenKeys = useHidden();
  const shown = useCallback((i: NewsItem) => isShown(i, hiddenKeys, filter), [hiddenKeys, filter]);
  const ofKind = useCallback((list: NewsItem[]) => (kind ? list.filter((i) => kindOf(i) === kind) : list), [kind]);

  /** First search page: show what the quick platforms found right away, then swap in the full page. */
  const firstSearchPage = useCallback(async () => {
    let full = await searchNews(query, filter, 0, sort, true);
    if (full.partial) {
      setItems(ofKind(full.items));
      setPending(full.pending ?? []);
      full = await searchNews(query, filter, 0, sort);
    }
    // a slow platform keeps searching on the server past its 25 s limit: ask again
    for (let n = 0; n < 2 && full.errors.some((e) => e.error.startsWith("timed out")); n += 1) full = await searchNews(query, filter, 0, sort);
    setPending([]);
    setItems([]); // batched with the full page's items below, so the quick ones never blink out
    return full;
  }, [query, filter, sort, ofKind]);

  /** Custom feed page: one search per picked topic, results interleaved so no topic floods the rest. */
  const searchTopics = useCallback(
    async (page: number): Promise<SearchPage> => {
      const merge = async (fast: boolean) => {
        const results = await Promise.allSettled((topics ?? []).map((t) => searchNews(t, filter, page, sort, fast)));
        const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        if (ok.length === 0) throw new Error("Could not load your custom feed.");
        const items: NewsItem[] = [];
        const seen = new Set<string>(); // two topics can match the same story: it must appear (and be keyed) once
        for (let i = 0; ok.some((r) => i < r.items.length); i += 1) {
          for (const r of ok) {
            const item = r.items[i];
            if (item && !seen.has(item.id)) {
              seen.add(item.id);
              items.push(item);
            }
          }
        }
        if (sort !== "hot") items.sort(postOrder(sort, Date.now()));
        const pending = [...new Set(ok.flatMap((r) => r.pending ?? []))];
        return { items, ok, pending, partial: ok.some((r) => r.partial) };
      };
      // first page: show what the quick platforms found within ~1.5s, then swap in the full page
      let m = await merge(page === 0);
      if (page === 0 && m.partial) {
        setItems(ofKind(m.items));
        setPending(m.pending);
        m = await merge(false);
        setPending([]);
        setItems([]); // batched with the full page's items below
      }
      return { items: m.items, hasMore: m.ok.some((r) => r.hasMore), errors: [...new Map(m.ok.flatMap((r) => r.errors).map((e) => [e.platform, e])).values()] };
    },
    [topics, filter, sort, ofKind],
  );

  /** With the extension: a few of the reader's own posts from one platform join the page just shown, as they arrive: spread out for Hot, else in the pill's order. */
  const mixInExtras = useCallback(
    async (shown: NewsItem[], platform: LivePlatform) => {
      if (hiddenKeys.includes(platform)) return;
      const found = ofKind(await extensionExtras(platform, seed.current!, sort));
      const extras = found.filter(
        (i) => !ids.current.has(i.id) && !hidden.current?.has(i.id) && Boolean(ids.current.add(i.id)),
      );
      const anchors = shown.filter((i) => i.platform !== "youtube");
      if (extras.length === 0 || anchors.length === 0) return;
      // the reader's own YouTube videos take the place of the server's on this page
      const replaced = new Set(platform === "youtube" ? shown.filter((i) => i.platform === "youtube" && !found.some((e) => e.id === i.id)).map((i) => i.id) : []);
      const offset = (LIVE.indexOf(platform) + 1) / (LIVE.length + 1); // each platform has its own places on the page
      setItems((prev) => {
        if (sort !== "hot") return placeInOrder(prev, anchors, extras, postOrder(sort, Date.now()));
        const out = [...prev];
        extras.forEach((item, j) => {
          const anchor = anchors[Math.floor(((j + offset) * anchors.length) / extras.length)];
          const at = out.findIndex((i) => i.id === anchor?.id);
          out.splice(at < 0 ? out.length : at + 1, 0, item);
        });
        return out.filter((i) => !replaced.has(i.id));
      });
    },
    [sort, ofKind, hiddenKeys],
  );

  /** Loads the next page; false when it brought nothing to show and there may be more. */
  const loadMore = useCallback(async (): Promise<boolean> => {
    if (busy.current || ended.current) return true;
    busy.current = true;
    // X and Instagram are read only through the extension, with the reader's own logins: seen posts are not skipped
    // there, since skipping would read page after page of the reader's account in one burst
    const viaExtension = !isSearch && isExtensionOnly(filter) && hasExtension();
    // only Hot leaves out what was seen: "Latest" without the newest stories, or "Most discussed" without the first, is neither
    hidden.current ??= includeSeen || isSearch || viaExtension || sort !== "hot" ? new Set() : new Set(loadSeen().keys());
    seed.current ??= newSeed();
    if (!isSearch) prefetchLive(filter, seed.current, sort, hiddenKeys, hidden.current, kind); // live posts load while the server page does
    try {
      const capped = (kind || hiddenKeys.length > 0) && (isSearch || viaExtension);
      const limit = capped ? MAX_KIND_PAGES : shownAny.current ? MAX_EMPTY_PAGES : MAX_FIRST_SCREEN_PAGES;
      for (let attempt = 0; ; attempt += 1) {
        if (attempt === limit) {
          if (!shownAny.current || capped) {
            ended.current = true;
            setHasMore(false);
            setPaused(capped);
          } // all seen: show "caught up" with its "Show them" button
          break;
        }
        // YouTube has both: the reader's own feed when the extension can read it, else the server's
        const own = !isSearch && filter === "youtube" ? await extensionYoutubePage(seed.current, sort, PAGE_SIZE) : null;
        const page = own
          ? own
          : viaExtension
          ? await extensionFeedPage(filter, seed.current, sort, PAGE_SIZE, kind)
          : !isSearch
          ? await getFeed(filter, cursor.current, PAGE_SIZE, seed.current, sort, undefined, kind)
          : topics
            ? await searchTopics(cursor.current)
            : cursor.current === 0
            ? await firstSearchPage()
            : await searchNews(query, filter, cursor.current, sort);
        const failure = "errors" in page ? searchFailure(page, filter, cursor.current) : null;
        if (failure) throw new Error(failure); // "Try again" asks for this page again
        cursor.current += isSearch ? 1 : page.items.length;
        if ("errors" in page && attempt === 0 && cursor.current === 1) setSearchErrors(page.errors);
        // check and record in one step, so a repeat inside a page or from an overlapping load is dropped too
        const unique = ofKind(page.items).filter((i) => !ids.current.has(i.id) && Boolean(ids.current.add(i.id)));
        const visible = own ? unique : unique.filter((i) => !hidden.current!.has(i.id)); // seen ones too: no burst on the account
        setHiddenCount((n) => n + unique.length - visible.length);
        setItems((prev) => [...prev, ...visible]);
        if (!isSearch && filter === "all") for (const p of LIVE) void mixInExtras(visible, p); // each on its own: no waiting on a slower platform
        if (visible.length > 0) shownAny.current = true;
        if (!shelfDecided.current && visible.length > 0 && !topics) { // not for the custom feed: its stories are already picked by topic
          shelfDecided.current = true; // decided once, so the shelf never pops in above where the reader is
          const rising = visible.filter((i) => i.rising && safeUrl(i.thumbnail) && shown(i));
          if (rising.length >= SHELF_MIN) setShelf(rising.slice(0, SHELF_MAX));
        }
        // a kind filter reads only a few pages of the account for one screen
        ended.current = !page.hasMore || page.items.length === 0 || Boolean(own && kind && attempt + 1 >= MAX_KIND_PAGES);
        setHasMore(!ended.current);
        setPaused(ended.current && page.hasMore && (viaExtension || own !== null)); // the server's pages end when they are empty
        setError(null);
        if (visible.some(shown)) setLoads((n) => n + 1);
        if (visible.some(shown) || ended.current || gone.current) return true;
      }
      return ended.current;
    } catch (err) {
      setPending([]);
      setError(err instanceof Error ? err.message : "Could not load stories.");
      return true;
    } finally {
      busy.current = false;
    }
  }, [filter, sort, kind, ofKind, shown, hiddenKeys, query, topics, includeSeen, isSearch, firstSearchPage, searchTopics, mixInExtras]);

  // A platform's own tab checks the reader's feed every 3 minutes and offers what is new, like the sites' "N new" button.
  // Not in the orders by likes or comments: what has just arrived has none. Nor in a list of videos: every read of it brings others.
  useEffect(() => {
    if (isSearch || !isExtensionOnly(filter) || hasOwnVideos(filter, kind) || (sort !== "hot" && sort !== "latest") || !hasExtension()) return;
    let lastUse = Date.now(); // no use for 15 minutes: stop checking until the reader comes back
    const touch = () => (lastUse = Date.now());
    const events = ["pointerdown", "keydown", "scroll", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible" || Date.now() - lastUse > 15 * 60_000) return;
      extensionNew(filter, sort)
        .then((latest) => {
          const fresh = ofKind(latest).filter((i) => !ids.current.has(i.id));
          setLiveNew((prev) => [...fresh, ...prev.filter((p) => !fresh.some((i) => i.id === p.id))]);
        })
        .catch(() => {}); // a failed check is tried again at the next one; the visible feed is untouched
    }, 3 * 60_000);
    return () => (clearInterval(timer), events.forEach((e) => window.removeEventListener(e, touch)));
  }, [isSearch, filter, sort, kind, ofKind]);

  const keepLooking = () => {
    ended.current = false;
    setPaused(false);
    setHasMore(true);
  };

  const showLiveNew = () => {
    const fresh = liveNew.filter((i) => !ids.current.has(i.id) && Boolean(ids.current.add(i.id))); // a page loaded since may have brought some
    setItems((prev) => (sort === "hot" ? [...fresh, ...prev] : [...fresh, ...prev].sort(postOrder(sort, Date.now()))));
    setLiveNew([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // A list that failed tries again when the reader comes back, say from logging in. While a platform rests it also tries every
  // minute: the extension answers that itself, so it costs no request.
  useEffect(() => {
    if (!error) return;
    const retry = () => document.visibilityState === "visible" && void loadMore();
    const timer = /paused for|limit is reached|refused this browser|security check/.test(error) ? setInterval(retry, 60_000) : undefined;
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("focus", retry);
    return () => (clearInterval(timer), document.removeEventListener("visibilitychange", retry), window.removeEventListener("focus", retry));
  }, [error, loadMore]);

  const shownCount = useMemo(() => items.filter(shown).length, [items, shown]);

  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        // a page with something to show makes this observer anew once it is drawn; one without asks once more
        if (entries.some((e) => e.isIntersecting)) void loadMore().then((done) => !done && !gone.current && loadMore());
      },
      { rootMargin: "1200px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, hasMore, error, loads]); // not items.length: a page of hidden posts must not ask for another by itself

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
          {liveNew.length > 0 && (
            <button type="button" onClick={showLiveNew} className={`mb-4 rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
              ↑ {liveNew.length} new from {filter === "all" ? "" : PLATFORM_LABEL[filter]}
            </button>
          )}
          {pending.length > 0 && (
            <p className="-mt-2 mb-4 text-sm text-zinc-300" aria-live="polite">
              <span aria-hidden="true" className="mr-2 inline-block size-3 rounded-full border-2 border-zinc-500 border-t-transparent align-[-1px] motion-safe:animate-spin" />
              {pending.length} {pending.length === 1 ? "source" : "sources"} loading
            </p>
          )}
          <div ref={gridRef} className={GRID}>
            {gridItems.map((item, i) => (
              <Fragment key={item.id}>
                <NewsCard item={item} now={now} ownTab={filter === item.platform} cardRef={observeCard} />
                {i === shelfAfter && shelfShown.length > 0 && <RisingShelf items={shelfShown} now={now} />}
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
              <a href={LOGIN_URL[filter as LivePlatform]} target="_blank" rel="noopener noreferrer" className="font-semibold text-zinc-100 underline underline-offset-4 hover:text-white">
                Log in
              </a>
            )}{" "}
            <button type="button" className="font-semibold text-zinc-100 underline underline-offset-4 hover:text-white" onClick={() => { setError(null); void loadMore(); }}>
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
            <button type="button" className="font-semibold text-zinc-100 underline underline-offset-4 hover:text-white" onClick={onShowSeen}>
              Show them
            </button>
          </p>
        ) : paused ? (
          <p>
            {kind ? `No ${shownCount > 0 ? "more " : ""}${kind}s on the last pages.` : "Nothing to show on the last pages."}{" "}
            <button type="button" className="font-semibold text-zinc-100 underline underline-offset-4 hover:text-white" onClick={keepLooking}>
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

// memoised: typing in the search box and status events re-render the parent, not the list
export const FeedList = memo(FeedListImpl);
