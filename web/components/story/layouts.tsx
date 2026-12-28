"use client";

import { useState, type ReactNode } from "react";

import { compact, hostOf, safeUrl } from "@/lib/format";
import { PLATFORM_LABEL, type Platform } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { ChatIcon, ThumbUpIcon } from "@/components/icons";
import { AuthorName, PlatformAvatar, viewsText } from "@/components/feed/NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";
import { Avatar, PILL, PILL_SHAPE, Paragraphs } from "./Comments";
import { ArticleBody, Comments, LinkedPage, Media, OpenOn, Share, type LayoutProps } from "./parts";

const LONG_DESCRIPTION = 300; // characters before the description box folds behind "...more"

const waiting = ({ load, platform }: LayoutProps) => (load.state === "loading" ? "Loading…" : `A story from ${PLATFORM_LABEL[platform]}`);
const textOf = ({ story, item }: LayoutProps) => story?.text ?? (item?.description || null);
const authorOf = ({ item, platform, url }: LayoutProps) => item?.author || (platform !== "youtube" && hostOf(safeUrl(url))) || PLATFORM_LABEL[platform];
/** The post's own moment, as the platforms write it under a post. */
const postedAt = (iso: string | null | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null);

/** Counts only: they are read here and changed on the platform, so none looks like a button. */
function Counts({ item, className }: LayoutProps & { className: string }) {
  // what each platform's number counts
  const scored = item?.platform === "x" ? "likes and reposts" : item?.platform === "facebook" ? "reactions" : "likes";
  const counts = [item?.metrics.score ? `${compact(item.metrics.score)} ${scored}` : null, item?.metrics.comments ? `${compact(item.metrics.comments)} replies` : null, item ? viewsText(item) : null].filter(Boolean);
  return counts.length ? <p className={className}>{counts.join(" · ")}</p> : null;
}

function Author(props: LayoutProps & { avatar?: string; below?: ReactNode }) {
  const { item, platform, avatar = "size-10", below } = props;
  return (
    <div className="flex min-w-0 items-center gap-3">
      {item ? <PlatformAvatar item={item} className={avatar} /> : <Avatar name={PLATFORM_LABEL[platform]} className={avatar} />}
      <div className="min-w-0">
        <p className="font-semibold text-zinc-100">
          <AuthorName name={authorOf(props)} verified={item?.verified} />
        </p>
        <p className="truncate text-xs text-zinc-400">{below ?? <span className={ACCENT[platform].text}>{PLATFORM_LABEL[platform]}</span>}</p>
      </div>
    </div>
  );
}

/** YouTube's watch page: player, title, channel, description, comments. */
function VideoLayout(props: LayoutProps) {
  const { item, platform } = props;
  const [open, setOpen] = useState(false);
  const age = useAge(item?.publishedAt);
  const text = textOf(props);
  const long = (text?.length ?? 0) > LONG_DESCRIPTION || (text?.split("\n").length ?? 0) > 5;
  const meta = [item ? viewsText(item) : null, age, PLATFORM_LABEL[platform]].filter(Boolean).join(" · ");
  return (
    <>
      {item && <Media item={item} />}
      <h1 className="mt-3 text-xl leading-snug font-semibold text-zinc-50 [overflow-wrap:anywhere] sm:text-[22px]">{item?.title || waiting(props)}</h1>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Author {...props} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {item?.metrics.score ? (
            <span className={`${PILL_SHAPE} text-zinc-300`} title="Likes on the platform">
              <ThumbUpIcon className="size-5" /> {compact(item.metrics.score)}
            </span>
          ) : null}
          <Share className={PILL} />
          <OpenOn {...props} />
        </div>
      </div>
      <div className="mt-3 rounded-xl bg-white/10 p-3 text-sm text-zinc-100">
        <p className="font-medium">{meta}</p>
        {text && (
          <div className={!open && long ? "line-clamp-4" : undefined}>
            <Paragraphs text={text} className="mt-1 leading-relaxed" />
          </div>
        )}
        {long && (
          <button type="button" onClick={() => setOpen(!open)} className={`mt-1 rounded font-medium hover:underline ${FOCUS}`}>
            {open ? "Show less" : "...more"}
          </button>
        )}
      </div>
      <ArticleBody {...props} />
      <LinkedPage {...props} />
      <Comments {...props} />
    </>
  );
}

const hasMedia = ({ item, story }: LayoutProps) => Boolean(item && (item.video || safeUrl(item.thumbnail) || story?.images?.length));

/** A post on a wide screen: its media on the left, staying in view, and the post and replies on the right. Narrow: one column. */
function Split({ head, media, tail, aside }: { head: ReactNode; media: ReactNode; tail: ReactNode; aside: ReactNode }) {
  if (!media) {
    // words only: the post stays whole in one column, the other stories beside it
    return (
      <div className="mx-auto grid max-w-[1140px] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_402px]">
        <div className="min-w-0">
          {head}
          {tail}
        </div>
        {aside}
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-[640px] lg:grid lg:max-w-none lg:grid-cols-[minmax(0,1fr)_minmax(360px,460px)] lg:grid-rows-[auto_1fr] lg:gap-x-6">
      <div className="min-w-0 lg:col-start-2 lg:row-start-1">{head}</div>
      <div className="mt-3 overflow-hidden rounded-xl lg:sticky lg:top-14 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:flex lg:h-[calc(100dvh-4.5rem)] lg:items-center lg:justify-center lg:self-start lg:overflow-y-auto lg:bg-zinc-950 lg:ring-1 lg:ring-white/10 lg:[&>img]:h-full lg:[&>img]:max-h-none lg:[&>video]:h-full lg:[&>video]:max-h-none">
        {media}
      </div>
      <div className="min-w-0 lg:col-start-2 lg:row-start-2">
        {tail}
        <div className="mt-6">{aside}</div>
      </div>
    </div>
  );
}

const mediaOf = (props: LayoutProps) => (hasMedia(props) && props.item ? <Media item={props.item} images={props.story?.images} natural className="" /> : null);

/** X, Threads, Bluesky, Mastodon: the post in large type, when it was posted, its counts, then the replies under rules. */
function TimelinePost(props: LayoutProps) {
  const { item } = props;
  return (
    <Split
      aside={props.aside}
      head={
        <>
          <Author {...props} />
          <h1 className="sr-only">{item?.title || waiting(props)}</h1>
          <Paragraphs text={textOf(props) ?? item?.title ?? waiting(props)} className="mt-3 text-[19px] leading-normal text-zinc-50" />
          <LinkedPage {...props} />
        </>
      }
      media={mediaOf(props)}
      tail={
        <>
          <p className="mt-3 text-sm text-zinc-500">{postedAt(item?.publishedAt)}</p>
          <Counts {...props} className="mt-3 border-t border-white/10 pt-3 text-sm text-zinc-300" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-white/10 py-2">
            <Share className={PILL} />
            <OpenOn {...props} />
          </div>
          <ArticleBody {...props} />
          <Comments {...props} />
        </>
      }
    />
  );
}

/** Facebook: who and when, the words, the counts, then Like, Comment and Share. */
function FacebookPost(props: LayoutProps) {
  const { item, source } = props;
  const age = useAge(item?.publishedAt);
  const action = `flex flex-1 items-center justify-center gap-2 rounded-md py-2 text-sm font-semibold text-zinc-300 hover:bg-white/10 hover:text-white ${FOCUS}`;
  return (
    <Split
      aside={props.aside}
      head={
        <div className="rounded-t-lg bg-zinc-900 p-4">
          <Author {...props} below={[age, "Facebook"].filter(Boolean).join(" · ")} />
          <h1 className="sr-only">{item?.title || waiting(props)}</h1>
          <Paragraphs text={textOf(props) ?? item?.title ?? waiting(props)} className="mt-3 text-[15px] leading-normal text-zinc-100" />
          <LinkedPage {...props} />
        </div>
      }
      media={mediaOf(props)}
      tail={
        <>
          <div className="rounded-b-lg bg-zinc-900 px-4 pb-1">
            <Counts {...props} className="py-2 text-sm text-zinc-400" />
            <div className="flex gap-1 border-t border-white/10 pt-1">
              {source && (
                <>
                  <a href={source} target="_blank" rel="noopener noreferrer" title="Like it on Facebook" className={action}>
                    <ThumbUpIcon className="size-5" /> Like
                  </a>
                  <a href={source} target="_blank" rel="noopener noreferrer" title="Comment on Facebook" className={action}>
                    <ChatIcon className="size-5" /> Comment
                  </a>
                </>
              )}
              <Share className={action} />
            </div>
          </div>
          <ArticleBody {...props} />
          <Comments {...props} />
        </>
      }
    />
  );
}

/** Instagram: the picture or reel large, and beside it the account, caption and comments. */
function InstagramPost(props: LayoutProps) {
  const { item } = props;
  const age = useAge(item?.publishedAt);
  return (
    <Split
      aside={props.aside}
      head={
        <div className="border-b border-white/10 pb-3">
          <Author {...props} avatar="size-9" below="Instagram" />
          <h1 className="sr-only">{item?.title || waiting(props)}</h1>
        </div>
      }
      media={mediaOf(props)}
      tail={
        <>
          <Paragraphs text={textOf(props) ?? item?.title ?? waiting(props)} className="mt-3 text-sm leading-normal text-zinc-200" />
          {age && <p className="mt-2 text-xs text-zinc-500 uppercase">{age}</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <Share className={PILL} />
            <OpenOn {...props} />
          </div>
          <Counts {...props} className="mt-3 text-sm font-semibold text-zinc-100" />
          <Comments {...props} />
        </>
      }
    />
  );
}

/** Reddit, Hacker News, Lemmy, 4chan, Quora: who and when, the title, the post, a vote bar, then a ruled reply tree. */
function ThreadLayout(props: LayoutProps) {
  const { item, platform } = props;
  const age = useAge(item?.publishedAt);
  const text = textOf(props);
  return (
    <div className="mx-auto max-w-[800px] [&_ul_ul]:border-l [&_ul_ul]:border-white/15 [&_ul_ul]:pl-4">
      <Author {...props} avatar="size-8" below={<><span className={ACCENT[platform].text}>{PLATFORM_LABEL[platform]}</span>{age && ` · ${age}`}</>} />
      <h1 className="mt-3 text-2xl leading-snug font-bold text-zinc-50 [overflow-wrap:anywhere]">{item?.title || waiting(props)}</h1>
      {text && text !== item?.title && <Paragraphs text={text} className="mt-3 text-[15px] leading-relaxed text-zinc-200" />}
      {item && <div className="mt-3 empty:hidden"><Media item={item} images={props.story?.images} natural /></div>}
      <LinkedPage {...props} />
      <ArticleBody {...props} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {item?.metrics.score ? <span className={`${PILL_SHAPE} ring-1 ring-white/15 ${ACCENT[platform].text}`}>▲ {compact(item.metrics.score)} points</span> : null}
        <a href="#comments" className={PILL}>
          <ChatIcon className="size-5" /> {item?.metrics.comments ? compact(item.metrics.comments) : "Comments"}
        </a>
        <Share className={PILL} />
        <OpenOn {...props} />
      </div>
      <Comments {...props} />
    </div>
  );
}

/** Reddit's post page: community and author, title, text, the vote and action pills, then comments on thread lines. */
function RedditLayout(props: LayoutProps) {
  const { item, platform } = props;
  const age = useAge(item?.publishedAt);
  const text = textOf(props);
  const [community, user] = authorOf(props).split(" · "); // the extension writes "r/name · u/name"
  return (
    <article className="[&_#comments_li>span]:size-7 [&_#comments_li>span]:text-xs [&_#comments_ul_ul]:-ml-6 [&_#comments_ul_ul]:border-l-2 [&_#comments_ul_ul]:border-white/10 [&_#comments_ul_ul]:pl-4">
      <div className="flex items-center gap-2">
        {item ? <PlatformAvatar item={item} className="size-8" /> : <Avatar name={community ?? ""} className="size-8" />}
        <div className="min-w-0 text-xs">
          <p className="truncate font-bold text-zinc-100">
            {community}
            {age && <span className="font-normal text-zinc-500"> · {age}</span>}
          </p>
          <p className="truncate text-zinc-400">{user ?? PLATFORM_LABEL[platform]}</p>
        </div>
      </div>
      <h1 className="mt-2 text-xl leading-snug font-semibold text-zinc-50 [overflow-wrap:anywhere] sm:text-2xl">{item?.title || waiting(props)}</h1>
      {text && text !== item?.title && <Paragraphs text={text} className="mt-2 text-sm leading-relaxed text-zinc-300" />}
      {item && (
        <div className="mt-3 overflow-hidden rounded-2xl bg-zinc-950 empty:hidden">
          <Media item={item} images={props.story?.images} natural className="" />
        </div>
      )}
      <LinkedPage {...props} />
      <ArticleBody {...props} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item?.metrics.score ? (
          <span className={`${PILL_SHAPE} bg-white/10 text-zinc-100`} title="Votes on Reddit">
            <ArrowUpIcon />
            {compact(item.metrics.score)}
            <ArrowUpIcon down />
          </span>
        ) : null}
        <a href="#comments" className={PILL}>
          <ChatIcon className="size-5" /> {item?.metrics.comments ? compact(item.metrics.comments) : "Comments"}
        </a>
        <Share className={PILL} />
        <OpenOn {...props} />
      </div>
      <Comments {...props} />
    </article>
  );
}

/** A vote arrow; read only, so it is part of the count's pill and no button. */
function ArrowUpIcon({ down }: { down?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className={`size-4 ${down ? "rotate-180 text-zinc-500" : "text-orange-500"}`}>
      <path d="M10 3 3 10.5h4V17h6v-6.5h4z" />
    </svg>
  );
}

/** News, Substack, DEV, Google Trends: a reading column with a headline, byline, lead picture and the text. */
function ArticleLayout(props: LayoutProps) {
  const { item, platform, url, story, load } = props;
  const text = textOf(props);
  return (
    <div className="mx-auto max-w-[72ch]">
      <p className={`text-xs font-semibold tracking-wide uppercase ${ACCENT[platform].text}`}>{hostOf(safeUrl(url)) ?? PLATFORM_LABEL[platform]}</p>
      <h1 className="mt-2 font-serif text-3xl leading-tight font-bold text-zinc-50 [overflow-wrap:anywhere] sm:text-4xl">{item?.title || waiting(props)}</h1>
      <p className="mt-3 border-b border-white/10 pb-4 text-sm text-zinc-400">{[item?.author, postedAt(item?.publishedAt), PLATFORM_LABEL[platform]].filter(Boolean).join(" · ")}</p>
      {item && <div className="mt-4 empty:hidden"><Media item={item} images={props.story?.images} /></div>}
      {!story?.article && text && <Paragraphs text={text} className="mt-6 font-serif text-[19px] leading-[1.7] text-zinc-200" />}
      <ArticleBody {...props} />
      {!story?.article && load.state !== "loading" && <p className="mt-4 text-sm text-zinc-400">The full article could not be read here. Open it on the publisher&apos;s page.</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Share className={PILL} />
        <OpenOn {...props} />
      </div>
      <Comments {...props} />
    </div>
  );
}

/** The platforms whose pages take the whole width (media beside the post). */
export const SPLIT: ReadonlySet<Platform> = new Set(["x", "threads", "bluesky", "mastodon", "facebook", "instagram"]);

/** Typed by platform: a new one does not compile until it has a layout. */
export const LAYOUT: Record<Platform, (props: LayoutProps) => ReactNode> = {
  youtube: VideoLayout,
  x: TimelinePost,
  threads: TimelinePost,
  bluesky: TimelinePost,
  mastodon: TimelinePost,
  facebook: FacebookPost,
  instagram: InstagramPost,
  reddit: RedditLayout,
  hackernews: ThreadLayout,
  lemmy: ThreadLayout,
  "4chan": ThreadLayout,
  quora: ThreadLayout,
  news: ArticleLayout,
  substack: ArticleLayout,
  devto: ArticleLayout,
  trends: ArticleLayout,
};
