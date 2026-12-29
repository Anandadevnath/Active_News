"use client";

import { LIVE, LOGIN_URL, type ExtensionStatus } from "@/lib/extension";
import { setHidden, useHidden } from "@/lib/hidden";
import { PLATFORM_LABEL, type Platform } from "@/lib/types";

import { SettingsIcon } from "@/components/icons";
import { FOCUS, SLIDE_DOWN } from "@/components/platformStyle";
import { askToAddExtension, useCanAddExtension } from "./ExtensionGate";
import { SafeguardToggle } from "./SafeguardToggle";

const LOG_IN = `shrink-0 cursor-pointer rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`;
const SMALL_BUTTON = `cursor-pointer rounded-full border border-white/15 px-3 py-0.5 text-xs hover:bg-white/10 ${FOCUS}`;

/** The logins the extension reads with: which work, which platform rests and why. */
function Accounts({ notice, sessions }: ExtensionStatus) {
  return (
    <>
      <h3 className="mt-3 mb-1 font-semibold text-zinc-300">Accounts</h3>
      {notice && (
        <p className="mb-1 text-xs text-amber-300">
          {notice}. If it stays, <a href="/active-news-extension.zip" download className="underline underline-offset-2">download the newest extension</a>, replace its folder and reload it on your browser&apos;s extensions page.
        </p>
      )}
      <ul>
        {LIVE.map((p) => {
          const s = sessions[p];
          return (
            <li key={p} className="py-1">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p]}</span>
                {s?.signedIn === false ? (
                  <a href={LOGIN_URL[p]} target="_blank" rel="noopener noreferrer" className={LOG_IN}>
                    Log in
                  </a>
                ) : (
                  <span className="text-xs text-zinc-500">{s?.resting ? "Paused" : s?.signedIn ? "Logged in" : "Not checked yet"}</span>
                )}
              </div>
              {s?.resting && <p className="text-xs text-amber-300">{s.resting}</p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Without the extension: the platforms that read with the reader's login, whose "Log in" asks for it first. */
function AddFirst() {
  return (
    <>
      <h3 className="mt-3 mb-1 font-semibold text-zinc-300">Accounts</h3>
      <ul>
        {LIVE.map((p) => (
          <li key={p} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1 truncate">{PLATFORM_LABEL[p]}</span>
            <button type="button" onClick={askToAddExtension} className={LOG_IN}>
              Log in
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Header menu: the Safeguard switch, the reader's logins and the way back for anything hidden. `accounts`: null without the extension. */
export function SettingsMenu({ accounts }: { accounts: ExtensionStatus | null }) {
  const hidden = useHidden();
  const canAdd = useCanAddExtension();
  return (
    <>
      <button type="button" popoverTarget="settings-menu" aria-label="Settings" title="Settings" className={`grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
        <SettingsIcon className="size-5" />
      </button>
      <div id="settings-menu" popover="auto" className={`${SLIDE_DOWN} fixed inset-auto top-14 right-2 m-0 max-h-[70dvh] w-72 overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950 p-4 text-sm text-zinc-200 shadow-xl shadow-black/60`}>
        <h2 className="mb-3 text-base font-semibold text-white">Settings</h2>
        <SafeguardToggle />
        {accounts && <Accounts {...accounts} />}
        {canAdd && <AddFirst />}
        <h3 className="mt-3 mb-1 font-semibold text-zinc-300">Hidden</h3>
        {hidden.length === 0 && <p className="text-zinc-500">Nothing hidden.</p>}
        <ul>
          {hidden.map((key) => {
            const [platform, ...author] = key.split("/");
            const label = PLATFORM_LABEL[platform as Platform] ?? platform;
            return (
              <li key={key} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 truncate">{author.length ? `${author.join("/")} · ${label}` : label}</span>
                <button type="button" onClick={() => setHidden(key, false)} className={SMALL_BUTTON}>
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
