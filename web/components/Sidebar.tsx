import type { ReactNode } from "react";

import { readInBrowser } from "@/lib/extension";
import { timeAgo } from "@/lib/format";
import { PLATFORM_LABEL, PLATFORMS, type Filter, type Platform, type SourceStatus, type Sort } from "@/lib/types";

import { ArrowUpIcon, ChatIcon, ClockIcon, FlameIcon, HomeIcon, SlidersIcon, TrendingIcon } from "./icons";
import { FOCUS } from "./platformStyle";
import { PlatformLogo } from "./PlatformLogo";

type State = "wait" | "busy" | "down" | "ok";

const DOT: Record<State, string> = {
  wait: "bg-zinc-500",
  busy: "bg-amber-400 motion-safe:animate-pulse",
  down: "bg-live",
  ok: "bg-emerald-400",
};

const stateOf = (s: SourceStatus | undefined): State => (!s ? "wait" : s.refreshing ? "busy" : s.error && s.count === 0 ? "down" : "ok");

const SORT_OPTIONS: { sort: Sort; label: string; title: string; Icon: typeof FlameIcon }[] = [
  { sort: "hot", label: "Hot", title: "Most talked about right now", Icon: FlameIcon },
  { sort: "rising", label: "Rising", title: "Gaining attention fastest", Icon: TrendingIcon },
  { sort: "top", label: "Top today", title: "Most liked in the last 24 hours", Icon: ArrowUpIcon },
  { sort: "discussed", label: "Most discussed", title: "Most comments and replies", Icon: ChatIcon },
  { sort: "latest", label: "Latest", title: "Newest posts first", Icon: ClockIcon },
];

const ROW = `flex h-10 w-full items-center gap-4 rounded-md px-3 text-left text-sm text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:font-semibold aria-pressed:text-white ${FOCUS}`;
const MINI_ROW = `flex w-full flex-col items-center gap-1.5 rounded-md px-1 py-3.5 text-[10px] leading-none text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:text-white ${FOCUS}`;

interface SidebarProps {
  mini: boolean;
  isHome: boolean;
  customActive: boolean;
  filter: Filter;
  sort: Sort;
  statuses: Partial<Record<Platform, SourceStatus>>;
  now: number | null;
  onHome: () => void;
  onCustom: () => void;
  onSort: (sort: Sort) => void;
  onFilter: (platform: Platform) => void;
}

function Avatar({ platform, state }: { platform: Platform; state: State }) {
  return (
    <span aria-hidden="true" className="relative grid size-7 shrink-0 place-items-center rounded-full bg-black text-white ring-1 ring-white/20">
      <PlatformLogo platform={platform} className="size-[55%]" />
      <span className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-ink ${DOT[state]}`} />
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

/** YouTube-style guide: Home, sort, then platforms in place of subscriptions. `mini` is the narrow icon rail. */
export function Sidebar({ mini, isHome, customActive, filter, sort, statuses, now, onHome, onCustom, onSort, onFilter }: SidebarProps) {
  const row = mini ? MINI_ROW : ROW;
  const icon = "size-6 shrink-0";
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
      <Group title="Sort by" mini={mini}>
        {SORT_OPTIONS.map(({ sort: s, label, title, Icon }) => (
          <li key={s}>
            <button type="button" className={row} aria-pressed={sort === s} onClick={() => onSort(s)} title={title}>
              <Icon className={icon} />
              {label}
            </button>
          </li>
        ))}
      </Group>
      <Group title="Platforms" mini={mini}>
        {PLATFORMS.filter((p) => statuses[p]).map((p) => {
          // the server only reports platforms it can read, so an unconfigured one (Instagram without cookies) stays out
          const s = statuses[p];
          const state = stateOf(s);
          const browser = readInBrowser(s);
          const detail = browser ? "Read live by your browser extension" : (s?.error ?? (s?.updatedAt ? `Updated ${timeAgo(s.updatedAt, now)}` : "Loading"));
          return (
            <li key={p}>
              <button type="button" className={row} aria-pressed={filter === p} onClick={() => onFilter(p)} title={`${PLATFORM_LABEL[p]}: ${detail}`}>
                <Avatar platform={p} state={state} />
                {mini ? (
                  <span className="max-w-full truncate">{PLATFORM_LABEL[p].split(" ")[0]}</span>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p]}</span>
                    <span className={`text-xs font-normal tabular-nums ${state === "down" ? "text-live" : "text-zinc-500"}`}>
                      {state === "down" ? "retrying" : browser ? "live" : (s?.count ?? "…")}
                    </span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </Group>
    </nav>
  );
}
