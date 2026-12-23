"use client";

import { setHidden, useHidden } from "@/lib/hidden";
import { PLATFORM_LABEL, type Platform } from "@/lib/types";

import { SettingsIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";
import { SafeguardToggle } from "./SafeguardToggle";

/** Header menu: the Safeguard switch and the way back for anything hidden. */
export function SettingsMenu() {
  const hidden = useHidden();
  return (
    <>
      <button type="button" popoverTarget="settings-menu" aria-label="Settings" title="Settings" className={`grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
        <SettingsIcon className="size-5" />
      </button>
      <div id="settings-menu" popover="auto" className="fixed inset-auto top-14 right-2 m-0 max-h-[70dvh] w-72 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950 p-4 text-sm text-zinc-200 shadow-xl shadow-black/60">
        <h2 className="mb-3 text-base font-semibold text-white">Settings</h2>
        <SafeguardToggle />
        <h3 className="mt-3 mb-1 font-semibold text-zinc-300">Hidden</h3>
        {hidden.length === 0 && <p className="text-zinc-500">Nothing hidden.</p>}
        <ul>
          {hidden.map((key) => {
            const [platform, ...author] = key.split("/");
            const label = PLATFORM_LABEL[platform as Platform] ?? platform;
            return (
              <li key={key} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 truncate">{author.length ? `${author.join("/")} · ${label}` : label}</span>
                <button type="button" onClick={() => setHidden(key, false)} className={`cursor-pointer rounded-full border border-white/15 px-3 py-0.5 text-xs hover:bg-white/10 ${FOCUS}`}>
                  Unhide
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
