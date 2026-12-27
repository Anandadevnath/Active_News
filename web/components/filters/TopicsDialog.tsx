"use client";

import { useState, type RefObject } from "react";

import { TOPICS } from "@/lib/types";

import { FOCUS, SLIDE_UP } from "@/components/platformStyle";

/** Pick several topics at once for "My topics". Open it through `ref.showModal()`. */
export function TopicsDialog({ ref, saved, onApply }: { ref: RefObject<HTMLDialogElement | null>; saved: readonly string[]; onApply: (labels: string[]) => void }) {
  const [draft, setDraft] = useState<string[] | null>(null); // null: untouched since it opened
  const picks = draft ?? saved;
  const close = () => ref.current?.close();

  return (
    <dialog
      ref={ref}
      aria-label="Custom feed"
      onClose={() => setDraft(null)}
      onClick={(e) => e.target === e.currentTarget && close()}
      className={`${SLIDE_UP} m-auto w-[min(28rem,92vw)] rounded-2xl border border-white/10 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/60`}
    >
      <h2 className="text-lg font-semibold text-white">Custom feed</h2>
      <p className="mt-1 text-sm text-zinc-400">Pick the topics you want. Your choice is remembered in this browser.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {TOPICS.map((t) => {
          const on = picks.includes(t.label);
          return (
            <button
              key={t.label}
              type="button"
              aria-pressed={on}
              onClick={() => setDraft(on ? picks.filter((l) => l !== t.label) : [...picks, t.label])}
              className={`h-8 rounded-full border border-white/10 bg-white/[0.06] px-3 text-sm text-zinc-300 hover:bg-white/10 aria-pressed:border-white/30 aria-pressed:bg-white/20 aria-pressed:text-white ${FOCUS}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex items-center justify-between gap-2">
        <button type="button" onClick={() => setDraft([])} className={`rounded-full px-3 py-1.5 text-sm text-zinc-400 hover:text-white ${FOCUS}`}>
          Clear all
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={close} className={`rounded-full px-4 py-1.5 text-sm text-zinc-300 hover:bg-white/10 ${FOCUS}`}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(TOPICS.map((t) => t.label).filter((l) => picks.includes(l)));
              close();
            }}
            className={`rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}
          >
            Refresh feed
          </button>
        </div>
      </div>
    </dialog>
  );
}
