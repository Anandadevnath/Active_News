"use client";

import { useEffect, useState } from "react";

import { dismissToast, useToast } from "@/lib/toast";

import { CloseIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const SHOWN_MS = 6000;

/** Always mounted, so screen readers hear what is put in it. Waits while the pointer or the focus is on it. */
export function Toaster() {
  const toast = useToast();
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!toast || held) return;
    const timer = setTimeout(dismissToast, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [toast, held]);

  const close = () => {
    setHeld(false); // the button goes away under the pointer: no leave or blur event follows
    dismissToast();
  };

  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 lg:bottom-6">
      {toast && (
        <div
          key={toast.id}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className="pointer-events-auto flex max-w-md animate-rise items-center gap-3 rounded-xl bg-zinc-100 py-2 pr-2 pl-4 text-sm font-medium text-ink shadow-xl shadow-black/60 motion-reduce:animate-none"
        >
          <span className="min-w-0 truncate">{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                close();
              }}
              className={`shrink-0 cursor-pointer rounded-full px-3 py-1 font-semibold underline underline-offset-4 hover:bg-black/10 ${FOCUS}`}
            >
              Undo
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={close} className={`grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-black/10 ${FOCUS}`}>
            <CloseIcon className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
