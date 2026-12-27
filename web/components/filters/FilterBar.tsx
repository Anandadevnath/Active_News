"use client";

import { KINDS, sortsFor, type Filter, type Kind, type Sort } from "@/lib/types";

import { CloseIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const KIND_LABEL: Record<Kind, string> = { video: "Videos", post: "Posts" };
const SORTS: { sort: Sort; label: string; title: string }[] = [
  { sort: "hot", label: "Hot", title: "Most talked about right now" },
  { sort: "rising", label: "Rising", title: "Gaining attention fastest" },
  { sort: "top", label: "Top today", title: "Most liked in the last 24 hours" },
  { sort: "discussed", label: "Most discussed", title: "Most comments and replies" },
  { sort: "latest", label: "Latest", title: "Newest posts first" },
];
const PILL = `shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap aria-pressed:bg-white aria-pressed:text-ink ${FOCUS}`;
const PLAIN = `${PILL} text-zinc-400 hover:bg-white/10 hover:text-white`;

interface FilterTag {
  label: string;
  remove: () => void;
}

interface FilterBarProps {
  filter: Filter;
  searching: boolean;
  kind: Kind | undefined;
  sort: Sort;
  tags: FilterTag[];
  onKind: (kind: Kind | undefined) => void;
  onSort: (sort: Sort) => void;
  /** A pointer is on a pill: its view may be read ahead. */
  onPrefetch: (next: { kind?: Kind; sort?: Sort }) => void;
}

/** Everything that narrows or orders the stories, in one place above them: type, sort, and what is active. */
export function FilterBar({ filter, searching, kind, sort, tags, onKind, onSort, onPrefetch }: FilterBarProps) {
  const sorts = sortsFor(filter, searching);
  return (
    <div className="mb-6 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4 overflow-x-auto p-1 [scrollbar-width:none]">
        <div role="group" aria-label="Story type" className="flex gap-1">
          {[undefined, ...KINDS].map((k) => (
            <button key={k ?? "all"} type="button" className={PLAIN} aria-pressed={kind === k} onClick={() => onKind(k)} onPointerEnter={() => onPrefetch({ kind: k })}>
              {k ? KIND_LABEL[k] : "All"}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Sort by" className="flex gap-1">
          {SORTS.filter((s) => sorts.includes(s.sort)).map((s) => (
            <button key={s.sort} type="button" className={PLAIN} aria-pressed={sort === s.sort} title={s.title} onClick={() => onSort(s.sort)} onPointerEnter={() => onPrefetch({ sort: s.sort })}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {tags.length > 0 && (
        <ul aria-label="Active filters" className="flex flex-wrap gap-2 px-1">
          {tags.map((t) => (
            <li key={t.label}>
              <button type="button" onClick={t.remove} aria-label={`Remove filter ${t.label}`} className={`flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-400/40 px-3 py-1 text-xs text-sky-200 hover:bg-sky-400/10 ${FOCUS}`}>
                {t.label}
                <CloseIcon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
