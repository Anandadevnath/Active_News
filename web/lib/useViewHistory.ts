"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import type { Filter, Kind, Sort } from "./types";

export interface View {
  filter: Filter;
  sort: Sort;
  kind: Kind | undefined;
}

const held = () => (history.state as { view?: View & { y?: number } } | null)?.view;

/**
 * Each change of platform, sort or type is a step Back returns from, to the same place on the page. The address stays as
 * it was: the step lives in the history entry, so it survives a reload too.
 */
export function useViewHistory(view: View, apply: (view: View) => void) {
  const current = useRef({ view, apply });
  useEffect(() => {
    current.current = { view, apply };
  });

  useLayoutEffect(() => {
    const saved = held();
    if (saved) current.current.apply(saved);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const { view: now, apply } = current.current;
      const to = held() ?? { filter: "all" as const, sort: "hot" as const, kind: undefined, y: undefined };
      if (to.filter === now.filter && to.sort === now.sort && to.kind === now.kind) return; // a story opening or closing
      apply(to);
      // two frames: the list of that view is drawn from the cache first
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, to.y ?? 0)));
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  return (change: Partial<View>) => {
    const to = { ...view, ...change };
    if (to.filter === view.filter && to.sort === view.sort && to.kind === view.kind) return;
    history.replaceState({ ...history.state, view: { ...view, y: window.scrollY } }, "");
    history.pushState({ view: to }, "");
    window.scrollTo(0, 0); // a cached list keeps the page tall: the new view must still start at its top
    apply(to);
  };
}
