"use client";

/* eslint-disable @next/next/no-img-element -- pictures come from many external hosts */
import { EXTENSION_REPLIES } from "@/lib/extension";
import { useEffect, useState, type ReactNode } from "react";

import { compact, hostOf, isYoutubeId, safeUrl } from "@/lib/format";
import { PLATFORM_LABEL, type NewsItem, type Platform, type Story } from "@/lib/types";

import { ChatIcon, ExternalIcon, ShareIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";
import { PlatformLogo } from "@/components/PlatformLogo";
import { Discussion, PILL_SHAPE, type Load } from "./Comments";

const PLAYER_WAIT_MS = 10_000; // an embed still not loaded by now gets a link beside it

/** What every layout is drawn from. */
export interface LayoutProps {
  platform: Platform;
  url: string;
  item: NewsItem | null; // null while a shared link loads, or when the story left the pool
  load: Load;
  story: Story | null;
  source: string | undefined; // the story on its own platform
  aside?: ReactNode; // other stories, for a layout that has its own place for them
}

/** The video or picture. `natural` keeps a file video's own shape, so a portrait clip is not boxed in. */
export function Media({ item, natural, className = "rounded-xl", images }: { item: NewsItem; natural?: boolean; className?: string; images?: string[] }) {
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
  const many = item.video ? [] : (images ?? []).map(safeUrl).filter((u) => u !== undefined);
  if (many.length > 1) {
    return (
      <div className={`grid grid-cols-2 gap-0.5 overflow-hidden ${className}`}>
        {many.map((src, i) => (
          <a key={src} href={src} target="_blank" rel="noopener noreferrer" className={i === 0 && many.length % 2 === 1 ? "col-span-2" : ""}>
            <img src={src} alt={`Picture ${i + 1} of ${many.length}`} referrerPolicy="no-referrer" loading="lazy" className="aspect-4/3 size-full bg-white/[0.06] object-cover" />
          </a>
        ))}
      </div>
    );
  }
  if (embed) {
    return (
      <>
        <iframe
          className={`aspect-video w-full bg-black ${className}`}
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
  if (file && !unplayable) return <video className={`w-full bg-black ${natural ? "max-h-[75vh]" : "aspect-video"} ${className}`} src={file} poster={poster} controls autoPlay playsInline onError={() => setUnplayable(true)} />;
  return (
    <>
      {poster && !failed && <img src={poster} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`max-h-[70vh] w-full bg-black object-contain ${className}`} />}
      {file && (
        <p role="status" className="mt-2 text-sm text-zinc-400">
          This video could not be played here. {fallback}
        </p>
      )}
    </>
  );
}

export const sourceName = (platform: Platform, source: string | undefined) => (platform === "news" ? (hostOf(source) ?? PLATFORM_LABEL[platform]) : PLATFORM_LABEL[platform]);

/** A link to the story's own platform, where liking and commenting happen. */
export function OpenOn({ platform, source }: LayoutProps) {
  if (!source) return null;
  return (
    <a href={source} target="_blank" rel="noopener noreferrer" title={`Open this on ${sourceName(platform, source)}`} className={`${PILL_SHAPE} bg-white text-black hover:bg-zinc-200`}>
      <PlatformLogo platform={platform} className="size-4" />
      Open on {sourceName(platform, source)}
      <ExternalIcon className="size-4" />
    </a>
  );
}

export function Share({ className }: { className: string }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    await navigator.clipboard.writeText(location.href).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button type="button" onClick={() => void share()} className={className}>
      <ShareIcon className="size-5" /> {copied ? "Link copied" : "Share"}
    </button>
  );
}

/** Where the post points, when the article itself could not be shown here. */
export function LinkedPage({ url, item, load, story }: LayoutProps) {
  const link = safeUrl(url);
  const host = link && hostOf(link);
  const own = !item?.discussionUrl || item.url === item.discussionUrl;
  if (!host || own || item?.video?.kind === "youtube" || story?.article || load.state === "loading") return null;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className={`mt-4 flex items-center gap-3 rounded-xl bg-white/[0.06] px-4 py-3 text-sm text-zinc-300 hover:bg-white/10 ${FOCUS}`}>
      <ExternalIcon className="size-4 shrink-0" />
      <span className="truncate">
        Linked page: <span className="font-medium text-zinc-100">{host}</span>
      </span>
    </a>
  );
}

/** The linked article's own paragraphs ("## " headings, "• " list items). */
export function ArticleBody({ url, story }: LayoutProps) {
  if (!story?.article) return null;
  const host = hostOf(safeUrl(url));
  return (
    <section aria-label="Article" className="mt-6 max-w-[72ch]">
      {host && <p className="mb-4 text-xs font-semibold tracking-wide text-zinc-500 uppercase">From {host}</p>}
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
  );
}

/** The replies, read only, with the way to the platform for writing one. */
export function Comments({ platform, url, item, load, story, source }: LayoutProps) {
  if (["news", "trends", "instagram", "facebook"].includes(platform)) return null; // no discussion there, or the counts alone are shown
  const count = item?.metrics.comments ?? story?.comments.length;
  const word = platform === "4chan" ? "Replies" : "Comments";
  // the extension reads only the first of these: say so instead of looking complete
  const read = EXTENSION_REPLIES.has(platform) ? (story?.comments ?? []).reduce(function sum(n: number, c): number { return c.replies.reduce(sum, n + 1); }, 0) : 0;
  return (
    <section id="comments" aria-labelledby="comments-heading" className="mt-6 scroll-mt-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="comments-heading" className="text-xl font-bold text-zinc-50">
          {count ? `${compact(count)} ${word}` : word}
        </h2>
        {source && platform !== "reddit" && (
          <a href={source} target="_blank" rel="noopener noreferrer" className={`${PILL_SHAPE} bg-white/10 text-zinc-100 hover:bg-white/20`}>
            <ChatIcon className="size-4" /> Comment on {sourceName(platform, source)}
            <ExternalIcon className="size-4" />
          </a>
        )}
      </div>
      {source && platform === "reddit" && (
        <a href={source} target="_blank" rel="noopener noreferrer" className={`mt-3 flex items-center justify-between gap-2 rounded-full border border-white/20 px-4 py-2.5 text-sm text-zinc-400 hover:border-white/40 hover:text-zinc-200 ${FOCUS}`}>
          Join the conversation on Reddit
          <ExternalIcon className="size-4" />
        </a>
      )}
      <Discussion key={url} load={load} item={item} source={source} />
      {read > 0 && count !== undefined && read < count && source && (
        <p className="pt-4 text-sm text-zinc-400">
          Showing {read} of {compact(count)}.{" "}
          <a href={source} target="_blank" rel="noopener noreferrer" className="font-medium text-sky-400 underline-offset-4 hover:underline">
            See the rest on {PLATFORM_LABEL[platform]}
          </a>
        </p>
      )}
    </section>
  );
}
