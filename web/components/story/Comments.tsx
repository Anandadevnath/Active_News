"use client";

import type { Story } from "@/lib/types";

import { FOCUS } from "@/components/platformStyle";

export const PILL_SHAPE = `flex h-9 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors ${FOCUS}`;
export const PILL = `${PILL_SHAPE} bg-white/10 text-zinc-100 hover:bg-white/20`;
const AVATAR_TINTS = ["bg-sky-700", "bg-emerald-700", "bg-violet-700", "bg-rose-700", "bg-amber-700", "bg-teal-700", "bg-fuchsia-700", "bg-indigo-700"];

export type Load = { state: "loading" } | { state: "done"; story: Story } | { state: "failed"; error: string };

// links, #tags and @names, in any script; a link's closing punctuation stays outside it
const MARKED = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'”’।]|(?<![\p{L}\p{N}_/@#.])[#@][\p{L}\p{M}\p{N}_]+)/u;

/** The text with those in the platforms' link colour; only a web address is a link. */
const marked = (text: string) =>
  // split() with one group puts the matches at the odd places
  text.split(MARKED).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : part.startsWith("http") ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className={`rounded text-sky-400 underline-offset-4 hover:underline ${FOCUS}`}>
        {part}
      </a>
    ) : (
      <span key={i} className="text-sky-400">
        {part}
      </span>
    ),
  );

/** Blank-line separated text as paragraphs; single line breaks stay inside a paragraph. */
export function Paragraphs({ text, className }: { text: string; className: string }) {
  return (
    <div className={`space-y-3 [overflow-wrap:anywhere] ${className}`}>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="whitespace-pre-line">
          {marked(p)}
        </p>
      ))}
    </div>
  );
}

/** A name's initial on a colour picked from their name, so the same name always looks the same. */
export function Avatar({ name, className }: { name: string; className: string }) {
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-medium text-white uppercase ${AVATAR_TINTS[hash % AVATAR_TINTS.length]} ${className}`}>
      {(name.replace(/^@/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}
