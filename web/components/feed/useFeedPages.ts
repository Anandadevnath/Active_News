"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { UNREACHABLE, getFeed, newSeed, searchNews } from "@/lib/api";
import { LIVE, extensionExtras, extensionFeedPage, extensionNew, extensionOwnPage, hasExtension, hasOwnVideos, hasServerFeed, isExtensionOnly, prefetchLive, type LivePlatform } from "@/lib/extension";
import { inTab, prefetched, readView, saveView, viewKey, type CachedView } from "@/lib/cache";
import { pickShelf, smoothScroll } from "@/lib/format";
import { isShown, useHidden } from "@/lib/hidden";
import { loadSeen } from "@/lib/seen";
import { kindOf, placeInOrder, postOrder, searchFailure, type Filter, type Kind, type NewsItem, type Platform, type SearchPage, type Sort } from "@/lib/types";

const PAGE_SIZE = 30;
const MAX_EMPTY_PAGES = 5; // stop auto-skipping after this many pages of already-seen stories
// an empty screen keeps skipping seen stories much longer, so it never sits on loading cards; past this it says so
const MAX_FIRST_SCREEN_PAGES = 60;
// a kind filter on searches or the reader's own accounts reads only this many pages for one screen, never a burst
const MAX_KIND_PAGES = 3;

export interface FeedQuery {
  filter: Filter;
  sort: Sort;
  kind?: Kind;
  query: string; // empty = live feed, otherwise search
  topics?: string[]; // custom feed: search each of these and interleave, instead of `query`
  includeSeen: boolean;
  initial?: CachedView | null; // stories already in the server's HTML
}

/**
 * The pages of an endless list. Feed mode pages through /api/feed and in Hot hides stories this browser has already
 * seen (snapshot taken on mount, so a reload starts with fresh stories). Search mode pages /api/search.
 * Remount (change `key`) to start over.
 */
export function useFeedPages({ filter, sort, kind, query, topics, includeSeen, initial }: FeedQuery) {
  const [items, setItems] = useState<NewsItem[]>(() => initial?.items ?? []);
  const [hasMore, setHasMore] = useState(true);
  const [paused, setPaused] = useState(false); // stopped with more to read: only the reader's click goes on
  const [error, setError] = useState<string | null>(null);
  const [liveNew, setLiveNew] = useState<NewsItem[]>([]); // the account's posts that arrived while the page was open
  const [hiddenCount, setHiddenCount] = useState(0);
  const [searchErrors, setSearchErrors] = useState<SearchPage["errors"]>([]);
  const [pending, setPending] = useState<Platform[]>([]); // platforms still searching while a quick first page shows
  const [shelf, setShelf] = useState<NewsItem[]>(() => initial?.shelf ?? []); // rising stories picked once from the first page
  const [loads, setLoads] = useState(0); // pages with something to show: after each one, the list looks again whether its end is in reach
  const [savedAt, setSavedAt] = useState<number | null>(null); // when the stories on screen were read, while they are the cached ones
  const stale = useRef<NewsItem[] | null>(null); // the cached stories on screen, until the server's replace them
  const cached = useRef<CachedView | null>(null); // the same, seen ones included: what a failed read falls back to
  const [abort] = useState(() => new AbortController()); // a list that is gone asks for nothing more
  const key = viewKey(filter, sort, kind, query);

  const cursor = useRef(0); // feed: server offset; search: page index
  const seed = useRef<number | null>(null); // one order per visit; set on first load
  const busy = useRef(false);
  const ended = useRef(false); // set at once, unlike hasMore: a call made before the re-render must not start over
  const ids = useRef(new Set<string>());
  const hidden = useRef<Set<string> | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const shelfDecided = useRef(false);
  const shownAny = useRef(false); // a story is on screen: later loads give up on seen pages sooner
  const gone = useRef(false); // another list took this one's place: what it still loads nobody sees
  const isSearch = query.length > 0;
  const hiddenKeys = useHidden();
  const shown = useCallback((i: NewsItem) => isShown(i, hiddenKeys, filter), [hiddenKeys, filter]);
  const ofKind = useCallback((list: NewsItem[]) => (kind ? list.filter((i) => kindOf(i) === kind) : list), [kind]);

  // a view read before is on screen at once; the server's answer then takes its place
  useLayoutEffect(() => {
    let held = readView(key);
    if (initial && (!held?.items.length || initial.at >= held.at)) held = initial; // the newer of the two
    // a platform, Videos or Posts not opened yet starts with its stories from the normal feed
    if (!held?.items.length && (filter !== "all" || kind) && sort === "hot" && !query) {
      const all = readView(viewKey("all", "hot"));
      if (all) held = { ...all, shelf: undefined, items: all.items.filter((i) => (filter === "all" || i.platform === filter) && (!kind || kindOf(i) === kind)) };
    }
    if (!held?.items.length) return;
    const kept = readView(key);
    cached.current = kept && kept.items.length > held.items.length ? kept : held; // the server's copy is newer but shorter
    // from an earlier visit or the server: "Hot" leaves out what was seen, here as in the pages that follow
    if (sort === "hot" && !includeSeen && !query && !inTab(key)) {
      const seen = loadSeen();
      const unseen = (list: NewsItem[]) => list.filter((i) => !seen.has(i.id));
      held = { ...held, items: unseen(held.items), shelf: held.shelf && unseen(held.shelf) };
    }
    stale.current = held.items.length > 0 ? held.items : null;
    if (!hasExtension()) seed.current = held.seed; // same order again; with the extension a seed also says which of its posts were given
    /* eslint-disable react-hooks/set-state-in-effect -- storage only exists after mount */
    setItems(held.items);
    setShelf(topics ? [] : (held.shelf ?? pickShelf(held.items))); // with the cards, or it would push them down later
    setSavedAt(stale.current ? held.at : null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key, initial, filter, sort, kind, query, topics, includeSeen]);

  /** First search page: show what the quick platforms found right away, then swap in the full page. */
  const firstSearchPage = useCallback(async () => {
    let full = await searchNews(query, filter, 0, sort, !stale.current, abort.signal); // no quick look over cached results
    if (full.partial) {
      setItems(ofKind(full.items));
      setPending(full.pending ?? []);
      full = await searchNews(query, filter, 0, sort, false, abort.signal);
    }
    // a slow platform keeps searching on the server past its 25 s limit: ask again
    for (let n = 0; n < 2 && full.errors.some((e) => e.error.startsWith("timed out")); n += 1) full = await searchNews(query, filter, 0, sort, false, abort.signal);
    setPending([]);
    setItems([]); // batched with the full page's items below, so the quick ones never blink out
    return full;
  }, [query, filter, sort, ofKind, abort]);

  /** Custom feed page: one search per picked topic, results interleaved so no topic floods the rest. */
  const searchTopics = useCallback(
    async (page: number): Promise<SearchPage> => {
      const merge = async (fast: boolean) => {
        const results = await Promise.allSettled((topics ?? []).map((t) => searchNews(t, filter, page, sort, fast, abort.signal)));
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
      let m = await merge(page === 0 && !stale.current);
      if (page === 0 && m.partial) {
        setItems(ofKind(m.items));
        setPending(m.pending);
        m = await merge(false);
        setPending([]);
        setItems([]); // batched with the full page's items below
      }
      return { items: m.items, hasMore: m.ok.some((r) => r.hasMore), errors: [...new Map(m.ok.flatMap((r) => r.errors).map((e) => [e.platform, e])).values()] };
    },
    [topics, filter, sort, ofKind, abort],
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
        // posts that arrive late join below the screen only: nothing the reader is looking at moves
        const onScreen = new Set([...document.querySelectorAll<HTMLElement>("article[data-id]")].filter((el) => el.getBoundingClientRect().top < innerHeight).map((el) => el.dataset.id));
        const floor = prev.findLastIndex((i) => onScreen.has(i.id)) + 1;
        const free = anchors.filter((a) => !onScreen.has(a.id));
        const spots = free.length > 0 ? free : anchors;
        if (sort !== "hot") return [...prev.slice(0, floor), ...placeInOrder(prev.slice(floor), spots, extras, postOrder(sort, Date.now()))];
        const out = [...prev];
        extras.forEach((item, j) => {
          const anchor = spots[Math.floor(((j + offset) * spots.length) / extras.length)];
          const at = out.findIndex((i) => i.id === anchor?.id);
          out.splice(at < 0 ? out.length : Math.max(at + 1, floor), 0, item);
        });
        return out.filter((i) => onScreen.has(i.id) || !replaced.has(i.id));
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
    // a prefetch of this view still on its way is this list's first page, in its order
    // back on a view this tab has shown: what was on it stays, seen or not, or the fresh page would pull it from under the reader
    const onScreen = new Set(cursor.current === 0 && inTab(key) ? stale.current?.map((i) => i.id) : []);
    let ahead = !isSearch && cursor.current === 0 && !hasExtension() ? prefetched(key) : undefined;
    if (ahead) seed.current = ahead.seed;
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
        // some platforms have both: the reader's own feed when the extension can read it, else the server's
        const own = !isSearch && filter !== "all" && hasServerFeed(filter) ? await extensionOwnPage(filter, seed.current, sort, PAGE_SIZE) : null;
        const page = own
          ? own
          : viaExtension
          ? await extensionFeedPage(filter, seed.current, sort, PAGE_SIZE, kind)
          : !isSearch
          ? await ((cursor.current === 0 && ahead?.page) || getFeed(filter, cursor.current, PAGE_SIZE, seed.current, sort, abort.signal, kind))
          : topics
            ? await searchTopics(cursor.current)
            : cursor.current === 0
            ? await firstSearchPage()
            : await searchNews(query, filter, cursor.current, sort, false, abort.signal);
        ahead = undefined; // used once
        const failure = "errors" in page ? searchFailure(page, filter, cursor.current) : null;
        if (failure) throw new Error(failure); // "Try again" asks for this page again
        const mine = own !== null || viaExtension || (isSearch && hasExtension()); // may hold the reader's own posts
        if (!mine && cursor.current === 0 && page.items.length > 0) saveView(key, { at: Date.now(), seed: seed.current, items: page.items }, !isSearch);
        // the server's pages of Threads start at their own first one, after the reader's posts
        cursor.current += own && filter !== "youtube" ? 0 : isSearch ? 1 : page.items.length + ((page as { dropped?: number }).dropped ?? 0);
        if ("errors" in page && attempt === 0 && cursor.current === 1) setSearchErrors(page.errors);
        // check and record in one step, so a repeat inside a page or from an overlapping load is dropped too
        const unique = ofKind(page.items).filter((i) => !ids.current.has(i.id) && Boolean(ids.current.add(i.id)));
        const visible = own ? unique : unique.filter((i) => onScreen.has(i.id) || !hidden.current!.has(i.id)); // seen ones too: no burst on the account
        setHiddenCount((n) => n + unique.length - visible.length);
        const held = stale.current;
        if (held && visible.length > 0) {
          stale.current = null;
          setSavedAt(null);
          if (isSearch || window.scrollY < 200) setItems(visible);
          else {
            // the reader is down the cached list: nothing above them moves, the new ones join below
            const on = new Set(held.map((i) => i.id));
            on.forEach((id) => ids.current.add(id));
            shelfDecided.current = true;
            setItems((prev) => [...prev, ...visible.filter((i) => !on.has(i.id))]);
          }
        } else setItems((prev) => [...prev, ...visible]);
        if (!isSearch && filter === "all") for (const p of LIVE) void mixInExtras(visible, p); // each on its own: no waiting on a slower platform
        if (visible.length > 0) shownAny.current = true;
        if (!shelfDecided.current && visible.length > 0 && !topics) { // not for the custom feed: its stories are already picked by topic
          shelfDecided.current = true; // decided once, so the shelf never pops in above where the reader is
          setShelf(pickShelf(visible.filter(shown)));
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
      // no live stories: the saved ones, read or not, rather than an empty page
      const saved = cached.current;
      if (saved && !shownAny.current) {
        stale.current = saved.items;
        setItems(saved.items);
        setShelf(topics ? [] : (saved.shelf ?? pickShelf(saved.items)));
        setSavedAt(saved.at);
      }
      setError(err instanceof Error ? err.message : "Could not load stories.");
      return true;
    } finally {
      busy.current = false;
    }
  }, [filter, sort, kind, ofKind, shown, hiddenKeys, query, topics, includeSeen, isSearch, firstSearchPage, searchTopics, mixInExtras, abort, key]);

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
    window.scrollTo({ top: 0, behavior: smoothScroll() });
  };

  // A list that failed tries again when the reader comes back, say from logging in. While a platform rests it also tries every
  // minute: the extension answers that itself, so it costs no request.
  useEffect(() => {
    if (!error) return;
    const retry = () => document.visibilityState === "visible" && void loadMore();
    const timer = /paused for|limit is reached|refused this browser|security check/.test(error) ? setInterval(() => void retry(), 60_000) : undefined;
    // an unreachable server is asked again after 2, 4, 8 … 60 s
    let backoff: ReturnType<typeof setTimeout> | undefined;
    const later = (ms: number) => (backoff = setTimeout(() => (retry(), later(Math.min(ms * 2, 60_000))), ms));
    if (error === UNREACHABLE) later(2000);
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("focus", retry);
    return () => (clearInterval(timer), clearTimeout(backoff), document.removeEventListener("visibilitychange", retry), window.removeEventListener("focus", retry));
  }, [error, loadMore]);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      setTimeout(() => gone.current && abort.abort()); // not at once: React's dev double mount comes straight back
    };
  }, [abort]);

  // cached stories fill the screen, so the end-of-list trigger is out of reach: ask for the fresh ones here
  useEffect(() => {
    if (stale.current) void loadMore();
  }, [loadMore]);

  // without the extension every story here is public: keep the whole list, so coming back finds it as it was
  useEffect(() => {
    if (!stale.current && items.length > 0 && seed.current !== null && !hasExtension()) saveView(key, { at: Date.now(), seed: seed.current, items });
  }, [key, items]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        // a page with something to show makes this observer anew once it is drawn; one without asks once more
        if (entries.some((e) => e.isIntersecting)) void loadMore().then((done) => !done && !gone.current && loadMore());
      },
      // some screens early: the next page is there before the reader is
      { rootMargin: "4000px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, hasMore, error, loads]); // not items.length: a page of hidden posts must not ask for another by itself

  const tryAgain = () => {
    setError(null);
    void loadMore();
  };

  return { savedAt, items, shown, shelf, hasMore, paused, error, liveNew, hiddenCount, searchErrors, pending, sentinel, tryAgain, keepLooking, showLiveNew };
}
