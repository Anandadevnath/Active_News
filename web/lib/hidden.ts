import { useSyncExternalStore } from "react";

// Sources and authors the reader hid, kept in this browser: "platform" hides a source, "platform/author" one author.
const STORAGE_KEY = "active-news:hidden";
const CHANGED = "active-news:hidden-changed";
const NONE: readonly string[] = [];
let memory: string | null = null; // the choice for this visit when storage is blocked
let cache: { raw: string | null; keys: readonly string[] } = { raw: null, keys: NONE }; // one array per stored value, or React re-renders forever

export function hiddenKeys(): readonly string[] {
  let raw = memory;
  try {
    raw ??= localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked: nothing saved
  }
  if (raw !== cache.raw) {
    let keys = NONE;
    try {
      const saved: unknown = JSON.parse(raw ?? "[]");
      if (Array.isArray(saved)) keys = saved.filter((k): k is string => typeof k === "string");
    } catch {
      // unreadable saved value: hide nothing
    }
    cache = { raw, keys };
  }
  return cache.keys;
}

export function setHidden(key: string, hidden: boolean): void {
  const next = hiddenKeys().filter((k) => k !== key);
  const raw = JSON.stringify(hidden ? [...next, key] : next);
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    memory = raw;
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const authorKey = (item: { platform: string; author: string }) => `${item.platform}/${item.author}`;

/** `tab` is the platform being viewed: its posts show even while the source is hidden elsewhere. */
export function isShown(item: { platform: string; author: string }, keys: readonly string[], tab: string): boolean {
  return (item.platform === tab || !keys.includes(item.platform)) && !keys.includes(authorKey(item));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange); // hidden in another tab
  return () => (window.removeEventListener(CHANGED, onChange), window.removeEventListener("storage", onChange));
}

export function useHidden(): readonly string[] {
  return useSyncExternalStore(subscribe, hiddenKeys, () => NONE);
}
