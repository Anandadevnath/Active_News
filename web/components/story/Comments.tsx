"use client";

import { memo, useState } from "react";

import { compact } from "@/lib/format";
import { PLATFORM_LABEL, type Comment, type NewsItem, type Story } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { ChevronDownIcon, ThumbUpIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const COMMENTS_PAGE = 40; // top-level comments shown before "Show more"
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

/** A commenter's initial on a colour picked from their name, so the same name always looks the same. */
export function Avatar({ name, className }: { name: string; className: string }) {
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-medium text-white uppercase ${AVATAR_TINTS[hash % AVATAR_TINTS.length]} ${className}`}>
      {(name.replace(/^@/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}

function CommentNodeImpl({ comment, expanded }: { comment: Comment; expanded?: boolean }) {
  const [repliesOpen, setRepliesOpen] = useState(expanded ?? false);
  const age = useAge(comment.publishedAt);
  const name = comment.author || "Anonymous";
  const count = comment.replies.length;
  return (
    <li className="flex gap-3 pt-5">
      <Avatar name={name} className="size-10 text-base" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px]">
          <span className="font-medium text-zinc-100">{name}</span>
          {age && <span className="ml-1.5 text-zinc-400">{age}</span>}
        </p>
        <Paragraphs text={comment.text} className="mt-1 text-[15px] leading-snug text-zinc-100" />
        {comment.score ? (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-400">
            <ThumbUpIcon className="size-4" /> {compact(comment.score)}
          </p>
        ) : null}
        {count > 0 && (
          <button
            type="button"
            onClick={() => setRepliesOpen(!repliesOpen)}
            aria-expanded={repliesOpen}
            className={`-ml-3 mt-1 flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-sky-400 hover:bg-sky-400/15 ${FOCUS}`}
          >
            <ChevronDownIcon className={`size-5 transition-transform ${repliesOpen ? "rotate-180" : ""}`} />
            {count} {count === 1 ? "reply" : "replies"}
          </button>
        )}
        {repliesOpen && (
          <ul className="-mt-2">
            {comment.replies.map((r, i) => (
              <CommentNode key={i} comment={r} expanded={expanded} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

// memoised: the page above renders with every clock tick, a long discussion only where a time changed
const CommentNode = memo(CommentNodeImpl);

export function Discussion({ load, item, source }: { load: Load; item: NewsItem | null; source: string | undefined }) {
  const [shown, setShown] = useState(COMMENTS_PAGE);
  if (load.state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading the discussion" className="space-y-6 pt-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3">
            <div className="size-10 shrink-0 rounded-full bg-white/10 motion-safe:animate-pulse" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-40 rounded bg-white/10 motion-safe:animate-pulse" />
              <div className="h-3 w-full rounded bg-white/[0.06] motion-safe:animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  const story = load.state === "done" ? load.story : null;
  const note = load.state === "failed" ? `Could not load the discussion: ${load.error}` : story?.commentsError;
  const comments = story?.comments ?? [];
  if (!comments.length) {
    return (
      <p className="pt-4 text-sm text-zinc-400">
        {note ?? "No comments yet."}{" "}
        {note && source && (
          <a href={source} target="_blank" rel="noopener noreferrer" className="font-medium text-sky-400 underline-offset-4 hover:underline">
            Open it on {item ? PLATFORM_LABEL[item.platform] : "the platform"}
          </a>
        )}
      </p>
    );
  }
  return (
    <>
      <ul>
        {comments.slice(0, shown).map((c, i) => (
          <CommentNode key={i} comment={c} expanded={item?.platform === "reddit"} />
        ))}
      </ul>
      {shown < comments.length && (
        <button type="button" onClick={() => setShown(shown + COMMENTS_PAGE)} className={`${PILL} mt-6`}>
          Show more comments
        </button>
      )}
    </>
  );
}
