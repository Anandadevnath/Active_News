"use client";

import { useSyncExternalStore } from "react";

import { timeAgo } from "./format";

const TICK_MS = 15_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let now: number | null = null; // moves only with a tick, so every label on the page counts from the same moment

function tick(): void {
  now = Date.now();
  listeners.forEach((l) => l());
}

function subscribe(onTick: () => void): () => void {
  if (listeners.size === 0) timer = setInterval(tick, TICK_MS);
  listeners.add(onTick);
  return () => {
    listeners.delete(onTick);
    if (listeners.size > 0) return;
    clearInterval(timer);
    now = null; // the next label starts from the time it appears
  };
}

const read = () => (now ??= Date.now());

/**
 * Current time, moved on every TICK_MS so "5m ago" labels stay correct.
 * Null until mounted: reading the clock during prerender would freeze it into the static shell.
 */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

/** "5m ago" for a time, kept current. Only a changed text renders again, so a tick passes over all the other cards. */
export function useAge(iso: string | null | undefined): string | null {
  return useSyncExternalStore(subscribe, () => timeAgo(iso ?? null, read()), () => null);
}
