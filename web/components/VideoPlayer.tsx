"use client";

/* eslint-disable @next/next/no-img-element -- thumbnails come from many external hosts */
import { useCallback, useRef, useState, type ImgHTMLAttributes, type MouseEvent, type PointerEvent } from "react";
import { preconnect } from "react-dom";

import { slowNet } from "@/lib/cache";
import { clock, isYoutubeId, safeUrl } from "@/lib/format";
import type { NewsItem } from "@/lib/types";

import { LiveIcon } from "./icons";
import { FOCUS } from "./platformStyle";

interface VideoPlayerProps {
  item: NewsItem;
  /** A click opens the story page, which plays the video, instead of playing it in the card. */
  onOpen: (e: MouseEvent) => void;
  first?: boolean;
}

export const MEDIA = "block aspect-video w-full overflow-hidden rounded-xl bg-white/[0.04] ring-1 ring-white/10";

/** What a video is and how long: "26:44", "Short · 0:45", "LIVE"; empty where the platform does not say. */
const videoNote = (item: NewsItem, seconds = item.duration) => (item.live ? "LIVE" : [item.url.includes("youtube.com/shorts/") && "Short", seconds && clock(seconds)].filter(Boolean).join(" · "));

/** That note in the corner of the video's picture, where YouTube has it; "Video" where there is none, so it never reads as a photo. */
export function VideoBadge({ item, seconds }: { item: NewsItem; seconds?: number }) {
  const note = videoNote(item, item.duration ?? seconds) || (item.video ? "▶ Video" : "");
  return (
    note && (
      <span className={`absolute right-2 bottom-2 flex items-center gap-1 rounded-md px-1.5 text-xs/5 font-medium text-white tabular-nums ${item.live ? "bg-red-600" : "bg-black/75"}`}>
        {item.live && <LiveIcon className="size-3.5" />}
        {note}
      </span>
    )
  );
}

const YOUTUBE_OVERLAY_MS = 4000; // how long the embed shows its own title and buttons after it starts
const DWELL_MS = 500; // a card scrolled past fetches nothing of its video
const PREVIEW_DELAY_MS = 600; // a pointer passing over the grid should not start every video it crosses

/** Hover previews only for a mouse and for readers who have not asked for less motion. */
const wantsPreview = (e: PointerEvent) => e.pointerType === "mouse" && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** YouTube's 1280x720 frame in place of the 480x360 letterboxed one; other images unchanged. */
const sharpThumb = (url: string) => url.replace(/^(https:\/\/i\.ytimg\.com\/vi\/[\w-]+\/)hqdefault\.jpg$/, "$1hq720.jpg");

/** An image that tries YouTube's sharp frame first and falls back to the one it was given (old videos lack it). */
export function Thumb({ src, onFail, ...props }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string; onFail?: () => void }) {
  const retry = (img: HTMLImageElement) => (img.src !== src ? (img.src = src) : onFail?.());
  // a missing hq720 can answer with YouTube's 120x90 grey placeholder instead of an error
  // a server-rendered picture can have failed before React was there to hear it
  const check = (img: HTMLImageElement | null) => void (img?.complete && img.naturalWidth === 0 && img.getAttribute("src") && retry(img));
  return <img alt="" {...props} ref={check} src={sharpThumb(src)} onError={(e) => retry(e.currentTarget)} onLoad={(e) => e.currentTarget.naturalWidth <= 120 && retry(e.currentTarget)} />;
}

export function VideoPlayer({ item, onOpen, first }: VideoPlayerProps) {
  const { video, thumbnail, title } = item;
  const [preview, setPreview] = useState(false);
  const [settled, setSettled] = useState(false); // YouTube draws its title and play button over the first seconds
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [near, setNear] = useState(false); // stayed on screen: only then is anything of the file fetched
  const watch = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return;
    let dwell: ReturnType<typeof setTimeout>;
    const seen = new IntersectionObserver(([e]) => {
      clearTimeout(dwell);
      if (e?.isIntersecting) dwell = setTimeout(() => (setNear(true), seen.disconnect()), DWELL_MS);
    });
    seen.observe(el);
    return () => (clearTimeout(dwell), seen.disconnect());
  }, []);
  const [seconds, setSeconds] = useState<number>(); // read from the file itself where the platform does not say
  const measure = (el: HTMLVideoElement) => Number.isFinite(el.duration) && el.duration > 0 && setSeconds(Math.round(el.duration));
  const poster = safeUrl(thumbnail);
  const label = `Play video: ${[title, videoNote(item)].filter(Boolean).join(", ")}`;
  const startPreview = (e: PointerEvent, start: () => void) => {
    if (!wantsPreview(e)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(start, PREVIEW_DELAY_MS);
  };
  const stopPreview = (stop: () => void) => {
    clearTimeout(timer.current);
    stop();
  };

  if (!video) return null;
  if (video.kind === "file") {
    const src = safeUrl(video.url);
    if (!src) return null;
    return (
      <button
        type="button"
        className={`${MEDIA} relative cursor-pointer ${FOCUS}`}
        aria-label={label}
        data-previewing={preview || undefined}
        onPointerEnter={(e) => {
          const el = e.currentTarget.querySelector("video"); // React clears currentTarget once the handler returns, before the delay ends
          preconnect(new URL(src).origin); // a mouse over it or a finger on it: the file's host is greeted before the tap ends
          startPreview(e, () => {
            setPreview(true);
            void el?.play().catch(() => {});
          });
        }}
        onPointerLeave={(e) => {
          const el = e.currentTarget.querySelector("video");
          stopPreview(() => {
            setPreview(false);
            el?.pause();
          });
        }}
        onClick={onOpen}
      >
        <video className="size-full object-contain" muted loop playsInline ref={watch} preload={near && (!poster || (!item.duration && !slowNet())) ? "metadata" : "none"} poster={poster} src={src} onLoadedMetadata={(e) => measure(e.currentTarget)} />
        <VideoBadge item={item} seconds={seconds} />
      </button>
    );
  }

  if (!isYoutubeId(video.id)) return null;
  return (
    <button
      type="button"
      className={`${MEDIA} relative cursor-pointer ${FOCUS}`}
      aria-label={label}
      data-previewing={preview || undefined}
      onPointerEnter={(e) => {
        preconnect("https://www.youtube-nocookie.com"); // the likely next player: its connection is opened now
        startPreview(e, () => setPreview(true));
      }}
      onPointerLeave={() =>
        stopPreview(() => {
          setPreview(false);
          setSettled(false);
        })
      }
      onClick={(e) => {
        stopPreview(() => setPreview(false));
        onOpen(e);
      }}
    >
      {poster && <Thumb src={poster} loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} className="size-full object-cover" />}
      <VideoBadge item={item} />
      {/* muted, chrome-less preview like YouTube's home page; a click opens the real player with sound */}
      {preview && (
        <iframe
          className={`pointer-events-none absolute inset-0 size-full transition-opacity duration-500 ${settled ? "opacity-100" : "opacity-0"}`}
          onLoad={() => (timer.current = setTimeout(() => setSettled(true), YOUTUBE_OVERLAY_MS))} // cleared on leave like the start delay
          src={`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&mute=1&controls=0&playsinline=1&loop=1&playlist=${video.id}&rel=0&iv_load_policy=3&disablekb=1`}
          title=""
          tabIndex={-1}
          aria-hidden="true"
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </button>
  );
}
