"use client";

import { useId } from "react";

import { authorKey, setHidden } from "@/lib/hidden";
import { toast } from "@/lib/toast";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";

import { EyeOffIcon, MoreIcon } from "@/components/icons";
import { FOCUS, SLIDE_DOWN } from "@/components/platformStyle";

const OPTION = `flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/10 ${FOCUS}`;

function hide(key: string, name: string) {
  setHidden(key, true);
  toast(`Hidden ${name}`, () => setHidden(key, false));
}

/** The card's "more" menu. A native popover: Escape and an outside click close it, and it sits above the other cards. */
export function CardMenu({ item, ownTab }: { item: NewsItem; ownTab: boolean }) {
  const id = useId();
  if (ownTab && !item.author) return null;
  return (
    <>
      <button type="button" popoverTarget={id} aria-label={`More options: ${item.title}`} className={`relative -mr-2 -mb-3 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
        <MoreIcon className="size-5" />
      </button>
      <div id={id} popover="auto" className={`${SLIDE_DOWN} inset-auto m-0 w-56 rounded-xl border border-white/10 bg-zinc-900 p-1 shadow-xl shadow-black/60 [position-area:bottom_span-left] [position-try-fallbacks:flip-block]`}>
        {item.author && (
          <button type="button" className={OPTION} onClick={() => hide(authorKey(item), item.author)}>
            <EyeOffIcon className="size-4 shrink-0" />
            <span className="truncate">Hide {item.author}</span>
          </button>
        )}
        {!ownTab && (
          <button type="button" className={OPTION} onClick={() => hide(item.platform, `all of ${PLATFORM_LABEL[item.platform]}`)}>
            <EyeOffIcon className="size-4 shrink-0" />
            <span className="truncate">Hide all of {PLATFORM_LABEL[item.platform]}</span>
          </button>
        )}
      </div>
    </>
  );
}
