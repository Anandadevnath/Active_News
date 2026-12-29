"use client";

import { openStory, storyHref } from "@/lib/story";
import { PLATFORM_LABEL, type NewsItem } from "@/lib/types";
import { useAge } from "@/lib/useNow";

import { TrendingIcon } from "@/components/icons";
import { metricsText, StoryPicture } from "./NewsCard";
import { ACCENT, FOCUS } from "@/components/platformStyle";
import { ScrollRow } from "@/components/ScrollRow";

function ShelfCard({ item, eager }: { item: NewsItem; eager: boolean }) {
  const age = useAge(item.publishedAt);
  const meta = metricsText(item) || age;

  return (
    <li className="w-44 shrink-0 snap-start sm:w-52">
      <a href={storyHref(item)} onClick={(e) => openStory(item, e)} className={`group block rounded-xl ${FOCUS}`}>
        <span className="relative block aspect-3/4 overflow-hidden rounded-xl bg-white/[0.04] ring-1 ring-white/10">
          <StoryPicture item={item} className="size-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.03]" logo="size-12 text-sm" eager={eager} />
        </span>
        <span className="mt-1 line-clamp-2 pt-1 font-serif text-[15px] leading-snug font-semibold text-zinc-50 group-hover:underline group-hover:underline-offset-4 [overflow-wrap:anywhere]">{item.title}</span>
        <span className="mt-1 block truncate text-xs text-zinc-400">
          <span className={ACCENT[item.platform].text}>{PLATFORM_LABEL[item.platform]}</span>
          {meta && ` · ${meta}`}
        </span>
      </a>
    </li>
  );
}

/** A sideways shelf of fast-growing stories after the first grid row (where YouTube puts Shorts). */
export function RisingShelf({ items }: { items: NewsItem[] }) {
  return (
    <section aria-labelledby="rising-heading" className="col-span-full min-w-0">
      <h2 id="rising-heading" className="mb-4 flex items-center gap-2 text-xl font-semibold tracking-tight text-zinc-50">
        <TrendingIcon className="size-6 text-rising" />
        Rising now
      </h2>
      <ScrollRow label="rising stories" className="snap-x snap-mandatory">
        <ul className="flex w-max gap-4">
          {/* a phone shows two and a bit: those are what the page is waiting for */}
          {items.map((item, i) => (
            <ShelfCard key={item.id} item={item} eager={i < 3} />
          ))}
        </ul>
      </ScrollRow>
    </section>
  );
}
