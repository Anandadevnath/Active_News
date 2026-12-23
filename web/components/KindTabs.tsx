"use client";

import { KINDS, type Kind } from "@/lib/types";

import { FOCUS } from "./platformStyle";

const LABEL: Record<Kind, string> = { video: "Videos", post: "Posts" };

/** Show only one kind of story; a second click shows everything again. */
export function KindTabs({ kind, onChange, className }: { kind: Kind | undefined; onChange: (kind: Kind | undefined) => void; className: string }) {
  return (
    <div role="group" aria-label="Story type" className={`shrink-0 gap-1 ${className}`}>
      {KINDS.map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={kind === k}
          onClick={() => onChange(kind === k ? undefined : k)}
          className={`cursor-pointer rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 aria-pressed:border-white aria-pressed:bg-white aria-pressed:text-ink ${FOCUS}`}
        >
          {LABEL[k]}
        </button>
      ))}
    </div>
  );
}
