"use client";

/* eslint-disable @next/next/no-img-element -- pictures come from many external hosts */
import { useEffect, useRef, useState } from "react";

import { getStory } from "@/lib/api";
import { isExtensionOnly } from "@/lib/extension";
import { compact, errorText, hostOf, isYoutubeId, safeUrl } from "@/lib/format";
import { closeStory, type OpenStory } from "@/lib/story";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { ChatIcon, ChevronLeftIcon, ExternalIcon, ShareIcon, ThumbUpIcon } from "@/components/icons";
import { AuthorName, PlatformAvatar, viewsText } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";
import { PlatformLogo } from "@/components/PlatformLogo";
import { Wordmark } from "@/components/Wordmark";
import { Avatar, Discussion, PILL, PILL_SHAPE, Paragraphs, type Load } from "./Comments";
import { UpNext } from "./UpNext";

const LONG_DESCRIPTION = 300; // characters before the description box folds behind "...more"
const PLAYER_WAIT_MS = 10_000; // an embed still not loaded by now gets a link beside it

function Media({ item }: { item: NewsItem }) {
  const [failed, setFailed] = useState(false); // the picture
  const [unplayable, setUnplayable] = useState(false); // the video file
  const [player, setPlayer] = useState<"loading" | "slow" | "loaded">("loading"); // the YouTube embed
  const poster = safeUrl(item.thumbnail);
  const original = safeUrl(item.url);
  const fallback = original && (
    <a href={original} target="_blank" rel="noopener noreferrer" className={`rounded font-medium text-zinc-100 underline underline-offset-4 ${FOCUS}`}>
      Open it on {PLATFORM_LABEL[item.platform]}
    </a>
  );
  const embed = item.video?.kind === "youtube" && isYoutubeId(item.video.id) ? item.video.id : null;
  useEffect(() => {
    if (!embed) return;
    const timer = setTimeout(() => setPlayer((p) => (p === "loaded" ? p : "slow")), PLAYER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [embed]);
  if (embed) {
    return (
      <>
        <iframe
          className="aspect-video w-full rounded-xl bg-black"
          src={`https://www.youtube-nocookie.com/embed/${embed}?autoplay=1&rel=0`}
          title={item.title}
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          onLoad={() => setPlayer("loaded")}
        />
        {player === "slow" && (
          <p role="status" className="mt-2 text-sm text-zinc-400">
            The player is slow to load. {fallback}
          </p>
        )}
      </>
    );
  }
  const file = item.video?.kind === "file" ? safeUrl(item.video.url) : undefined;
  if (file && !unplayable) return <video className="aspect-video w-full rounded-xl bg-black" src={file} poster={poster} controls autoPlay playsInline onError={() => setUnplayable(true)} />;
  return (
    <>
      {poster && !failed && <img src={poster} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="max-h-[70vh] w-full rounded-xl bg-black object-contain" />}
      {file && (
        <p role="status" className="mt-2 text-sm text-zinc-400">
          This video could not be played here. {fallback}
        </p>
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

/** A story inside Active News, laid out like a video page: the video, post or article, its discussion, and more to read. */
export function StoryView({ open }: { open: OpenStory }) {
  const [fetched, setFetched] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const [copied, setCopied] = useState(false);
  const back = useRef<HTMLButtonElement>(null);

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
      .catch((err: unknown) => !ctrl.signal.aborted && setFetched({ state: "failed", error: errorText(err) }));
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
  const age = useAge(item?.publishedAt);
  const platform = PLATFORM_LABEL[open.platform];
  const source = safeUrl(item?.discussionUrl ?? open.discussion) ?? safeUrl(open.url);
  const link = safeUrl(open.url);
  const linkHost = link !== source ? hostOf(link) : null;
  const sourceName = open.platform === "news" ? (hostOf(source) ?? platform) : platform;
  const text = story?.text ?? (item?.description || null);
  const meta = [item ? viewsText(item) : null, age, platform].filter(Boolean).join(" · ");
  const score = item?.metrics.score;
  const commentCount = item?.metrics.comments ?? story?.comments.length;

  const share = async () => {
    await navigator.clipboard.writeText(location.href).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={item?.title || `${platform} story`} className="fixed inset-0 z-40 animate-rise motion-reduce:animate-none overflow-y-auto overscroll-contain bg-ink">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-1 bg-ink/95 px-2 backdrop-blur-xl sm:px-4">
        <button ref={back} type="button" onClick={closeStory} aria-label="Back to the feed" className={`grid size-10 place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <ChevronLeftIcon className="size-6" />
        </button>
        <Wordmark onClick={closeStory} />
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
              <Discussion key={open.url} load={load} item={item} source={source} />
            </section>
          )}
        </article>

        <UpNext platform={open.platform} current={open.url} />
      </div>
    </div>
  );
}
