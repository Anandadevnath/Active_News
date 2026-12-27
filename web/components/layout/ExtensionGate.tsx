"use client";

import { useEffect, useRef } from "react";

import { hasExtension } from "@/lib/extension";

import { FOCUS } from "@/components/platformStyle";

// set on the site host (Vercel) once the extension has a store page; without it the popup gives the manual install steps
const INSTALL_URL = process.env.NEXT_PUBLIC_EXTENSION_URL;

const SKIPPED = "extension-gate-skipped";

/** Offers the Active News extension on desktop: it loads live X, Instagram, Facebook, Quora and Reddit with the reader's own logins. Skippable; asked once per session. */
export function ExtensionGate() {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    // the extension's content script marks <html> at document_start, before this runs
    // phones cannot run extensions, so they skip the offer
    const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    if (!phone && !hasExtension() && !sessionStorage.getItem(SKIPPED)) dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="extension-gate-title"
      onClose={() => sessionStorage.setItem(SKIPPED, "1")}
      className="m-auto w-[min(28rem,92vw)] rounded-2xl border border-white/10 bg-zinc-950 p-5 text-zinc-100 backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <h2 id="extension-gate-title" className="text-lg font-semibold text-white">
        Add the Active News extension
      </h2>
      <p className="mt-2 text-sm text-zinc-400">
        The other platforms work without it. The extension adds live X, Instagram, Facebook, Quora and Reddit, and your own YouTube, Threads and Twitch feeds, through your own logins, which never leave your browser.
      </p>
      {INSTALL_URL ? null : (
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-zinc-300">
          <li>
            Click <b>Download extension</b> below.
          </li>
          <li>
            Unzip <b>active-news-extension.zip</b> (right-click, Extract). You get a folder with <code>manifest.json</code> inside.
          </li>
          <li>
            Open <code>chrome://extensions</code> in a new tab (Brave: <code>brave://extensions</code>, Edge: <code>edge://extensions</code>).
          </li>
          <li>
            Turn on <b>Developer mode</b> (top right).
          </li>
          <li>
            Click <b>Load unpacked</b> and pick the unzipped <b>active-news-extension</b> folder.
          </li>
          <li>
            Come back here and click <b>I installed it</b>.
          </li>
        </ol>
      )}
      <p className="mt-3 text-sm text-zinc-500">Works on desktop Chrome, Edge and Brave.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={() => dialog.current?.close()} className={`rounded-full px-4 py-1.5 text-sm text-zinc-400 hover:bg-white/10 ${FOCUS}`}>
          Skip for now
        </button>
        <button type="button" onClick={() => location.reload()} className={`rounded-full px-4 py-1.5 text-sm text-zinc-300 hover:bg-white/10 ${FOCUS}`}>
          I installed it
        </button>
        {INSTALL_URL ? (
          <a href={INSTALL_URL} target="_blank" rel="noopener noreferrer" className={`rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
            Install extension
          </a>
        ) : (
          // built by `npm run pack:extension`; re-run it after changing extension/
          <a href="/active-news-extension.zip" download className={`rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-ink hover:bg-zinc-200 ${FOCUS}`}>
            Download extension
          </a>
        )}
      </div>
    </dialog>
  );
}
