"use client";

import { HomeIcon, SearchIcon, SlidersIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const ITEM = `flex flex-1 cursor-pointer flex-col items-center gap-1 py-2 text-[11px] text-zinc-300 hover:text-white ${FOCUS}`;

/** Thumb-reach navigation where the sidebar is not docked. A story page (z-40) covers it. */
export function BottomBar({ onHome, onTopics, onSearch }: { onHome: () => void; onTopics: () => void; onSearch: () => void }) {
  return (
    <nav aria-label="Quick links" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-white/10 bg-ink pb-[env(safe-area-inset-bottom)] lg:hidden">
      <button type="button" className={ITEM} onClick={onHome}>
        <HomeIcon className="size-5" /> Home
      </button>
      <button type="button" className={ITEM} onClick={onTopics}>
        <SlidersIcon className="size-5" /> Topics
      </button>
      <button type="button" className={ITEM} onClick={onSearch}>
        <SearchIcon className="size-5" /> Search
      </button>
    </nav>
  );
}
