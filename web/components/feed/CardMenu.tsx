"use client";

import { useId } from "react";

import { authorKey, setHidden } from "@/lib/hidden";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";

import { FOCUS } from "@/components/platformStyle";

const OPTION = `block w-full cursor-pointer truncate rounded-md px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/10 ${FOCUS}`;

/** The card's "⋯" menu. A native popover: Escape and an outside click close it, and it sits above the other cards. */
export function CardMenu({ item, ownTab }: { item: NewsItem; ownTab: boolean }) {
  const id = useId();
  if (ownTab && !item.author) return null;
  return (
    <>
      <button type="button" popoverTarget={id} aria-label={`More options: ${item.title}`} className={`relative -mr-2 -mb-3 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-xl leading-none text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
        ⋯
      </button>
      <div id={id} popover="auto" className="inset-auto m-0 w-56 rounded-xl border border-white/10 bg-zinc-900 p-1 shadow-xl shadow-black/60 [position-area:bottom_span-left] [position-try-fallbacks:flip-block]">
        {item.author && (
          <button type="button" className={OPTION} onClick={() => setHidden(authorKey(item), true)}>
            Hide {item.author}
          </button>
        )}
        {!ownTab && (
          <button type="button" className={OPTION} onClick={() => setHidden(item.platform, true)}>
            Hide all of {PLATFORM_LABEL[item.platform]}
          </button>
        )}
      </div>
    </>
  );
}
