"use client";

import { useEffect, useRef, useState } from "react";

import { getStory } from "@/lib/api";
import { EXTENSION_REPLIES, extensionReplies, hasExtension, isExtensionOnly, readsReplies } from "@/lib/extension";
import { errorText, safeUrl } from "@/lib/format";
import { closeStory, type OpenStory } from "@/lib/story";
import { PLATFORM_LABEL, type Comment } from "@/lib/types";

import { ChevronLeftIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";
import { Wordmark } from "@/components/Wordmark";
import type { Load } from "./Comments";
import { LAYOUT, SPLIT } from "./layouts";
import { RAIL, UpNext } from "./UpNext";

/** A story inside Active News, laid out like its own platform's page, read only, with more to read beside it. */
export function StoryView({ open }: { open: OpenStory }) {
  const [fetched, setFetched] = useState<Load>({ state: "loading" });
  const back = useRef<HTMLButtonElement>(null);

  // A post read with the reader's own login can be private: the server learns its link only when it links to an article
  const own = open.item;
  const linksOut = Boolean(own && own.discussionUrl && own.url !== own.discussionUrl && !own.video);
  const local = isExtensionOnly(open.platform) && !linksOut;
  // the extension reads these replies in the reader's own session
  const [replies, setReplies] = useState<{ text: string | null; comments: Comment[]; images: string[] } | { error: string } | null>(null);
  const [asks] = useState(() => readsReplies(open.platform));
  const base: Load = local
    ? { state: "done", story: { item: own, text: null, article: null, comments: [], commentsError: `Replies on ${PLATFORM_LABEL[open.platform]} need a signed-in account, so they open there.` } }
    : fetched;
  // an extension too old to read them: say so, or it looks as if there were none to read
  const outdated = !asks && hasExtension() && EXTENSION_REPLIES.has(open.platform);
  const load: Load =
    base.state === "done" && outdated
      ? { state: "done", story: { ...base.story, commentsError: "Update the Active News extension to 0.28.0 and reload this page to read the replies here." } }
      : !asks || base.state !== "done"
      ? base
      : replies === null
        ? { state: "loading" }
        : "error" in replies
          ? { state: "done", story: { ...base.story, commentsError: `Could not load the replies: ${replies.error}` } }
          : { state: "done", story: { ...base.story, text: replies.text ?? base.story.text, comments: replies.comments, images: replies.images, commentsError: replies.comments.length === 0 && own?.metrics.comments ? `${PLATFORM_LABEL[open.platform]} sent no replies.` : null } };

  const post = own?.discussionUrl ?? open.url; // a link post's comments are under its own address, not the link
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    extensionReplies(open.platform, post)
      .then((found) => !gone && setReplies(found))
      .catch((err: unknown) => !gone && setReplies({ error: errorText(err) }));
    return () => {
      gone = true;
    };
  }, [asks, open.platform, post]);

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


  const item = open.item ?? (load.state === "done" ? load.story.item : null);
  const story = load.state === "done" ? load.story : null;
  const platform = PLATFORM_LABEL[open.platform];
  const source = safeUrl(item?.discussionUrl ?? open.discussion) ?? safeUrl(open.url);
  const Layout = LAYOUT[open.platform];
  const split = SPLIT.has(open.platform); // media beside the post: the whole width, "Up next" under the post
  const rail = open.platform === "youtube"; // the watch page: "Up next" beside the video; other pages have it underneath

  return (
    <div role="dialog" aria-modal="true" aria-label={item?.title || `${platform} story`} className="fixed inset-0 z-40 animate-rise motion-reduce:animate-none overflow-y-auto overscroll-contain bg-ink">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-1 bg-ink/95 px-2 backdrop-blur-xl sm:px-4">
        <button ref={back} type="button" onClick={closeStory} aria-label="Back to the feed" className={`grid size-10 place-items-center rounded-full text-zinc-200 hover:bg-white/10 hover:text-white ${FOCUS}`}>
          <ChevronLeftIcon className="size-6" />
        </button>
        <Wordmark onClick={closeStory} />
      </div>

      <div className={`mx-auto grid items-start gap-6 px-4 pt-2 pb-24 sm:px-6 ${rail ? "max-w-[1720px] lg:grid-cols-[minmax(0,1fr)_402px]" : "max-w-[1280px]"}`}>
        {rail || split ? (
          <article className="min-w-0">
            {/* keyed: a story picked from "Up next" starts its player and folds afresh */}
            <Layout key={open.url} platform={open.platform} url={open.url} item={item} load={load} story={story} source={source} aside={split ? <UpNext key={open.url} current={open.url} /> : null} />
          </article>
        ) : (
          // text pages: the post with cards under it, and a list of others beside them
          <UpNext
            key={open.url}
            current={open.url}
            lead={
              <article className="min-w-0">
                {/* keyed: a story picked from "Up next" starts its player and folds afresh */}
                <Layout key={open.url} platform={open.platform} url={open.url} item={item} load={load} story={story} source={source} aside={null} />
              </article>
            }
          />
        )}

        {rail && (
          <div data-rail className={RAIL}>
            <UpNext current={open.url} />
          </div>
        )}
      </div>
    </div>
  );
}
