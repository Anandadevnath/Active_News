"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import type { Filter, Kind, Sort } from "./types";

export interface View {
  filter: Filter;
  sort: Sort;
  kind: Kind | undefined;
  query: string; // typed search, also in the address as `?q=`
  topics: string[]; // topics on screen
}

const held = () => (history.state as { view?: Partial<View> & { y?: number } } | null)?.view;

/** This entry's view; what it does not say (a fresh visit, an older entry) comes from the address, else it is Home. */
const entryView = (): View => ({
  filter: "all",
  sort: "hot",
  kind: undefined,
  query: new URLSearchParams(location.search).get("q")?.trim().slice(0, 120) ?? "",
  topics: [],
  ...held(),
});

const same = (a: View, b: View) => a.filter === b.filter && a.sort === b.sort && a.kind === b.kind && a.query === b.query && a.topics.join() === b.topics.join();

function address(query: string): URL {
  const url = new URL(location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  return url;
}

/**
 * Each change of platform, sort, type, search or topics is a step Back returns from, to the same place on the page. The
 * step lives in the history entry, so a reload stays on it; a new visit starts on Home.
 */
export function useViewHistory(view: View, apply: (view: View) => void) {
  const current = useRef({ view, apply });
  useEffect(() => {
    current.current = { view, apply };
  });

  useLayoutEffect(() => {
    current.current.apply(entryView());
  }, []);

  useEffect(() => {
    const onPop = () => {
      // a story's own entry holds no view: the feed under it stays as it is
      if (!held() && ["story", "profile"].some((key) => new URLSearchParams(location.search).has(key))) return;
      const { view: now, apply } = current.current;
      const to = entryView();
      if (same(to, now)) return; // a story opening or closing
      apply(to);
      // two frames: the list of that view is drawn from the cache first
      const y = held()?.y ?? 0;
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  return (change: Partial<View>) => {
    const to = { ...view, ...change };
    if (same(to, view)) return;
    history.replaceState({ ...history.state, view: { ...view, y: window.scrollY } }, "");
    history.pushState({ view: to }, "", address(to.query));
    window.scrollTo(0, 0); // a cached list keeps the page tall: the new view must still start at its top
    apply(to);
  };
}
