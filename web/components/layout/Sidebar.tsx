import type { ReactNode } from "react";

import { LOGIN_URL, isExtensionOnly, readInBrowser, type ExtensionStatus, type LivePlatform } from "@/lib/extension";
import { timeAgo } from "@/lib/format";
import { PLATFORM_LABEL, PLATFORMS, type Platform, type SourceStatus } from "@/lib/types";

import { HomeIcon, SlidersIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";
import { PlatformLogo } from "@/components/PlatformLogo";

const ROW = `flex h-10 w-full items-center gap-4 rounded-md px-3 text-left text-sm text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:font-semibold aria-pressed:text-white ${FOCUS}`;
const MINI_ROW = `flex w-full flex-col items-center gap-1.5 rounded-md px-1 py-3.5 text-[10px] leading-none text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white aria-pressed:bg-white/10 aria-pressed:text-white ${FOCUS}`;
const STATUS = "flex h-10 items-center gap-4 px-3 text-sm text-zinc-300";
const MINI_STATUS = "flex flex-col items-center gap-1.5 px-1 py-3.5 text-[10px] leading-none text-zinc-300";

const CATEGORIES = ["Social media", "Forums", "News & blogs"] as const;
/** Typed by platform: a new one does not compile until it has a place in the guide. */
const CATEGORY: Record<Platform, (typeof CATEGORIES)[number]> = {
  youtube: "Social media",
  bluesky: "Social media",
  mastodon: "Social media",
  instagram: "Social media",
  x: "Social media",
  facebook: "Social media",
  threads: "Social media",
  hackernews: "Forums",
  "4chan": "Forums",
  lemmy: "Forums",
  quora: "Forums",
  reddit: "Forums",
  news: "News & blogs",
  trends: "News & blogs",
  substack: "News & blogs",
  devto: "News & blogs",
};

interface SidebarProps {
  mini: boolean;
  isHome: boolean;
  customActive: boolean;
  statuses: Partial<Record<Platform, SourceStatus>>;
  sessions: ExtensionStatus["sessions"];
  now: number | null;
  onHome: () => void;
  onCustom: () => void;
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

/** YouTube-style guide: Home, My topics, then each platform's state. Only one that needs something is marked. `mini` is the narrow icon rail. */
export function Sidebar({ mini, isHome, customActive, statuses, sessions, now, onHome, onCustom }: SidebarProps) {
  const row = mini ? MINI_ROW : ROW;
  const icon = "size-6 shrink-0";
  const down = (p: Platform) => Boolean(statuses[p]?.error) && statuses[p]?.count === 0;

  return (
    <nav aria-label="Guide" className="flex flex-col pb-6 lg:min-h-full lg:pb-0">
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
      {CATEGORIES.map((category) => {
        const platforms = PLATFORMS.filter((p) => statuses[p] && CATEGORY[p] === category);
        return platforms.length === 0 ? null : (
          <Group key={category} title={category} mini={mini}>
            {platforms.map((p) => {
              // the server only reports platforms it can read, so an unconfigured one (Instagram without cookies) stays out
              const s = statuses[p];
              const browser = readInBrowser(s);
              const session = isExtensionOnly(p) ? sessions[p] : undefined;
              const mark = session?.resting ? "paused" : session?.signedIn === false ? "log in" : null;
              const detail = session?.resting ?? (mark ? "you are not logged in there in this browser" : browser ? "Read live by your browser extension" : (s?.error ?? (s?.updatedAt ? `Updated ${timeAgo(s.updatedAt, now)}` : "Loading")));
              return (
                // shown, not opened: every platform is read through Home only, a little at a time
                <li key={p} className={mini ? MINI_STATUS : STATUS} title={`${PLATFORM_LABEL[p]}: ${detail}`}>
                  <Avatar platform={p} down={down(p)} />
                  {mini ? (
                    <span className="max-w-full truncate">{PLATFORM_LABEL[p].split(" ")[0]}</span>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p]}</span>
                      {mark === "log in" ? (
                        <a href={LOGIN_URL[p as LivePlatform]} target="_blank" rel="noopener noreferrer" className={`rounded text-xs text-amber-300 underline underline-offset-4 ${FOCUS}`}>
                          log in
                        </a>
                      ) : mark ? (
                        <span className="text-xs text-amber-300">{mark}</span>
                      ) : (
                        down(p) && <span className="text-xs text-live">retrying</span>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </Group>
        );
      })}
    </nav>
  );
}
