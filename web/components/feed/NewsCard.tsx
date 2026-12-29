"use client";

/* eslint-disable @next/next/no-img-element -- pictures come from many external hosts */
import { memo, useState, type ReactNode } from "react";

import { compact, hostOf, safeUrl } from "@/lib/format";
import { useHasExtension } from "@/lib/extension";
import { needsExtension, openProfile, openStory, profileHref, profileOf, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { CardMenu } from "./CardMenu";
import { ExternalIcon, TrendingIcon, VerifiedIcon } from "@/components/icons";
import { ACCENT, FOCUS } from "@/components/platformStyle";
import { PlatformLogo } from "@/components/PlatformLogo";
import { MEDIA, Thumb, VideoBadge, VideoPlayer } from "@/components/VideoPlayer";
import { Avatar } from "@/components/story/Comments";

interface NewsCardProps {
  item: NewsItem;
  ownTab: boolean;
  /** Called with the card element, e.g. to track which stories were on screen. */
  cardRef?: (el: HTMLElement | null) => void | (() => void);
  /** The first card: its picture is what the page is waiting for. */
  first?: boolean;
}

/** "13K views", or for a stream on air "714 watching". */
export const viewsText = ({ metrics, live }: NewsItem) => (metrics.views ? `${compact(metrics.views)} ${live ? "watching" : "views"}` : null);

export function metricsText(item: NewsItem): string {
  const { score, comments } = item.metrics;
  return [
    viewsText(item),
    score ? `${compact(score)} points` : null,
    comments ? `${compact(comments)} ${item.platform === "4chan" ? "replies" : "comments"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The author's picture, else the platform's logo, white on a black disc. */
export function PlatformAvatar({ item, className }: { item: NewsItem; className: string }) {
  const [failed, setFailed] = useState(false);
  const picture = failed ? undefined : safeUrl(item.avatar)?.replace("//cdn.bsky.app/img/avatar/", "//cdn.bsky.app/img/avatar_thumbnail/"); // drawn small: Bluesky's small copy
  if (picture) return <img src={picture} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`shrink-0 rounded-full bg-white/10 object-cover ${className}`} />;
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-black text-white ring-1 ring-white/20 ${className}`}>
      <PlatformLogo platform={item.platform} className="size-[55%]" />
    </span>
  );
}

/** The picture of a small story card; without one, or when it does not load, the platform's logo on its colour.
 *  `eager`: in view as the page opens, so it is not left until last. */
export function StoryPicture({ item, className, logo, eager }: { item: NewsItem; className: string; logo: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const picture = failed ? undefined : safeUrl(item.thumbnail);
  return (
    <>
      {picture ? (
        <img src={picture} alt="" loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : undefined} referrerPolicy="no-referrer" onError={() => setFailed(true)} className={className} />
      ) : (
        <span className={`grid size-full place-items-center ${ACCENT[item.platform].tint}`}>
          <PlatformAvatar item={item} className={logo} />
        </span>
      )}
      <VideoBadge item={item} />
    </>
  );
}

/** Who posted it, with the platform's own tick; a long name is cut short before the tick. */
export function AuthorName({ name, verified }: { name: string; verified?: boolean }) {
  return (
    <span className="flex items-center gap-1">
      <span className="truncate">{name}</span>
      {verified && (
        <>
          <VerifiedIcon className="size-3.5 shrink-0" />
          <span className="sr-only">verified</span>
        </>
      )}
    </span>
  );
}

/** A poster's picture and name lead to their posts here, where the platform can list them. */
export function ProfileLink({ item, className, children, ...rest }: { item: NewsItem | null; className?: string; children: ReactNode; tabIndex?: number; "aria-hidden"?: boolean }) {
  const extension = useHasExtension(); // false while hydrating, as on the server
  const who = profileOf(item);
  if (!who || (needsExtension(who.platform) && !extension)) return <>{children}</>;
  return (
    <a href={profileHref(who)} onClick={(e) => openProfile(who, e)} className={`rounded-sm underline-offset-4 hover:underline ${FOCUS} ${className ?? ""}`} {...rest}>
      {children}
    </a>
  );
}

function NewsCardImpl({ item, ownTab, cardRef, first }: NewsCardProps) {
  const href = safeUrl(item.url);
  const age = useAge(item.publishedAt);
  const [imageFailed, setImageFailed] = useState(false); // hotlink-protected images: fall back to the text view
  const thumb = imageFailed ? undefined : safeUrl(item.thumbnail);
  const comments = item.platform === "news" ? 0 : (item.metrics.comments ?? 0); // news sites have no comments
  const metrics = metricsText({ ...item, metrics: { ...item.metrics, comments: 0 } }).split(" · ")[0]; // views, else points: one line
  const host = (item.platform === "news" && item.author) || hostOf(href); // the publisher for Google News: its links all go through news.google.com
  const by = item.author || (item.platform === "youtube" ? null : host || PLATFORM_LABEL[item.platform]); // "youtube.com" is no channel
  const story = storyHref(item);

  return (
    <article
      ref={cardRef}
      // a playing preview lifts the whole card over its neighbours, like YouTube's home page; the ring widens its panel without moving the grid
      className={`slide-in relative flex min-w-0 flex-col gap-3 rounded-xl transition-[scale,background-color,box-shadow,opacity,translate] duration-300 ease-out-expo starting:opacity-0 motion-safe:starting:translate-y-4 has-[[data-previewing]]:z-10 has-[[data-previewing]]:bg-zinc-900 has-[[data-previewing]]:shadow-2xl has-[[data-previewing]]:shadow-black/70 has-[[data-previewing]]:ring-8 has-[[data-previewing]]:ring-zinc-900 motion-safe:has-[[data-previewing]]:scale-[1.06] supports-[overflow-clip-margin:2rem]:[content-visibility:auto] supports-[overflow-clip-margin:2rem]:[overflow-clip-margin:2rem] [contain-intrinsic-size:auto_360px] has-[[data-previewing]]:![content-visibility:visible]`} data-platform={item.platform} data-id={item.id}>
      {/* Show only what the platform gives: video, else image, else the post's own text in the same 16:9 slot. */}
      {item.video ? (
        <VideoPlayer item={item} first={first} onOpen={(e) => openStory(item, e)} />
      ) : thumb ? (
        <a href={story} onClick={(e) => openStory(item, e)} tabIndex={-1} aria-hidden="true" className="group block">
          <Thumb className={`${MEDIA} object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.02]`} src={thumb} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} referrerPolicy="no-referrer" onFail={() => setImageFailed(true)} />
        </a>
      ) : (
        <a href={story} onClick={(e) => openStory(item, e)} tabIndex={-1} aria-hidden="true" className={`${MEDIA} p-4 transition-colors hover:bg-white/[0.07]`}>
          {/* a text-only post (it links to itself) shows its own text rather than its host */}
          {item.description || item.url === item.discussionUrl ? (
            <p className="h-full text-[15px] leading-relaxed text-zinc-300 mask-b-from-60% [overflow-wrap:anywhere]">{item.description || item.title}</p>
          ) : (
            <p className="flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
              {host ? (
                <>
                  <ExternalIcon className="size-4" /> {host}
                </>
              ) : (
                "No preview from this platform"
              )}
            </p>
          )}
        </a>
      )}

      <div className="flex gap-3">
        <span className="relative mt-0.5 size-9 shrink-0">
          {/* the name below is the link a keyboard or a screen reader takes */}
          <ProfileLink item={item} className="block size-full rounded-full" tabIndex={-1} aria-hidden>
            {item.avatar ? (
              <PlatformAvatar item={item} className={`size-full ${item.live ? "outline-2 outline-offset-2 outline-red-600" : ""}`} />
            ) : (
              <Avatar name={by || PLATFORM_LABEL[item.platform]} className="size-full" /> // the poster's initial where the platform gives no picture
            )}
          </ProfileLink>
          {item.live && (
            <span aria-hidden="true" className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-sm bg-red-600 px-1 text-[9px]/[13px] font-bold text-white">
              LIVE
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex gap-3">
            <h3 className="min-w-0 flex-1 font-serif text-[17px] leading-snug font-semibold text-zinc-50 [overflow-wrap:anywhere]">
              {/* room above the first line: the clamp would cut off the tops of Bengali and Hindi letters */}
              <a href={story} onClick={(e) => openStory(item, e)} className="-mt-1 line-clamp-2 rounded-sm pt-1 underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-sky-400/80">
                {item.title}
              </a>
            </h3>
            <CardMenu item={item} ownTab={ownTab} />
          </div>
          {by && (
            <p className="mt-1 text-[13px] text-zinc-400">
              <ProfileLink item={item} className="inline-block max-w-full align-top">
                <AuthorName name={by} verified={item.verified} />
              </ProfileLink>
            </p>
          )}
          <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-zinc-400">
            <span className={`font-medium ${ACCENT[item.platform].text}`}>{PLATFORM_LABEL[item.platform]}</span>
            {metrics && <span>· {metrics}</span>}
            {comments > 0 && (
              <span className="shrink-0">
                · {compact(comments)} {item.platform === "4chan" ? "replies" : "comments"}
              </span>
            )}
            {age && (
              <time className="shrink-0" dateTime={item.publishedAt ?? undefined}>
                · {age}
              </time>
            )}
          </p>
          {item.rising && (
            <p className="mt-1.5 flex h-4 items-center gap-1 text-[11px] font-semibold tracking-wide text-rising uppercase">
              <TrendingIcon className="size-3.5" /> Rising
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

export const NewsCard = memo(NewsCardImpl);
