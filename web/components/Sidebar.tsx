import { useState, type ReactNode } from "react";

import { readInBrowser } from "@/lib/extension";
import { timeAgo } from "@/lib/format";
import { PLATFORM_LABEL, PLATFORMS, type Filter, type Platform, type SourceStatus } from "@/lib/types";

import { HomeIcon, SlidersIcon } from "./icons";
import { FOCUS } from "./platformStyle";
import { PlatformLogo } from "./PlatformLogo";

const PLATFORMS_SHOWN = 6; // the rest wait behind "Show more"

const ROW = `flex h-10 w-full items-center gap-4 rounded-md px-3 text-left text-sm text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:font-semibold aria-pressed:text-white ${FOCUS}`;
const MINI_ROW = `flex w-full flex-col items-center gap-1.5 rounded-md px-1 py-3.5 text-[10px] leading-none text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:text-white ${FOCUS}`;

interface SidebarProps {
  mini: boolean;
  isHome: boolean;
  customActive: boolean;
  filter: Filter;
  statuses: Partial<Record<Platform, SourceStatus>>;
  now: number | null;
  onHome: () => void;
  onCustom: () => void;
  onFilter: (platform: Platform) => void;
}

function Avatar({ platform, down }: { platform: Platform; down: boolean }) {
  return (
    <span aria-hidden="true" className="relative grid size-7 shrink-0 place-items-center rounded-full bg-black text-white ring-1 ring-white/20">
      <PlatformLogo platform={platform} className="size-[55%]" />
      {down && <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-live ring-2 ring-ink" />}
    </span>
  );
}

function Group({ title, mini, children }: { title?: string; mini: boolean; children: ReactNode }) {
  return (
    <div className={`border-white/[0.08] py-3 not-first:border-t ${mini ? "px-1" : "px-3"}`}>
      {title && !mini && <h2 className="px-3 pt-1 pb-2 text-base font-semibold text-zinc-100">{title}</h2>}
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </div>
  );
}

/** YouTube-style guide: Home, sort, then platforms in place of subscriptions. Only a failing one is marked. `mini` is the narrow icon rail. */
export function Sidebar({ mini, isHome, customActive, filter, statuses, now, onHome, onCustom, onFilter }: SidebarProps) {
  const row = mini ? MINI_ROW : ROW;
  const icon = "size-6 shrink-0";
  const [all, setAll] = useState(false);
  const down = (p: Platform) => Boolean(statuses[p]?.error) && statuses[p]?.count === 0;
  const known = PLATFORMS.filter((p) => statuses[p]);
  // the selected and the failing platforms never hide behind "Show more"
  const listed = all ? known : known.filter((p, i) => i < PLATFORMS_SHOWN || p === filter || down(p));
  return (
    <nav aria-label="Guide" className="pb-6">
      <Group mini={mini}>
        <li>
          <button type="button" className={row} aria-pressed={isHome} onClick={onHome} title="Every platform, every topic">
            <HomeIcon className={icon} />
            Home
          </button>
        </li>
      </Group>
      <Group title="Custom feed" mini={mini}>
        <li>
          <button type="button" className={row} aria-pressed={customActive} onClick={onCustom} title="Pick the topics you want to see">
            <SlidersIcon className={icon} />
            {mini ? "Custom" : "My topics"}
          </button>
        </li>
      </Group>
      <Group title="Platforms" mini={mini}>
        {listed.map((p) => {
          // the server only reports platforms it can read, so an unconfigured one (Instagram without cookies) stays out
          const s = statuses[p];
          const browser = readInBrowser(s);
          const detail = browser ? "Read live by your browser extension" : (s?.error ?? (s?.updatedAt ? `Updated ${timeAgo(s.updatedAt, now)}` : "Loading"));
          return (
            <li key={p}>
              <button type="button" className={row} aria-pressed={filter === p} onClick={() => onFilter(p)} title={`${PLATFORM_LABEL[p]}: ${detail}`}>
                <Avatar platform={p} down={down(p)} />
                {mini ? (
                  <span className="max-w-full truncate">{PLATFORM_LABEL[p].split(" ")[0]}</span>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p]}</span>
                    {down(p) && <span className="text-xs font-normal text-live">retrying</span>}
                  </>
                )}
              </button>
            </li>
          );
        })}
        {known.length > PLATFORMS_SHOWN && (
          <li>
            <button type="button" className={`${row} text-zinc-400`} aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? "Show less" : "Show more"}
            </button>
          </li>
        )}
      </Group>
    </nav>
  );
}
