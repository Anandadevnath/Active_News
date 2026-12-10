"use client";

/* eslint-disable @next/next/no-img-element -- pictures come from many external hosts */
import { useEffect, useRef, useState } from "react";

import { getStory } from "@/lib/api";
import { compact, isYoutubeId, safeUrl, timeAgo } from "@/lib/format";
import { closeStory, type OpenStory } from "@/lib/story";
import { PLATFORM_LABEL, type Comment, type NewsItem, type Story } from "@/lib/types";
import { useNow } from "@/lib/useNow";

import { ChatIcon, ChevronLeftIcon, ExternalIcon } from "./icons";
import { metricsText, PlatformAvatar } from "./NewsCard";
import { ACCENT, FOCUS } from "./platformStyle";
import { PlatformLogo } from "./PlatformLogo";

const COMMENTS_PAGE = 40; // top-level comments shown before "Show more"

type Load = { state: "loading" } | { state: "done"; story: Story } | { state: "failed"; error: string };

const hostOf = (url: string | undefined) => (url ? new URL(url).hostname.replace(/^www\./, "") : null);

/** Blank-line separated text as paragraphs; single line breaks stay inside a paragraph. */
function Paragraphs({ text, className }: { text: string; className: string }) {
  return (
    <div className={`space-y-4 [overflow-wrap:anywhere] ${className}`}>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="whitespace-pre-line">
          {p}
        </p>
      ))}
    </div>
  );
}

function Media({ item }: { item: NewsItem }) {
  const [failed, setFailed] = useState(false);
  const poster = safeUrl(item.thumbnail);
  if (item.video?.kind === "youtube" && isYoutubeId(item.video.id)) {
    return (
      <iframe
        className="aspect-video w-full rounded-xl bg-black ring-1 ring-white/10"
        src={`https://www.youtube-nocookie.com/embed/${item.video.id}?autoplay=1&rel=0`}
        title={item.title}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    );
  }
  const file = item.video?.kind === "file" ? safeUrl(item.video.url) : undefined;
  if (file) return <video className="max-h-[75vh] w-full rounded-xl bg-black ring-1 ring-white/10" src={file} poster={poster} controls autoPlay playsInline />;
  if (!poster || failed) return null;
  return <img src={poster} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="max-h-[75vh] w-full rounded-xl bg-white/[0.04] object-contain ring-1 ring-white/10" />;
}

function CommentNode({ comment, now }: { comment: Comment; now: number | null }) {
  const [open, setOpen] = useState(true);
  const age = timeAgo(comment.publishedAt, now);
  return (
    <li className="pt-4">
      <div className="flex items-center gap-2 text-[13px] text-zinc-400">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? "Collapse this thread" : "Expand this thread"}
          className={`grid size-5 place-items-center rounded font-mono text-xs text-zinc-500 hover:bg-white/10 hover:text-white ${FOCUS}`}
        >
          {open ? "−" : "+"}
        </button>
        <span className="truncate font-medium text-zinc-200">{comment.author || "Anonymous"}</span>
        {comment.score ? <span>· {compact(comment.score)} points</span> : null}
        {age && <span>· {age}</span>}
        {!open && comment.replies.length > 0 && <span>· {comment.replies.length} more</span>}
      </div>
      {open && (
        <>
          <Paragraphs text={comment.text} className="mt-1 ml-7 text-[15px] leading-relaxed text-zinc-200" />
          {comment.replies.length > 0 && (
            <ul className="mt-1 ml-[9px] border-l border-white/10 pl-4">
              {comment.replies.map((r, i) => (
                <CommentNode key={i} comment={r} now={now} />
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

function Discussion({ load, item, source, now }: { load: Load; item: NewsItem | null; source: string | undefined; now: number | null }) {
  const [shown, setShown] = useState(COMMENTS_PAGE);
  if (load.state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading the discussion" className="space-y-5 pt-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-2">
            <div className="h-3 w-40 rounded bg-white/10 motion-safe:animate-pulse" />
            <div className="h-3 w-full rounded bg-white/[0.06] motion-safe:animate-pulse" />
            <div className="h-3 w-2/3 rounded bg-white/[0.06] motion-safe:animate-pulse" />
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
          <a href={source} target="_blank" rel="noopener noreferrer" className="text-sky-300 underline-offset-4 hover:underline">
            Open it on {item ? PLATFORM_LABEL[item.platform] : "the platform"}
          </a>
        )}
      </p>
    );
  }
  return (
    <>
      <ul className="-mt-2">
        {comments.slice(0, shown).map((c, i) => (
          <CommentNode key={i} comment={c} now={now} />
        ))}
      </ul>
      {shown < comments.length && (
        <button type="button" onClick={() => setShown(shown + COMMENTS_PAGE)} className={`mt-6 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-white/10 ${FOCUS}`}>
          Show more comments
        </button>
      )}
    </>
  );
}

/** A story inside Active News: the video, post or article, then its discussion, with the original one click away. */
export function StoryView({ open }: { open: OpenStory }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const back = useRef<HTMLButtonElement>(null);
  const now = useNow();

  useEffect(() => {
    const ctrl = new AbortController();
    getStory(open.platform, open.url, open.discussion, ctrl.signal)
      .then((story) => setLoad({ state: "done", story }))
      .catch((err: unknown) => !ctrl.signal.aborted && setLoad({ state: "failed", error: err instanceof Error ? err.message : String(err) }));
    return () => ctrl.abort();
  }, [open.platform, open.url, open.discussion]);

  useEffect(() => {
    back.current?.focus();
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden"; // the feed underneath keeps its scroll position
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeStory();
    addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = before;
      removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    // the card's comment button opens the story at its discussion
    if (load.state !== "loading" && location.hash === "#comments") document.getElementById("comments")?.scrollIntoView();
  }, [load.state]);

  const item = open.item ?? (load.state === "done" ? load.story.item : null);
  const story = load.state === "done" ? load.story : null;
  const platform = PLATFORM_LABEL[open.platform];
  const source = safeUrl(item?.discussionUrl ?? open.discussion) ?? safeUrl(open.url); // the post on its platform
  const link = safeUrl(open.url); // what the post links to: an article, a video, a picture
  const linkHost = link !== source ? hostOf(link) : null;
  const isVideo = item?.video?.kind === "youtube";
  const text = story?.text ?? (item?.description || null);
  const age = item ? timeAgo(item.publishedAt, now) : null;
  const metrics = item ? metricsText(item) : "";
  const commentCount = item?.metrics.comments;

  return (
    <div role="dialog" aria-modal="true" aria-label={item?.title || `${platform} story`} className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-ink">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-white/10 bg-ink/90 px-2 backdrop-blur-xl sm:px-4">
        <button ref={back} type="button" onClick={closeStory} className={`flex h-10 items-center gap-1 rounded-full pr-4 pl-2 text-sm font-medium text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <ChevronLeftIcon className="size-5" /> Back
        </button>
        <span className="ml-auto" />
        {source && (
          <a
            href={source}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open this on ${platform}`}
            className={`flex h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 ${FOCUS}`}
          >
            <PlatformLogo platform={open.platform} className="size-4" />
            <span>
              Open on {open.platform === "news" && linkHost === null ? (hostOf(source) ?? platform) : platform}
            </span>
            <ExternalIcon className="size-4" />
          </a>
        )}
      </div>

      <article className={`mx-auto px-4 pt-6 pb-24 sm:px-6 ${isVideo ? "max-w-5xl" : "max-w-3xl"}`}>
        {item && <Media item={item} />}

        <h1 className={`font-serif font-semibold tracking-tight text-zinc-50 [overflow-wrap:anywhere] ${isVideo ? "mt-4 text-2xl" : "mt-6 text-3xl leading-tight sm:text-4xl"}`}>
          {item?.title || (load.state === "loading" ? "Loading…" : `A story from ${platform}`)}
        </h1>

        <div className="mt-4 flex items-center gap-3">
          {item && <PlatformAvatar item={item} className="size-10" />}
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium text-zinc-100">{item?.author || hostOf(link) || platform}</p>
            <p className="truncate text-zinc-400">
              <span className={`font-medium ${ACCENT[open.platform].text}`}>{platform}</span>
              {metrics && ` · ${metrics}`}
              {age && ` · ${age}`}
            </p>
          </div>
        </div>

        {text && (
          <Paragraphs
            text={text}
            className={isVideo ? "mt-4 rounded-xl bg-white/[0.06] p-4 text-sm leading-relaxed text-zinc-200" : "mt-6 font-serif text-[19px] leading-[1.7] text-zinc-200"}
          />
        )}

        {story?.article && (
          <section aria-label="Article" className="mt-8 border-t border-white/10 pt-6">
            {linkHost && <p className="mb-4 text-xs font-semibold tracking-wide text-zinc-500 uppercase">From {linkHost}</p>}
            <div className="space-y-5 font-serif text-[19px] leading-[1.7] text-zinc-200 [overflow-wrap:anywhere]">
              {story.article.map((p, i) =>
                p.startsWith("## ") ? (
                  <h2 key={i} className="pt-2 font-sans text-xl font-semibold text-zinc-50">
                    {p.slice(3)}
                  </h2>
                ) : (
                  <p key={i}>{p}</p>
                ),
              )}
            </div>
          </section>
        )}

        {/* where the post points, when the article itself could not be shown here */}
        {linkHost && !isVideo && !story?.article && load.state !== "loading" && (
          <a href={link} target="_blank" rel="noopener noreferrer" className={`mt-6 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-zinc-300 hover:bg-white/[0.08] ${FOCUS}`}>
            <ExternalIcon className="size-4 shrink-0" />
            <span className="truncate">
              Linked page: <span className="font-medium text-zinc-100">{linkHost}</span>
            </span>
          </a>
        )}

        {open.platform !== "news" && ( // news sites have no comments
        <section id="comments" aria-labelledby="comments-heading" className="mt-10 border-t border-white/10 pt-6">
          <h2 id="comments-heading" className="flex items-center gap-2 text-lg font-semibold text-zinc-50">
            <ChatIcon className="size-5 text-zinc-400" />
            Discussion
            {commentCount ? <span className="font-normal text-zinc-400">· {compact(commentCount)}</span> : null}
          </h2>
          <Discussion key={open.url} load={load} item={item} source={source} now={now} />
        </section>
        )}
      </article>
    </div>
  );
}
