"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";

import { suggestNews } from "@/lib/api";
import { addRecentSearch, clearRecentSearches, recentSearches } from "@/lib/recent";
import { PLATFORM_LABEL, type Filter, type Suggestion } from "@/lib/types";

import { CloseIcon, SearchIcon } from "@/components/icons";
import { FOCUS } from "@/components/platformStyle";

const SUGGEST_DEBOUNCE_MS = 150; // one pool scan per typing pause, not per keystroke
const SUGGEST_MIN_CHARS = 2;

interface SearchBoxProps {
  inputRef: RefObject<HTMLInputElement | null>;
  draft: string; // what the box shows
  query: string; // what is being searched
  filter: Filter;
  onDraft: (value: string) => void;
  onSearch: (query: string) => void;
  onClear: () => void;
}

/** The header search: an empty box offers recent searches, typing offers titles already collected. */
export function SearchBox({ inputRef, draft, query, filter, onDraft, onSearch, onClear }: SearchBoxProps) {
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // highlighted row
  const timer = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);

  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    abort.current?.abort();
  };
  useEffect(() => stop, []);

  const showingRecent = draft.trim() === "";
  const rows = showingRecent ? recent.map((title) => ({ title, platform: null })) : sugs;
  const shown = open && rows.length > 0;

  const show = () => {
    setRecent(recentSearches());
    setActive(-1);
    setOpen(true);
  };

  const onChange = (value: string) => {
    onDraft(value);
    show();
    stop();
    const q = value.trim();
    if (q.length < SUGGEST_MIN_CHARS) {
      setSugs([]);
      return;
    }
    timer.current = window.setTimeout(() => {
      const ac = new AbortController();
      abort.current = ac;
      suggestNews(q, filter, ac.signal)
        .then((res) => {
          setSugs(res.suggestions);
          setActive(-1);
        })
        .catch(() => undefined); // aborted or failed: the list just stays as it is, submitting still works
    }, SUGGEST_DEBOUNCE_MS);
  };

  const search = (value: string) => {
    stop();
    setSugs([]);
    setOpen(false);
    if (value) addRecentSearch(value);
    onDraft(value);
    onSearch(value);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    search(draft.trim());
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") return setOpen(false);
    if (!shown) {
      if (e.key === "ArrowDown") show();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a < 0 && step < 0 ? rows.length - 1 : (a + step + rows.length) % rows.length));
    } else if (e.key === "Enter" && active >= 0 && rows[active]) {
      e.preventDefault(); // pick the highlighted row instead of submitting the raw draft
      search(rows[active].title);
    }
  };

  return (
    <form className="relative mx-auto flex h-10 max-w-160 min-w-0 flex-1 items-stretch" role="search" onSubmit={onSubmit}>
      {/* open, the pill and the list below it are one panel */}
      <div className={`flex min-w-0 flex-1 items-center gap-1 border px-1.5 transition-colors ${shown ? "rounded-t-lg border-white/15 border-b-transparent bg-black/40 backdrop-blur-xl" : "rounded-lg border-white/15 bg-transparent hover:bg-white/5 focus-within:border-white/35"}`}>
        <button type="submit" aria-label="Search" disabled={!draft.trim()} className={`grid size-8 shrink-0 place-items-center rounded-md text-zinc-400 enabled:hover:bg-white/10 enabled:hover:text-white ${FOCUS}`}>
          <SearchIcon className="size-4.5" />
        </button>
        <input
          ref={inputRef}
          type="search"
          value={draft}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={show}
          onClick={show}
          onBlur={() => setOpen(false)}
          placeholder="Search any topic or question"
          aria-label="Search every platform"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls="search-suggestions"
          aria-activedescendant={shown && active >= 0 ? `sug-${active}` : undefined}
          role="combobox"
          maxLength={120}
          className="min-w-0 flex-1 bg-transparent text-[15px] text-zinc-100 outline-none placeholder:text-zinc-500 [&::-webkit-search-cancel-button]:hidden"
        />
        {(draft || query) && (
          <button type="button" onClick={onClear} aria-label="Clear search" className={`grid size-8 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-white ${FOCUS}`}>
            <CloseIcon className="size-5" />
          </button>
        )}
      </div>
      {shown && (
        // keep the input's focus, so blur does not close the list before the click lands
        <div onMouseDown={(e) => e.preventDefault()} className="absolute inset-x-0 top-full z-40 rounded-b-lg border border-t-0 border-white/15 bg-black/40 pb-1.5 backdrop-blur-xl shadow-2xl shadow-black">
          {showingRecent && (
            <div className="flex items-center justify-between border-t border-white/10 pt-2 pr-2.5 pb-1 pl-4 text-xs text-zinc-500">
              Recent searches
              <button
                type="button"
                onClick={() => {
                  clearRecentSearches();
                  setRecent([]);
                }}
                className={`cursor-pointer rounded-md px-2 py-0.5 hover:bg-white/10 hover:text-white ${FOCUS}`}
              >
                Clear
              </button>
            </div>
          )}
          <ul id="search-suggestions" className={showingRecent ? "" : "border-t border-white/10 pt-1.5"} role="listbox" aria-label={showingRecent ? "Recent searches" : "Search suggestions"}>
            {rows.map((row, i) => (
              <li
                key={`${row.platform}-${row.title}`}
                id={`sug-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => search(row.title)}
                className={`mx-1.5 flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm ${i === active ? "bg-white/10 text-white" : "text-zinc-300"}`}
              >
                <SearchIcon className="size-3.5 shrink-0 text-zinc-500" />
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
                {row.platform && <span className="shrink-0 text-xs text-zinc-500">{PLATFORM_LABEL[row.platform]}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
