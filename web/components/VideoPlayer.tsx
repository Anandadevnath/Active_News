"use client";

/* eslint-disable @next/next/no-img-element -- thumbnails come from many external hosts */
import { useRef, useState, type ImgHTMLAttributes, type MouseEvent, type PointerEvent } from "react";

import { isYoutubeId, safeUrl } from "@/lib/format";
import type { Video } from "@/lib/types";

import { PlayIcon } from "./icons";
import { FOCUS } from "./platformStyle";

interface VideoPlayerProps {
  video: Video;
  thumbnail: string | null;
  title: string;
  onPlayingChange: (playing: boolean) => void;
  /** A click opens the story page, which plays the video, instead of playing it in the card. */
  onOpen?: (e: MouseEvent) => void;
}

export const MEDIA = "block aspect-video w-full overflow-hidden rounded-xl bg-white/[0.04] ring-1 ring-white/10";

/** The click-to-load iframe for YouTube videos; null for kinds without an embed. */
function embedSrc(video: Video): string | null {
  if (video.kind === "youtube") return `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1`;
  return null;
}

const YOUTUBE_OVERLAY_MS = 4000; // how long the embed shows its own title and buttons after it starts
const PREVIEW_DELAY_MS = 600; // a pointer passing over the grid should not start every video it crosses

/** Hover previews only for a mouse and for readers who have not asked for less motion. */
const wantsPreview = (e: PointerEvent) => e.pointerType === "mouse" && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** YouTube's 1280x720 frame in place of the 480x360 letterboxed one; other images unchanged. */
const sharpThumb = (url: string) => url.replace(/^(https:\/\/i\.ytimg\.com\/vi\/[\w-]+\/)hqdefault\.jpg$/, "$1hq720.jpg");

/** An image that tries YouTube's sharp frame first and falls back to the one it was given (old videos lack it). */
export function Thumb({ src, onFail, ...props }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string; onFail?: () => void }) {
  const retry = (img: HTMLImageElement) => (img.src !== src ? (img.src = src) : onFail?.());
  // a missing hq720 can answer with YouTube's 120x90 grey placeholder instead of an error
  return <img alt="" {...props} src={sharpThumb(src)} onError={(e) => retry(e.currentTarget)} onLoad={(e) => e.currentTarget.naturalWidth <= 120 && retry(e.currentTarget)} />;
}

export function VideoPlayer({ video, thumbnail, title, onPlayingChange, onOpen }: VideoPlayerProps) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [settled, setSettled] = useState(false); // YouTube draws its title and play button over the first seconds
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const poster = safeUrl(thumbnail);
  const startPreview = (e: PointerEvent, start: () => void) => {
    if (!wantsPreview(e)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(start, PREVIEW_DELAY_MS);
  };
  const stopPreview = (stop: () => void) => {
    clearTimeout(timer.current);
    stop();
  };

  if (video.kind === "file") {
    const src = safeUrl(video.url);
    if (!src) return null;
    return (
      <video
        className={`${MEDIA} object-contain`}
        data-previewing={preview || undefined}
        controls
        muted
        loop
        playsInline
        preload="none"
        onPointerEnter={(e) => {
          const el = e.currentTarget; // React clears currentTarget once the handler returns, before the delay ends
          startPreview(e, () => {
            setPreview(true);
            void el.play().catch(() => {});
          });
        }}
        onPointerLeave={(e) => {
          const el = e.currentTarget;
          stopPreview(() => {
            setPreview(false);
            if (el.muted) el.pause(); // a reader who turned the sound on is watching, not previewing
          });
        }}
        poster={poster}
        src={src}
        onPlay={() => onPlayingChange(true)}
        onPause={() => onPlayingChange(false)}
        onEnded={() => onPlayingChange(false)}
      />
    );
  }

  const src = embedSrc(video);
  const playable = src !== null && isYoutubeId(video.id);
  if (!playable || src === null) return null;

  if (!open) {
    return (
      <button
        type="button"
        className={`${MEDIA} group relative cursor-pointer ${FOCUS}`}
        aria-label={`Play video: ${title}`}
        data-previewing={preview || undefined}
        onPointerEnter={(e) =>
          startPreview(e, () => {
            setPreview(true);
            onPlayingChange(true); // a playing preview holds the feed still; file videos report it through onPlay
          })
        }
        onPointerLeave={() =>
          stopPreview(() => {
            setPreview(false);
            setSettled(false);
            onPlayingChange(false);
          })
        }
        onClick={(e) => {
          stopPreview(() => setPreview(false));
          if (onOpen) {
            onPlayingChange(false);
            onOpen(e);
            return;
          }
          setOpen(true);
          onPlayingChange(true);
        }}
      >
        {poster && <Thumb src={poster} loading="lazy" className="size-full object-cover" />}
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
        <span
          aria-hidden="true"
          className={`absolute inset-0 m-auto grid h-12 w-16 place-items-center rounded-xl border border-white/20 bg-black/55 text-white shadow-lg backdrop-blur-md transition-opacity duration-200 ${preview ? "opacity-0" : "opacity-100"}`}
        >
          <PlayIcon className="size-6" />
        </span>
      </button>
    );
  }

  return (
    <div className="relative">
      <iframe
        className={MEDIA}
        src={src}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
      {/* overlays the player so opening a video never changes the story's height */}
      <button
        type="button"
        className={`absolute top-2 right-2 rounded-lg border border-white/15 bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md hover:bg-black/80 ${FOCUS}`}
        onClick={() => {
          setOpen(false);
          onPlayingChange(false);
        }}
      >
        Close video
      </button>
    </div>
  );
}