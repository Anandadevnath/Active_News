"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { suggestNews } from "@/lib/api";
import { EXTENSION_ONLY, useHasExtension, withExtensionPlatforms } from "@/lib/extension";
import { timeAgo } from "@/lib/format";
import { useOpenStory } from "@/lib/story";
import { PLATFORM_LABEL, TOPICS, fixHint, type Filter, type Kind, type Platform, type Sort, type Suggestion } from "@/lib/types";
import { useLiveStatus, type ConnectionStatus } from "@/lib/useLiveStatus";
import { useNow } from "@/lib/useNow";

import { ExtensionGate } from "./ExtensionGate";
import { FeedList } from "./FeedList";
import { ArrowUpIcon, CloseIcon, LogoMark, MenuIcon, SearchIcon } from "./icons";
import { KindTabs } from "./KindTabs";
import { FOCUS } from "./platformStyle";
import { SafeguardToggle } from "./SafeguardToggle";
import { Sidebar } from "./Sidebar";
import { StoryView } from "./StoryView";

const WIDE_GUIDE = "(min-width: 64rem)"; // Tailwind `lg`: the guide is docked from here up, a drawer below
const SUGGEST_DEBOUNCE_MS = 150; // one pool scan per typing pause, not per keystroke
const SUGGEST_MIN_CHARS = 2;

const CUSTOM_KEY = "active-news:custom-feed"; // picked topic labels, kept in this browser
const ICON_BUTTON = `grid size-10 shrink-0 place-items-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 hover:text-white ${FOCUS}`;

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

function Wordmark({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Active News home" className={`flex items-center gap-2 rounded-md px-1 py-1 ${FOCUS}`}>
      <LogoMark className="size-7" />
      <span className="hidden font-serif text-xl font-bold tracking-tight text-white sm:inline">Active News</span>
    </button>
  );
}

const FEED_HEADING: Record<Sort, string> = { hot: "Being discussed", latest: "Newest first", rising: "Rising now", top: "Top today", discussed: "Most discussed" };
const SEARCH_HEADING: Record<Sort, string> = { hot: "Results", latest: "Newest results", rising: "Rising results", top: "Top results", discussed: "Most discussed results" };

export function Feed() {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("hot");
  const [kind, setKind] = useState<Kind>();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]); // topics saved for the custom feed
  const [draftPicks, setDraftPicks] = useState<string[]>([]); // checkboxes in the open dialog
  const [customActive, setCustomActive] = useState(false);
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1); // highlighted suggestion while the list is open
  const [includeSeen, setIncludeSeen] = useState(false);
  const [version, setVersion] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const [guideCollapsed, setGuideCollapsed] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const customDialog = useRef<HTMLDialogElement>(null);
  const story = useOpenStory();
  const playingIds = useRef(new Set<string>());
  const sugTimer = useRef<number | null>(null);
  const sugAbort = useRef<AbortController | null>(null);
  const now = useNow();

  // no suggestion fetch may outlive this component
  useEffect(
    () => () => {
      if (sugTimer.current !== null) clearTimeout(sugTimer.current);
      sugAbort.current?.abort();
    },
    [],
  );

  // restore the saved custom feed once, after mount (localStorage is not there during server render)
  useEffect(() => {
    const shared = new URLSearchParams(location.search).get("q")?.trim().slice(0, 120); // a shared search link beats the saved custom feed
    if (shared) {
      /* eslint-disable react-hooks/set-state-in-effect -- the address bar only exists after mount */
      setDraft(shared);
      setQuery(shared);
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "[]");
      const labels = Array.isArray(saved) ? TOPICS.map((t) => t.label).filter((l) => saved.includes(l)) : [];
      if (labels.length > 0) {
        setPicked(labels);
        setCustomActive(true);
        setQuery(labels.join(", "));
      }
    } catch {
      // unreadable saved value: start with the normal feed
    }
  }, []);

  const reload = useCallback(() => {
    setNewCount(0);
    setVersion((v) => v + 1);
  }, []);

  const onNew = useCallback(
    // never refresh by itself: the header "N new" button does it on click
    (_platform: Platform, added: number) => setNewCount((n) => n + added),
    [],
  );
  const { statuses: serverStatuses, connection } = useLiveStatus(onNew);
  const extension = useHasExtension();
  // Instagram and X always come from the reader's own login (their feed and searches) when the extension is there, even if the server has its own
  const browserOnly = useMemo(() => EXTENSION_ONLY.filter((p) => p === "instagram" || p === "x" || p === "facebook" || p === "quora" || p === "reddit" || !serverStatuses[p]), [serverStatuses]);
  const statuses = useMemo(() => (extension ? withExtensionPlatforms(serverStatuses) : serverStatuses), [extension, serverStatuses]);

  const onPlayingChange = useCallback((id: string, playing: boolean) => {
    if (playing) playingIds.current.add(id);
    else playingIds.current.delete(id);
  }, []);

  const runQuery = (next: string) => {
    if (sugTimer.current !== null) clearTimeout(sugTimer.current);
    sugAbort.current?.abort();
    setSugs([]);
    setActive(-1);
    setQuery(next);
    setCustomActive(false);
    window.scrollTo({ top: 0 });
  };

  /** While typing: ask the collected pool for titles that continue these words, debounced and abortable. */
  const onDraftChange = (value: string) => {
    setDraft(value);
    if (sugTimer.current !== null) clearTimeout(sugTimer.current);
    sugAbort.current?.abort();
    const q = value.trim();
    if (q.length < SUGGEST_MIN_CHARS) {
      setSugs([]);
      setActive(-1);
      return;
    }
    sugTimer.current = window.setTimeout(() => {
      const ac = new AbortController();
      sugAbort.current = ac;
      suggestNews(q, filter, ac.signal)
        .then((res) => {
          setSugs(res.suggestions);
          setActive(-1);
        })
        .catch(() => undefined); // aborted or failed: the list just stays as it is, submitting still works
    }, SUGGEST_DEBOUNCE_MS);
  };

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (sugs.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a + 1) % sugs.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a - 1 + sugs.length) % sugs.length);
    } else if (e.key === "Escape") {
      setSugs([]);
      setActive(-1);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault(); // pick the highlighted suggestion instead of submitting the raw draft
      pickSuggestion(sugs[active]);
    }
  };

  /** Keep the search in the address bar (`?q=`) so it can be bookmarked and shared; other params such as `story` stay. */
  const syncUrl = (q: string) => {
    const url = new URL(location.href);
    if (q) url.searchParams.set("q", q);
    else url.searchParams.delete("q");
    history.replaceState(history.state, "", url);
  };

  const pickSuggestion = (s: Suggestion) => {
    setDraft(s.title);
    runQuery(s.title);
    syncUrl(s.title);
    setSort("hot");
  };

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    runQuery(draft.trim());
    syncUrl(draft.trim());
    setSort("hot"); // searches open best match first, like YouTube; newest junk uploads otherwise lead
  };

  const clearSearch = () => {
    setDraft("");
    runQuery("");
    syncUrl("");
    setSort("hot");
  };

  const openCustom = () => {
    setDraftPicks(picked);
    closeDrawer();
    customDialog.current?.showModal();
  };

  /** Save the checked topics and show only them; nothing checked turns the custom feed off. */
  const applyCustom = () => {
    const labels = TOPICS.map((t) => t.label).filter((l) => draftPicks.includes(l));
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(labels));
    setPicked(labels);
    setDraft("");
    runQuery(labels.join(", "));
    setCustomActive(labels.length > 0);
    setSort("hot");
    customDialog.current?.close();
    reload();
  };

  const closeDrawer = () => drawer.current?.close();
  const goHome = () => {
    setFilter("all");
    setKind(undefined);
    clearSearch();
    closeDrawer();
  };
  const toggleGuide = () => {
    if (window.matchMedia(WIDE_GUIDE).matches) setGuideCollapsed((c) => !c);
    else drawer.current?.showModal();
  };

  const showNew = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    reload();
  };

  const selected = filter === "all" ? undefined : statuses[filter];
  const latestUpdate = Object.values(statuses).map((s) => s?.updatedAt).filter(Boolean).sort().at(-1) ?? null;
  const customTopics = customActive ? TOPICS.filter((t) => picked.includes(t.label)).map((t) => t.query) : undefined;
  const heading = customActive
    ? `Your custom feed: ${picked.join(", ")}`
    : query
      ? `${SEARCH_HEADING[sort]} for “${query}”`
      : FEED_HEADING[sort];

  // the docked guide and the drawer share these handlers: closing a drawer that is not open does nothing
  const guide = (mini: boolean) => (
    <Sidebar
      mini={mini}
      isHome={filter === "all" && !query && !kind}
      customActive={customActive}
      filter={filter}
      sort={sort}
      statuses={statuses}
      now={now}
      onHome={goHome}
      onCustom={openCustom}
      onSort={(s) => {
        setSort(s);
        closeDrawer();
      }}
      onFilter={(p) => {
        setFilter(p);
        closeDrawer();
      }}
    />
  );

  const pickKind = (next: Kind | undefined) => {
    setKind(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <a href="#stories" className="sr-only rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50">
        Skip to stories
      </a>

      {/* one black layer behind the header and the topics, solid like the sidebar, fading into the stories at its bottom edge */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[15] h-24 bg-ink backdrop-blur-xl mask-b-from-75%" />
      <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-2 px-2 sm:gap-4 sm:px-4">
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button type="button" className={ICON_BUTTON} aria-label="Menu" onClick={toggleGuide}>
            <MenuIcon className="size-6" />
          </button>
          <Wordmark onClick={goHome} />
        </div>

        <form className="relative mx-auto flex h-10 max-w-160 min-w-0 flex-1 items-stretch" role="search" onSubmit={submitSearch}>
          <div className="flex min-w-0 flex-1 items-center rounded-l-full border border-white/15 bg-black/40 pl-4 transition-colors focus-within:border-sky-400/70">
            <input
              type="search"
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={onSearchKeyDown}
              onBlur={() => {
                setSugs([]);
                setActive(-1);
              }}
              placeholder="Search any topic or question"
              aria-label="Search every platform"
              aria-autocomplete="list"
              aria-expanded={sugs.length > 0}
              aria-controls="search-suggestions"
              aria-activedescendant={active >= 0 ? `sug-${active}` : undefined}
              role="combobox"
              maxLength={120}
              className="min-w-0 flex-1 bg-transparent text-[15px] text-zinc-100 outline-none placeholder:text-zinc-500 [&::-webkit-search-cancel-button]:hidden"
            />
            {(draft || query) && (
              <button type="button" onClick={clearSearch} aria-label="Clear search" className={`mr-1 grid size-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
                <CloseIcon className="size-5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            aria-label="Search"
            disabled={!draft.trim()}
            className={`grid w-14 shrink-0 place-items-center rounded-r-full border border-l-0 border-white/15 bg-white/[0.08] text-zinc-100 transition-colors hover:bg-white/15 disabled:text-zinc-500 disabled:hover:bg-white/[0.08] sm:w-16 ${FOCUS}`}
          >
            <SearchIcon className="size-5" />
          </button>
          {sugs.length > 0 && (
            <ul
              id="search-suggestions"
              role="listbox"
              aria-label="Search suggestions"
              className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-40 overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 py-1 shadow-xl shadow-black/50"
            >
              {sugs.map((s, i) => (
                <li
                  key={`${s.platform}-${i}`}
                  id={`sug-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()} // keep the input's focus, so blur does not close the list first
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pickSuggestion(s)}
                  className={`flex cursor-pointer items-center gap-2.5 px-4 py-2 text-sm ${i === active ? "bg-white/10 text-white" : "text-zinc-200"}`}
                >
                  <SearchIcon className="size-3.5 shrink-0 text-zinc-500" />
                  <span className="min-w-0 flex-1 truncate">{s.title}</span>
                  <span className="shrink-0 text-xs text-zinc-500">{PLATFORM_LABEL[s.platform]}</span>
                </li>
              ))}
            </ul>
          )}
        </form>

        <KindTabs kind={kind} onChange={pickKind} className="hidden xl:flex" />

        {/* in the header, not floating over the stories: it waits here until you want it */}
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
        <SafeguardToggle />
        <p className="flex shrink-0 items-center gap-2 pr-1 text-xs font-semibold tracking-wider text-zinc-300 uppercase" role="status">
          <span aria-hidden="true" className={`size-2 rounded-full ${LIVE_DOT[connection]}`} />
          <span className="sr-only sm:not-sr-only">{STATUS_TEXT[connection]}</span>
          {latestUpdate && <span className="hidden font-normal tracking-normal text-zinc-500 normal-case xl:inline">· updated {timeAgo(latestUpdate, now)}</span>}
        </p>
      </header>

      <aside
        className={`fixed top-14 bottom-0 left-0 z-20 hidden overflow-y-auto overscroll-contain bg-ink [scrollbar-width:none] hover:[scrollbar-width:thin] lg:block ${guideCollapsed ? "w-18" : "w-60"}`}
      >
        {guide(guideCollapsed)}
      </aside>

      <dialog
        ref={drawer}
        aria-label="Guide"
        onClick={(e) => e.target === e.currentTarget && closeDrawer()}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-64 max-w-[85vw] overflow-y-auto border-r border-white/10 bg-ink p-0 text-zinc-100 backdrop:bg-black/60"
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
        <main id="stories" className="px-4 pt-6 pb-16 sm:px-6">
          <KindTabs kind={kind} onChange={pickKind} className="mb-4 flex xl:hidden" />

          {selected?.error && (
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
            key={`${filter}|${kind}|${sort}|${query}|${includeSeen}|${version}`}
            filter={filter}
            sort={sort}
            kind={kind}
            query={query}
            browserOnly={browserOnly}
            topics={customTopics}
            heading={heading}
            includeSeen={includeSeen}
            now={now}
            onPlayingChange={onPlayingChange}
            onShowSeen={() => setIncludeSeen(true)}
          />
        </main>
      </div>

      <dialog
        ref={customDialog}
        aria-label="Custom feed"
        onClick={(e) => e.target === e.currentTarget && customDialog.current?.close()}
        className="m-auto w-[min(28rem,92vw)] rounded-2xl border border-white/10 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/60"
      >
        <h2 className="text-lg font-semibold text-white">Custom feed</h2>
        <p className="mt-1 text-sm text-zinc-400">Pick the topics you want. Your choice is remembered in this browser.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {TOPICS.map((t) => {
            const on = draftPicks.includes(t.label);
            return (
              <button
                key={t.label}
                type="button"
                aria-pressed={on}
                onClick={() => setDraftPicks((d) => (on ? d.filter((l) => l !== t.label) : [...d, t.label]))}
                className={`h-8 rounded-full border border-white/10 bg-white/[0.06] px-3 text-sm text-zinc-300 hover:bg-white/10 aria-pressed:border-white/30 aria-pressed:bg-white/20 aria-pressed:text-white ${FOCUS}`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <div className="mt-5 flex items-center justify-between gap-2">
          <button type="button" onClick={() => setDraftPicks([])} className={`rounded-full px-3 py-1.5 text-sm text-zinc-400 hover:text-white ${FOCUS}`}>
            Clear all
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={() => customDialog.current?.close()} className={`rounded-full px-4 py-1.5 text-sm text-zinc-300 hover:bg-white/10 ${FOCUS}`}>
              Cancel
            </button>
            <button type="button" onClick={applyCustom} className={`rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
              Refresh feed
            </button>
          </div>
        </div>
      </dialog>

      {story && <StoryView key={story.url} open={story} />}
      <ExtensionGate />
    </>
  );
}
