"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { hasExtension } from "@/lib/extension";
import { noSubscribe } from "@/lib/subscribe";

import { CloseIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

// set on the site host (Vercel) once the extension has a store page; without it the popup gives the manual install steps
const INSTALL_URL = process.env.NEXT_PUBLIC_EXTENSION_URL;

const SKIPPED = "extension-gate-skipped";

/** Desktop Chrome, Edge, Brave and other Chromium browsers: the ones that can load the extension. */
function canInstall(): boolean {
  const ua = (navigator as { userAgentData?: { mobile: boolean; brands: { brand: string }[] } }).userAgentData;
  return Boolean(ua && !ua.mobile && ua.brands.some((b) => b.brand === "Chromium"));
}

/** Whether the extension is missing from a browser that could load it. */
export const useCanAddExtension = () => useSyncExternalStore(noSubscribe, () => canInstall() && !hasExtension(), () => false);

const DIALOG_ID = "extension-gate";

/** Opens the install steps from anywhere on the page. */
export const askToAddExtension = () => (document.getElementById(DIALOG_ID) as HTMLDialogElement | null)?.showModal();

/** Browsers do not let a page link to their own pages, so a click copies the address to paste in a new tab. */
function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => undefined, // refused: the address is on screen to copy by hand
    );
  return (
    <button type="button" onClick={copy} title="Click to copy" className={`cursor-pointer rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[13px] text-sky-300 underline underline-offset-4 hover:bg-white/20 ${FOCUS}`}>
      {address}
      <span role="status" className="ml-1.5 font-sans text-xs text-zinc-400">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/**
 * Offers the Active News extension: it loads live X, Instagram, Facebook, Quora and Reddit with the reader's own logins.
 * A header button while it is missing, and a banner once stories are on screen (dismissed for the session); both open the install steps.
 */
export function ExtensionGate() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [offered, setOffered] = useState(false);
  const missing = useCanAddExtension();

  useEffect(() => {
    // the extension's content script marks <html> at document_start, before this runs
    if (!canInstall() || hasExtension() || sessionStorage.getItem(SKIPPED)) return;
    const main = document.querySelector("main");
    if (!main) return;
    const offer = () => {
      if (!main.querySelector("article")) return false;
      setOffered(true);
      return true;
    };
    if (offer()) return;
    const observer = new MutationObserver(() => offer() && observer.disconnect());
    observer.observe(main, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const dismiss = () => {
    sessionStorage.setItem(SKIPPED, "1");
    setOffered(false);
  };

  if (!missing) return null;
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className={`hidden shrink-0 cursor-pointer rounded-full border border-white/15 px-3 py-1 text-xs font-medium whitespace-nowrap text-zinc-200 hover:bg-white/10 sm:block ${FOCUS}`}>
        Add extension
      </button>
      {offered && <aside aria-label="Browser extension" className="fixed right-4 bottom-4 z-20 flex max-w-[min(28rem,calc(100vw-2rem))] animate-rise items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950 py-2 pr-2 pl-4 text-sm text-zinc-300 shadow-xl shadow-black/60 motion-reduce:animate-none">
        <p>Add the extension for live X, Instagram, Facebook, Quora and Reddit.</p>
        <button type="button" onClick={() => dialog.current?.showModal()} className={`shrink-0 rounded-full bg-white px-4 py-1.5 font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
          Add
        </button>
        <button type="button" onClick={dismiss} aria-label="Dismiss" className={`grid size-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <CloseIcon className="size-4" />
        </button>
      </aside>}
      <dialog
        ref={dialog}
        id={DIALOG_ID}
        aria-labelledby="extension-gate-title"
        onClose={dismiss}
        className="m-auto w-[min(32rem,92vw)] rounded-2xl border border-white/10 bg-zinc-950 p-6 text-zinc-100 backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="extension-gate-title" className="text-xl font-semibold text-white">
            Add the Active News extension
          </h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className={`-mt-1 -mr-2 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
            <CloseIcon className="size-4" />
          </button>
        </div>

        <h3 className="mt-4 text-sm font-semibold text-white">Why add it?</h3>
        <p className="mt-1 text-[15px] leading-relaxed text-zinc-300">
          The extension uses your own logged-in session to fetch your feeds and bring the content here. It is safe, there is no malware and nothing malicious. Your logins stay in your browser.
        </p>

        {INSTALL_URL ? null : (
          <>
            <h3 className="mt-5 text-sm font-semibold text-white">How to add it</h3>
            <ol className="mt-3 space-y-3 text-[15px] leading-relaxed text-zinc-300 [counter-reset:step] [&_b]:font-semibold [&_b]:text-white [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[13px] [&>li]:relative [&>li]:pl-9 [&>li]:[counter-increment:step] [&>li]:before:absolute [&>li]:before:top-0 [&>li]:before:left-0 [&>li]:before:grid [&>li]:before:size-6 [&>li]:before:place-items-center [&>li]:before:rounded-full [&>li]:before:bg-white/10 [&>li]:before:text-xs [&>li]:before:font-semibold [&>li]:before:text-white [&>li]:before:content-[counter(step)]">
              <li>
                Click <b>Download extension</b> below.
              </li>
              <li>
                Unzip <b>active-news-extension.zip</b> (right-click, then Extract).
              </li>
              <li>
                Copy <CopyAddress address="chrome://extensions" /> and paste it in a new tab.
              </li>
              <li>
                Turn on <b>Developer mode</b> (top right).
              </li>
              <li>
                Click <b>Load unpacked</b> and pick the unzipped folder (it has <code>manifest.json</code> inside).
              </li>
              <li>
                Come back here and click <b>I installed it</b>.
              </li>
            </ol>
          </>
        )}

        <div className="mt-6 flex flex-col gap-2 sm:flex-row-reverse">
          {INSTALL_URL ? (
            <a autoFocus href={INSTALL_URL} target="_blank" rel="noopener noreferrer" className={`rounded-full bg-white px-5 py-2.5 text-center text-sm font-semibold text-ink hover:bg-zinc-200 sm:flex-1 ${FOCUS}`}>
              Install extension
            </a>
          ) : (
            // built by `npm run pack:extension`; re-run it after changing extension/
            <a autoFocus href="/active-news-extension.zip" download className={`rounded-full bg-white px-5 py-2.5 text-center text-sm font-semibold text-ink hover:bg-zinc-200 sm:flex-1 ${FOCUS}`}>
              Download extension
            </a>
          )}
          <button type="button" onClick={() => location.reload()} className={`cursor-pointer rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-zinc-200 hover:bg-white/10 sm:flex-1 ${FOCUS}`}>
            I installed it
          </button>
        </div>
        <p className="mt-3 text-center text-xs text-zinc-500">Works on desktop Chrome, Edge and Brave.</p>
      </dialog>
    </>
  );
}
