"use client";

import dynamic from "next/dynamic";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { LIVE, readingOwn, useHasExtension, useSessions, withExtensionPlatforms } from "@/lib/extension";
import { hiddenKeys } from "@/lib/hidden";
import { dropViews, prefetchView, slowNet, type CachedView } from "@/lib/cache";
import { smoothScroll } from "@/lib/format";
import { useOpenProfile, useOpenStory } from "@/lib/story";
import { useViewHistory } from "@/lib/useViewHistory";
import { toast } from "@/lib/toast";
import { PLATFORM_LABEL, TOPICS, fixHint, sortsFor, type Filter, type Kind, type Platform, type Sort } from "@/lib/types";
import { useLiveStatus, type ConnectionStatus } from "@/lib/useLiveStatus";
import { useNow } from "@/lib/useNow";

import { BottomBar } from "@/components/layout/BottomBar";
import { ExtensionGate } from "@/components/layout/ExtensionGate";
import { SearchBox } from "@/components/layout/SearchBox";
import { FeedList } from "./FeedList";
import { FilterBar } from "@/components/filters/FilterBar";
import { ArrowUpIcon, MenuIcon } from "@/components/icons";
import { FOCUS, SLIDE_RIGHT } from "@/components/platformStyle";
import { SettingsMenu } from "@/components/layout/SettingsMenu";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopicsDialog } from "@/components/filters/TopicsDialog";
import { Toaster } from "@/components/Toaster";
import { Wordmark } from "@/components/Wordmark";

// its own bundle, fetched once the page is idle, so the first story opens without waiting for it
const loadStoryView = () => import("@/components/story/StoryView").then((m) => m.StoryView);
const StoryView = dynamic(loadStoryView);
const ProfileView = dynamic(() => import("@/components/story/ProfileView").then((m) => m.ProfileView));
const IDLE_PRELOAD_MS = 3000; // after the first pictures: they matter more

const WIDE_GUIDE ="(min-width: 64rem)"; // Tailwind `lg`: the guide is docked from here up, a drawer below

const CUSTOM_KEY = "active-news:custom-feed"; // picked topic labels, kept in this browser
const GUIDE_KEY = "active-news:guide-collapsed";
const ICON_BUTTON = `grid size-10 shrink-0 place-items-center rounded-full text-zinc-200 transition-[background-color,color,scale] hover:bg-white/10 motion-safe:active:scale-90 hover:text-white ${FOCUS}`;

const LIVE_DOT: Record<ConnectionStatus, string> = {
  connecting: "bg-amber-400",
  live: "bg-live motion-safe:animate-pulse",
  reconnecting: "bg-amber-400 motion-safe:animate-pulse",
};

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
};

const FEED_HEADING: Record<Sort, string> = { hot: "Being discussed", latest: "Newest first", rising: "Rising now", top: "Top today", discussed: "Most discussed" };
const SEARCH_HEADING: Record<Sort, string> = { hot: "Results", latest: "Newest results", rising: "Rising results", top: "Top results", discussed: "Most discussed results" };

/** `first`: the normal feed's opening stories, read by the server. */
export function Feed({ first }: { first: CachedView | null }) {
  const [filter] = useState<Filter>("all"); // Home only: no platform has a tab, so none is read harder than the rest
  const [pickedSort, setSort] = useState<Sort>("hot");
  const [kind, setKind] = useState<Kind>();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const sort = sortsFor(filter, query !== "").includes(pickedSort) ? pickedSort : "hot"; // a tab without this order shows Hot
  // the pill pressed lights up at once; the list, which takes a phone a while to draw, follows
  const listSort = useDeferredValue(sort);
  const listKind = useDeferredValue(kind);
  const [picked, setPicked] = useState<string[]>([]); // topics saved for the custom feed
  const [topics, setTopics] = useState<string[]>([]); // topics on screen: the saved feed, less any removed tags
  const listQuery = useDeferredValue(query);
  const listTopics = useDeferredValue(topics);
  const [restored, setRestored] = useState(false); // this history entry's view is in the state
  const [includeSeen, setIncludeSeen] = useState(false);
  const [version, setVersion] = useState(0);
  const listVersion = useDeferredValue(version); // with the query, or a refresh draws the old view anew first
  const [newCount, setNewCount] = useState(0);
  const [guideCollapsed, setGuideCollapsed] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const customDialog = useRef<HTMLDialogElement>(null);
  const story = useOpenStory();
  const profile = useOpenProfile();
  const searchBox = useRef<HTMLInputElement>(null);
  const now = useNow();
  const changeView = useViewHistory({ filter, sort: pickedSort, kind, query: topics.length > 0 ? "" : query, topics }, (v) => {
    setSort(v.sort);
    setKind(v.kind);
    setDraft(v.query);
    setTopics(v.topics);
    setQuery(v.topics.join(", ") || v.query);
  });

  // the saved picks, once, after mount (localStorage is not there during server render). They only fill the dialog: the
  // view on screen is the history entry's, so saved topics never take over Home
  useLayoutEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "[]");
      if (Array.isArray(saved)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage only exists after mount
        setPicked(TOPICS.map((t) => t.label).filter((l) => saved.includes(l)));
      }
    } catch {
      // unreadable or blocked: nothing saved
    }
    try {
      setGuideCollapsed(localStorage.getItem(GUIDE_KEY) === "1");
    } catch {
      // blocked: the guide starts open
    }
    setRestored(true);
  }, []);

  // the server-rendered Home stays hidden until the restored view is the one drawn
  const drawn = restored && listSort === sort && listKind === kind && listQuery === query && listTopics === topics;
  useLayoutEffect(() => {
    if (drawn) delete document.documentElement.dataset.ownView;
  }, [drawn]);

  useEffect(() => {
    document.title = topics.length > 0 ? "My topics · Active News" : query ? `${query} · Active News` : "Active News";
  }, [query, topics]);

  const reload = useCallback(() => {
    setNewCount(0);
    setVersion((v) => v + 1);
  }, []);

  const onNew = useCallback(
    // never refresh by itself: the header "N new" button does it on click
    (platform: Platform, added: number) => {
      if (platform === "youtube" && readingOwn(platform)) return; // the server's videos are not the reader's feed
      if (!hiddenKeys().includes(platform)) setNewCount((n) => n + added);
    },
    [],
  );
  const { statuses: serverStatuses, connection } = useLiveStatus(onNew);
  const extension = useHasExtension();
  const accounts = useSessions();
  const loginChanges = LIVE.map((p) => (p === filter ? (accounts.changes[p] ?? 0) : 0)).join(""); // another login on this tab: its posts are read anew
  const statuses = useMemo(() => (extension ? withExtensionPlatforms(serverStatuses) : serverStatuses), [extension, serverStatuses]);

  useEffect(() => {
    if (slowNet()) return;
    const timer = setTimeout(() => void loadStoryView(), IDLE_PRELOAD_MS);
    return () => clearTimeout(timer);
  }, []);

  const showSeen = useCallback(() => setIncludeSeen(true), []);

  const search = (next: string) => {
    changeView({ query: next, topics: [], sort: "hot" }); // searches open best match first, like YouTube; newest junk uploads otherwise lead
    window.scrollTo({ top: 0 });
  };

  const clearSearch = () => {
    setDraft(""); // typed but never searched: the view does not change
    search("");
  };

  /** Show these topics and nothing typed; none goes back to the normal feed. */
  const showTopics = (labels: string[]) => {
    setDraft("");
    changeView({ query: "", topics: labels, sort: "hot" });
    window.scrollTo({ top: 0 });
  };

  const saveTopics = (labels: string[]) => {
    setPicked(labels);
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(labels));
    } catch {
      // blocked storage: kept for this visit
    }
  };

  const openCustom = () => {
    closeDrawer();
    customDialog.current?.showModal();
  };

  const applyCustom = (labels: string[]) => {
    saveTopics(labels);
    showTopics(labels);
    reload();
    toast(labels.length > 0 ? "Your topics are saved" : "Back to the normal feed");
  };

  const closeDrawer = () => drawer.current?.close();
  const goHome = () => {
    setDraft("");
    changeView({ filter: "all", kind: undefined, sort: "hot", query: "", topics: [] });
    window.scrollTo({ top: 0 });
    closeDrawer();
  };
  const toggleGuide = () => {
    if (window.matchMedia(WIDE_GUIDE).matches) {
      setGuideCollapsed(!guideCollapsed);
      try {
        localStorage.setItem(GUIDE_KEY, guideCollapsed ? "0" : "1");
      } catch {
        // blocked storage: kept for this visit
      }
    } else drawer.current?.showModal();
  };

  const showNew = () => {
    window.scrollTo({ top: 0, behavior: smoothScroll() });
    dropViews(); // the new stories, not the ones held
    reload();
  };

  const selected = filter === "all" ? undefined : statuses[filter];
  const customActive = topics.length > 0;
  // memoised: a new array would hand FeedList a new loader on every render
  const customTopics = useMemo(() => (listTopics.length > 0 ? TOPICS.filter((t) => listTopics.includes(t.label)).map((t) => t.query) : undefined), [listTopics]);
  const heading = listTopics.length > 0
    ? `Your topics: ${listTopics.join(", ")}`
    : listQuery
      ? `${SEARCH_HEADING[listSort]} for “${listQuery}”`
      : FEED_HEADING[listSort];

  // the docked guide and the drawer share these handlers: closing a drawer that is not open does nothing
  const guide = (mini: boolean) => (
    <Sidebar
      mini={mini}
      isHome={filter === "all" && !query && !kind}
      customActive={customActive}
      statuses={statuses}
      sessions={accounts.sessions}
      now={now}
      onHome={goHome}
      onCustom={openCustom}
    />
  );

  const pickKind = (next: Kind | undefined) => {
    changeView({ kind: next });
    window.scrollTo({ top: 0 });
  };

  // removing a tag also forgets that topic, so it does not come back from the dialog
  const tags = topics.map((label) => ({
    label,
    remove: () => {
      saveTopics(picked.filter((t) => t !== label));
      showTopics(topics.filter((t) => t !== label));
    },
  }));

  return (
    <>
      <a href="#stories" className="sr-only rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">
        Skip to stories
      </a>

      {/* one black layer behind the header, solid like the sidebar, fading out just above the filter row */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[15] h-18 bg-ink backdrop-blur-xl mask-b-from-75%" />
      <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 px-2 sm:gap-4 sm:px-4">
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button type="button" className={ICON_BUTTON} aria-label="Menu" onClick={toggleGuide}>
            <MenuIcon className="size-6" />
          </button>
          <Wordmark onClick={goHome} />
        </div>

        <SearchBox inputRef={searchBox} draft={draft} query={customActive ? "" : query} filter={filter} onDraft={setDraft} onSearch={search} onClear={clearSearch} />

        {newCount > 0 && (
          <button
            type="button"
            onClick={showNew}
            className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 ${FOCUS}`}
          >
            <ArrowUpIcon className="size-3.5" />
            {newCount} new
          </button>
        )}
        <p className="flex shrink-0 items-center gap-2 pr-1 text-xs font-semibold tracking-wider text-zinc-300 uppercase" role="status">
          <span aria-hidden="true" className={`size-2 rounded-full ${LIVE_DOT[connection]}`} />
          <span className="sr-only sm:not-sr-only">{STATUS_TEXT[connection]}</span>
        </p>
        <ExtensionGate />
        <SettingsMenu accounts={extension ? accounts : null} />
      </header>

      <aside
        className={`fixed top-14 bottom-0 left-0 z-20 hidden overflow-y-auto overscroll-contain bg-ink [scrollbar-width:none] lg:block ${guideCollapsed ? "w-18" : "w-60"}`}
      >
        {guide(guideCollapsed)}
      </aside>

      <dialog
        ref={drawer}
        aria-label="Guide"
        onClick={(e) => e.target === e.currentTarget && closeDrawer()}
        className={`${SLIDE_RIGHT} fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-64 max-w-[85vw] overflow-y-auto [scrollbar-width:none] border-r border-white/10 bg-ink p-0 text-zinc-100 backdrop:bg-black/60`}
      >
        <div className="flex h-14 items-center gap-2 px-2">
          <button type="button" className={ICON_BUTTON} aria-label="Close menu" onClick={closeDrawer}>
            <MenuIcon className="size-6" />
          </button>
          <Wordmark onClick={goHome} />
        </div>
        {guide(false)}
      </dialog>

      <div className={`pt-14 ${guideCollapsed ? "lg:pl-18" : "lg:pl-60"}`}>
        <main id="stories" className="px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:pb-16">
          <FilterBar
            filter={filter}
            searching={query !== ""}
            kind={kind}
            sort={sort}
            tags={tags}
            onKind={pickKind}
            onSort={(next) => changeView({ sort: next })}
            onPrefetch={(next) => query === "" && prefetchView(filter, next.sort ?? sort, "kind" in next ? next.kind : kind)}
          />

          {selected?.error && !(filter !== "all" && readingOwn(filter)) && (
            <div role="alert" className="mb-6 rounded-xl border border-live/30 bg-live/10 px-5 py-4 text-sm text-zinc-200">
              <strong className="text-white">{PLATFORM_LABEL[selected.platform]} could not be reached.</strong> {fixHint(selected.error) ?? ""}
              <details className="mt-2">
                <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">Details</summary>
                <code className="mt-2 block font-mono text-xs break-all whitespace-pre-wrap text-zinc-400">{selected.error}</code>
              </details>
              {selected.count > 0 && <p className="mt-2 text-zinc-400">Showing the stories collected before it failed.</p>}
            </div>
          )}

          <FeedList
            key={`${filter}|${listKind}|${listSort}|${listQuery}|${listTopics.join()}|${includeSeen}|${listVersion}|${loginChanges}`}
            filter={filter}
            sort={listSort}
            kind={listKind}
            query={listQuery}
            topics={customTopics}
            heading={heading}
            includeSeen={includeSeen}
            initial={filter === "all" && listSort === "hot" && !listKind && !listQuery && !includeSeen && listVersion === 0 ? first : null}
            onShowSeen={showSeen}
          />
        </main>
      </div>

      <TopicsDialog ref={customDialog} saved={picked} onApply={applyCustom} />
      <BottomBar
        onHome={() => {
          goHome();
          window.scrollTo({ top: 0 });
        }}
        onTopics={openCustom}
        onSearch={() => searchBox.current?.focus()}
      />

      {story && <StoryView key={story.url} open={story} />}
      {profile && <ProfileView key={profile.url} who={profile} />}
      <Toaster />
    </>
  );
}
