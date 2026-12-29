"use client";

import { useEffect, useRef, useState } from "react";

import { getProfile, type ProfilePage } from "@/lib/api";
import { errorText, safeUrl } from "@/lib/format";
import { closeStory, type ProfileOf } from "@/lib/story";
import { PLATFORM_LABEL } from "@/lib/types";

import { ChevronLeftIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";
import { Wordmark } from "@/components/Wordmark";
import { Avatar } from "./Comments";
import { LIST, UpNextCard, Waiting } from "./UpNext";

/** One account inside Active News: its picture, its name and its posts, more of them as the end is reached. */
export function ProfileView({ who }: { who: ProfileOf }) {
  const [profile, setProfile] = useState<ProfilePage | null>(null);
  const [next, setNext] = useState(0); // the page to read
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const done = error !== null || (profile !== null && !profile.hasMore);

  useEffect(() => {
    const el = end.current;
    if (!el || done) return;
    const ctrl = new AbortController();
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const page = await getProfile(who, next, ctrl.signal);
        // two posts that share a link share an id, within a page too
        setProfile((old) => ({ ...page, items: [...new Map([...(old?.items ?? []), ...page.items].map((i) => [i.id, i])).values()] }));
        setNext(next + 1);
      } catch (err) {
        if (!ctrl.signal.aborted) setError(errorText(err));
      }
    };
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void load(), { root: dialog.current, rootMargin: "0px 0px 1500px 0px" });
    watch.observe(el);
    return () => {
      ctrl.abort();
      watch.disconnect();
    };
  }, [who, next, done]);

  useEffect(() => {
    back.current?.focus();
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeStory();
    addEventListener("keydown", onKey);
    return () => {
      root.style.overflow = before;
      removeEventListener("keydown", onKey);
    };
  }, []);

  const picture = safeUrl(profile?.avatar);
  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={profile?.name || "Profile"} className="fixed inset-0 z-40 animate-rise motion-reduce:animate-none overflow-y-auto overscroll-contain bg-ink">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-1 bg-ink/95 px-2 backdrop-blur-xl sm:px-4">
        <button ref={back} type="button" onClick={closeStory} aria-label="Back" className={`grid size-10 place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <ChevronLeftIcon className="size-6" />
        </button>
        <Wordmark onClick={closeStory} />
      </div>
      <div className="@container mx-auto max-w-[1280px] px-4 pt-4 pb-24 sm:px-6">
        {profile && (
          <div className="mb-8 flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picture ? <img src={picture} alt="" referrerPolicy="no-referrer" className="size-20 shrink-0 rounded-full bg-white/10 object-cover sm:size-32" /> : <Avatar name={profile.name} className="size-20 text-3xl sm:size-32" />}
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-zinc-50 [overflow-wrap:anywhere] sm:text-4xl">{profile.name}</h1>
              <p className="mt-1 text-sm text-zinc-400">{PLATFORM_LABEL[who.platform]}</p>
            </div>
          </div>
        )}
        <ul className={LIST}>
          {profile?.items.map((item) => (
            <UpNextCard key={item.id} item={item} />
          ))}
        </ul>
        {done && !error && profile?.items.length === 0 && <p className="text-sm text-zinc-400">Nothing posted here.</p>}
        {error && (
          <p role="alert" className="mt-4 text-sm text-red-400">
            {error}
          </p>
        )}
        {!done && (
          <div ref={end} role="status" aria-label="Loading posts" className="mt-6">
            <Waiting count={6} />
          </div>
        )}
      </div>
    </div>
  );
}
