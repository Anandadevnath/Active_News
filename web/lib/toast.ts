import { useSyncExternalStore } from "react";

export interface Toast {
  id: number;
  text: string;
  undo?: () => void;
}

// one toast at a time: a newer one replaces it (anything hidden can also be brought back in Settings)
let current: Toast | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function set(next: Toast | null) {
  current = next;
  for (const listener of listeners) listener();
}

export const toast = (text: string, undo?: () => void) => set({ id: ++lastId, text, undo });
export const dismissToast = () => set(null);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useToast = () => useSyncExternalStore(subscribe, () => current, () => null);
