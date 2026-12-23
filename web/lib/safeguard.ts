import { useSyncExternalStore } from "react";

// The Safeguard switch: on (the default), the extension reads the reader's accounts less (see extension/guard.js).
const STORAGE_KEY = "active-news:safeguard";
const CHANGED = "active-news:safeguard-changed";
let blocked: boolean | null = null; // the choice for this visit when storage is blocked

export function safeguardOn(): boolean {
  if (blocked !== null) return blocked;
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSafeguard(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    blocked = on;
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange); // switched in another tab
  return () => (window.removeEventListener(CHANGED, onChange), window.removeEventListener("storage", onChange));
}

export function useSafeguard(): boolean {
  return useSyncExternalStore(subscribe, safeguardOn, () => true);
}

const noSubscribe = () => () => {};
/** Whether the installed extension knows the switch; an older one would ignore it. */
export function useSafeguardSupported(): boolean {
  return useSyncExternalStore(noSubscribe, () => document.documentElement.dataset.activeNewsSafeguard === "1", () => false);
}
