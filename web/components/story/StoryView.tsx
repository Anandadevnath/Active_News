"use client";

/* eslint-disable @next/next/no-img-element -- pictures come from many external hosts */
import { useEffect, useRef, useState } from "react";

import { getFeed, getStory, newSeed } from "@/lib/api";
import { alreadyRead, isExtensionOnly } from "@/lib/extension";
import { compact, isYoutubeId, safeUrl, timeAgo } from "@/lib/format";
import { closeStory, openStory, storyHref, type OpenStory } from "@/lib/story";
import { PLATFORM_LABEL, type Comment, type Filter, type NewsItem, type Platform, type Story } from "@/lib/types";
import { useNow } from "@/lib/useNow";

import { ChatIcon, ChevronDownIcon, ChevronLeftIcon, ExternalIcon, LogoMark, ShareIcon, ThumbUpIcon } from "@/components/icons";
import { AuthorName, metricsText, PlatformAvatar, viewsText } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";
import { PlatformLogo } from "@/components/PlatformLogo";
import { VideoBadge } from "@/components/VideoPlayer";

const COMMENTS_PAGE = 40; // top-level comments shown before "Show more"
const UP_NEXT = 20;
const LONG_DESCRIPTION = 300; // characters before the description box folds behind "...more"
const PILL_SHAPE = `flex h-9 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors ${FOCUS}`;
const PILL = `${PILL_SHAPE} bg-white/10 text-zinc-100 hover:bg-white/20`;
const AVATAR_TINTS = ["bg-sky-700", "bg-emerald-700", "bg-violet-700", "bg-rose-700", "bg-amber-700", "bg-teal-700", "bg-fuchsia-700", "bg-indigo-700"];

type Load = { state: "loading" } | { state: "done"; story: Story } | { state: "failed"; error: string };

const hostOf = (url: string | undefined) => (url ? new URL(url).hostname.replace(/^www\./, "") : null);

/** Blank-line separated text as paragraphs; single line breaks stay inside a paragraph. */
function Paragraphs({ text, className }: { text: string; className: string }) {
  return (
    <div className={`space-y-3 [overflow-wrap:anywhere] ${className}`}>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="whitespace-pre-line">
          {p}
        </p>
      ))}
    </div>
  );
}

/** A commenter's initial on a colour picked from their name, so the same name always looks the same. */
function Avatar({ name, className }: { name: string; className: string }) {
  const hash = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-medium text-white uppercase ${AVATAR_TINTS[hash % AVATAR_TINTS.length]} ${className}`}>
      {(name.replace(/^@/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}

function Media({ item }: { item: NewsItem }) {
  const [failed, setFailed] = useState(false); // the picture
  const [unplayable, setUnplayable] = useState(false); // the video file
  const poster = safeUrl(item.thumbnail);
  if (item.video?.kind === "youtube" && isYoutubeId(item.video.id)) {
    return (
      <iframe
        className="aspect-video w-full rounded-xl bg-black"
        src={`https://www.youtube-nocookie.com/embed/${item.video.id}?autoplay=1&rel=0`}
        title={item.title}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    );
  }
  const file = item.video?.kind === "file" ? safeUrl(item.video.url) : undefined;
  if (file && !unplayable) return <video className="aspect-video w-full rounded-xl bg-black" src={file} poster={poster} controls autoPlay playsInline onError={() => setUnplayable(true)} />;
  return (
    <>
      {poster && !failed && <img src={poster} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="max-h-[70vh] w-full rounded-xl bg-black object-contain" />}
      {file && (
        <p role="status" className="mt-2 text-sm text-zinc-400">
          This video could not be played here. Open it on {PLATFORM_LABEL[item.platform]} instead.
        </p>
      )}
    </>
  );
}

function CommentNode({ comment, now }: { comment: Comment; now: number | null }) {
  const [repliesOpen, setRepliesOpen] = useState(false);
  const age = timeAgo(comment.publishedAt, now);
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
              <CommentNode key={i} comment={r} now={now} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

function Discussion({ load, item, source, now }: { load: Load; item: NewsItem | null; source: string | undefined; now: number | null }) {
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
          <CommentNode key={i} comment={c} now={now} />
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

/** Post and video details in a grey box that folds long text behind "...more", like YouTube's description. */
function Description({ meta, text, open, onToggle }: { meta: string; text: string | null; open: boolean; onToggle: () => void }) {
  const long = (text?.length ?? 0) > LONG_DESCRIPTION || (text?.split("\n").length ?? 0) > 5;
  return (
    <div className="mt-3 rounded-xl bg-white/10 p-3 text-sm text-zinc-100">
      {meta && <p className="font-medium">{meta}</p>}
      {text && (
        <div className={!open && long ? "line-clamp-4" : undefined}>
          <Paragraphs text={text} className="mt-1 leading-relaxed" />
        </div>
      )}
      {long && (
        <button type="button" onClick={onToggle} className={`mt-1 rounded font-medium text-zinc-100 hover:underline ${FOCUS}`}>
          {open ? "Show less" : "...more"}
        </button>
      )}
    </div>
  );
}

function UpNextCard({ item, now }: { item: NewsItem; now: number | null }) {
  const [failed, setFailed] = useState(false);
  const thumb = failed ? undefined : safeUrl(item.thumbnail);
  const meta = [metricsText(item).split(" · ")[0], timeAgo(item.publishedAt, now)].filter(Boolean).join(" · ");
  return (
    <li>
      <a href={storyHref(item)} onClick={(e) => openStory(item, e)} className={`group flex gap-2 rounded-lg ${FOCUS}`}>
        <span className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-white/[0.06]">
          {thumb ? (
            <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
          ) : (
            <span className={`grid size-full place-items-center ${ACCENT[item.platform].tint}`}>
              <PlatformAvatar item={item} className="size-9" />
            </span>
          )}
          <VideoBadge item={item} />
        </span>
        <span className="min-w-0 py-0.5">
          <span className="line-clamp-2 text-sm leading-snug font-medium text-zinc-100 [overflow-wrap:anywhere]">{item.title}</span>
          <span className="mt-1 block text-xs text-zinc-400">
            <AuthorName name={item.author || PLATFORM_LABEL[item.platform]} verified={item.verified} />
          </span>
          <span className="block truncate text-xs text-zinc-400">
            <span className={ACCENT[item.platform].text}>{PLATFORM_LABEL[item.platform]}</span>
            {meta && ` · ${meta}`}
          </span>
        </span>
      </a>
    </li>
  );
}

/** More stories beside the one being read: from the same platform, or from everywhere. */
function UpNext({ platform, current, now }: { platform: Platform; current: string; now: number | null }) {
  // the server has no posts of a platform read with the reader's own login: only those this page already read
  const own = isExtensionOnly(platform) ? alreadyRead(platform, current) : null;
  const [filter, setFilter] = useState<Filter>(own?.length === 0 ? "all" : platform);
  const [items, setItems] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    (isExtensionOnly(filter) ? Promise.resolve(alreadyRead(filter, current)) : getFeed(filter, 0, UP_NEXT + 1, newSeed(), "hot", ctrl.signal).then((page) => page.items))
      .then((found) => setItems(found.filter((i) => i.url !== current).slice(0, UP_NEXT)))
      .catch(() => !ctrl.signal.aborted && setItems([]));
    return () => ctrl.abort();
  }, [filter, current]);

  const chip = (value: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === value}
      onClick={() => {
        setItems(null);
        setFilter(value);
      }}
      className={`h-8 shrink-0 rounded-lg px-3 text-sm font-medium transition-colors ${filter === value ? "bg-white text-black" : "bg-white/10 text-zinc-100 hover:bg-white/20"} ${FOCUS}`}
    >
      {label}
    </button>
  );

  return (
    <aside aria-label="Up next" className="min-w-0">
      <div className="mb-3 flex gap-2">
        {own?.length !== 0 && chip(platform, `From ${PLATFORM_LABEL[platform]}`)}
        {chip("all", "All")}
      </div>
      {items === null ? (
        <ul aria-busy="true" className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex gap-2">
              <div className="aspect-video w-40 shrink-0 rounded-lg bg-white/[0.06] motion-safe:animate-pulse" />
              <div className="flex-1 space-y-2 py-1">
                <div className="h-3 w-full rounded bg-white/10" />
                <div className="h-3 w-2/3 rounded bg-white/[0.06]" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => (
            <UpNextCard key={i.id} item={i} now={now} />
          ))}
        </ul>
      )}
    </aside>
  );
}

/** A story inside Active News, laid out like a video page: the video, post or article, its discussion, and more to read. */
export function StoryView({ open }: { open: OpenStory }) {
  const [fetched, setFetched] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const [copied, setCopied] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const now = useNow();

  // A post read with the reader's own login can be private: the server learns its link only when it links to an article
  const own = open.item;
  const linksOut = Boolean(own && own.discussionUrl && own.url !== own.discussionUrl && !own.video);
  const local = isExtensionOnly(open.platform) && !linksOut;
  const load: Load = local
    ? { state: "done", story: { item: own, text: null, article: null, comments: [], commentsError: `Replies on ${PLATFORM_LABEL[open.platform]} need a signed-in account, so they open there.` } }
    : fetched;

  useEffect(() => {
    if (local) return;
    const ctrl = new AbortController();
    getStory(open.platform, open.url, open.discussion, ctrl.signal)
      .then((story) => setFetched({ state: "done", story }))
      .catch((err: unknown) => !ctrl.signal.aborted && setFetched({ state: "failed", error: err instanceof Error ? err.message : String(err) }));
    return () => ctrl.abort();
  }, [local, open.platform, open.url, open.discussion]);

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
  const source = safeUrl(item?.discussionUrl ?? open.discussion) ?? safeUrl(open.url);
  const link = safeUrl(open.url);
  const linkHost = link !== source ? hostOf(link) : null;
  const sourceName = open.platform === "news" ? (hostOf(source) ?? platform) : platform;
  const text = story?.text ?? (item?.description || null);
  const meta = [item ? viewsText(item) : null, item ? timeAgo(item.publishedAt, now) : null, platform].filter(Boolean).join(" · ");
  const score = item?.metrics.score;
  const commentCount = item?.metrics.comments ?? story?.comments.length;

  const share = async () => {
    await navigator.clipboard.writeText(location.href).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={item?.title || `${platform} story`} className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-ink">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-1 bg-ink/95 px-2 backdrop-blur-xl sm:px-4">
        <button ref={back} type="button" onClick={closeStory} aria-label="Back to the feed" className={`grid size-10 place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <ChevronLeftIcon className="size-6" />
        </button>
        <button type="button" onClick={closeStory} aria-label="Active News home" className={`flex items-center gap-2 rounded-md px-1 py-1 ${FOCUS}`}>
          <LogoMark className="size-7" />
          <span className="hidden font-serif text-xl font-bold tracking-tight text-white sm:inline">Active News</span>
        </button>
      </div>

      <div className="mx-auto grid max-w-[1720px] gap-6 px-4 pt-2 pb-24 sm:px-6 lg:grid-cols-[minmax(0,1fr)_402px]">
        <article className="min-w-0">
          {item && <Media item={item} />}

          <h1 className="mt-3 text-xl leading-snug font-semibold text-zinc-50 [overflow-wrap:anywhere] sm:text-[22px]">
            {item?.title || (load.state === "loading" ? "Loading…" : `A story from ${platform}`)}
          </h1>

          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 items-center gap-3">
              {item ? <PlatformAvatar item={item} className="size-10" /> : <Avatar name={platform} className="size-10" />}
              <div className="min-w-0">
                <p className="font-medium text-zinc-100">
                  <AuthorName name={item?.author || (open.platform !== "youtube" && hostOf(link)) || platform} verified={item?.verified} />
                </p>
                <p className={`truncate text-xs ${ACCENT[open.platform].text}`}>{platform}</p>
              </div>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {score ? (
                <span className={`${PILL_SHAPE} bg-white/10 text-zinc-100`} title="Points on the platform">
                  <ThumbUpIcon className="size-5" /> {compact(score)}
                </span>
              ) : null}
              {open.platform !== "news" && (
                <a href="#comments" className={PILL}>
                  <ChatIcon className="size-5" /> {commentCount ? compact(commentCount) : "Comments"}
                </a>
              )}
              <button type="button" onClick={() => void share()} className={PILL}>
                <ShareIcon className="size-5" /> {copied ? "Link copied" : "Share"}
              </button>
              {source && (
                <a href={source} target="_blank" rel="noopener noreferrer" title={`Open this on ${sourceName}`} className={`${PILL_SHAPE} bg-white text-black hover:bg-zinc-200`}>
                  <PlatformLogo platform={open.platform} className="size-4" />
                  Open on {sourceName}
                  <ExternalIcon className="size-4" />
                </a>
              )}
            </div>
          </div>

          <Description meta={meta} text={text} open={more} onToggle={() => setMore(!more)} />

          {story?.article && (
            <section aria-label="Article" className="mt-8 max-w-[72ch]">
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
          {linkHost && item?.video?.kind !== "youtube" && !story?.article && load.state !== "loading" && (
            <a href={link} target="_blank" rel="noopener noreferrer" className={`mt-4 flex items-center gap-3 rounded-xl bg-white/[0.06] px-4 py-3 text-sm text-zinc-300 hover:bg-white/10 ${FOCUS}`}>
              <ExternalIcon className="size-4 shrink-0" />
              <span className="truncate">
                Linked page: <span className="font-medium text-zinc-100">{linkHost}</span>
              </span>
            </a>
          )}

          {open.platform !== "news" && ( // news sites have no comments
            <section id="comments" aria-labelledby="comments-heading" className="mt-6 scroll-mt-16">
              <h2 id="comments-heading" className="text-xl font-bold text-zinc-50">
                {commentCount ? `${compact(commentCount)} ${open.platform === "4chan" ? "Replies" : "Comments"}` : "Comments"}
              </h2>
              <Discussion key={open.url} load={load} item={item} source={source} now={now} />
            </section>
          )}
        </article>

        <UpNext platform={open.platform} current={open.url} now={now} />
      </div>
    </div>
  );
}
