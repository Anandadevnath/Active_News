import { engagement } from "./heat.js";
import type { NewsItem, Sort } from "./types.js";

/** Hottest first. Ties (each platform's #1 is 100) are broken by platform rank, so platforms interleave. */
export function byHeat(a: NewsItem, b: NewsItem): number {
  return b.heat - a.heat || a.rank - b.rank || a.platform.localeCompare(b.platform);
}

/** Deterministic 0..1 from (seed, id): FNV-1a hash, so one reader's pages stay consistent. */
export function seededRandom(seed: number, id: string): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

const JITTER_FLOOR = 0.35; // a story keeps at least 35% of its heat when shuffled

/**
 * Per-visit order: heat scaled by a seeded random factor (rising stories always get a full share).
 * Hot stories still tend to lead, but every reload brings different ones up.
 */
export function shuffleByHeat(items: readonly NewsItem[], seed: number): NewsItem[] {
  return items
    .map((item) => ({ item, k: shuffleKey(item, seed) }))
    .sort((a, b) => b.k - a.k)
    .map(({ item }) => item);
}

const shuffleKey = (i: NewsItem, seed: number) => (i.rising ? i.heat : i.heat * (JITTER_FLOOR + (1 - JITTER_FLOOR) * seededRandom(seed, i.id)));

/**
 * shuffleByHeat(items, seed).slice(0, k) without shuffling everything: `items` must be sorted hottest first (byHeat).
 * A story's key lies between JITTER_FLOOR x heat and its heat, so the k hottest stories all score at least
 * JITTER_FLOOR x (k-th heat), and no story colder than that can reach the top k.
 */
export function topByShuffledHeat(items: readonly NewsItem[], seed: number, k: number): NewsItem[] {
  if (k <= 0) return [];
  if (k >= items.length) return shuffleByHeat(items, seed);
  const cutoff = JITTER_FLOOR * items[k - 1]!.heat * (1 - 1e-9); // a hair lower, against float rounding
  let end = k;
  while (end < items.length && items[end]!.heat >= cutoff) end += 1;
  return shuffleByHeat(items.slice(0, end), seed).slice(0, k);
}

/** How many interleave rounds give at least n stories from lists of these lengths (all of them if there are fewer). */
export function roundsFor(lengths: readonly number[], n: number): number {
  let lo = 0;
  let hi = Math.max(0, ...lengths);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const count = lengths.reduce((sum, len) => sum + Math.min(len, mid), 0);
    if (count >= n) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** One story from each list per round (hottest first within the round). */
export function interleave(lists: readonly (readonly NewsItem[])[]): NewsItem[] {
  const rounds = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: rounds }, (_, r) => lists.flatMap((l) => (l[r] ? [l[r]] : [])).sort(byHeat)).flat();
}

export const timeOf = (i: NewsItem): number => (i.publishedAt ? Date.parse(i.publishedAt) || 0 : 0);

/** Newest first; undated stories last, hottest first among equals. */
export function byTime(a: NewsItem, b: NewsItem): number {
  return timeOf(b) - timeOf(a) || byHeat(a, b);
}

/** The order of every sort but hot (which shuffles per visit); fresh windows count back from `now`. */
export function orderOf(sort: Exclude<Sort, "hot">, now: number): (a: NewsItem, b: NewsItem) => number {
  const fresh = (i: NewsItem, hours: number) => (timeOf(i) > now - hours * 3_600_000 ? 1 : 0);
  if (sort === "latest") return byTime;
  if (sort === "rising") return (a, b) => Number(b.rising) - Number(a.rising) || fresh(b, 6) - fresh(a, 6) || byHeat(a, b);
  if (sort === "top") return (a, b) => fresh(b, 24) - fresh(a, 24) || engagement(b.metrics) - engagement(a.metrics) || byHeat(a, b);
  return (a, b) => (b.metrics.comments ?? 0) - (a.metrics.comments ?? 0) || byHeat(a, b);
}

// question and filler words: "why is rice price rising" searches for "rice price rising"
const STOP_WORDS = new Set(
  "a an the is are was were be been am do does did can could should would will may might i me my you your it its this that these those of to in on at by for from with about and or but what whats why how who which when where".split(" "),
);

// marks belong to their letters (বাংলাদেশ and हिंदी would fall apart into single letters); "c++" and "c#" are words too
const WORD = /[\p{L}\p{M}\p{N}'’]+(?:\+\+|#(?![\p{L}\p{N}]))?/gu;

/** Every word of the query in order, lower-case, without punctuation around it, and where it stands in the query. */
function wordsOf(query: string): { word: string; start: number; end: number }[] {
  return [...query.toLowerCase().matchAll(WORD)]
    .map((m) => ({ word: m[0].replace(/’/g, "'").replace(/^'+|'+$/g, ""), start: m.index, end: m.index + m[0].length }))
    .filter((w) => w.word);
}

/** The words that carry a query's meaning, lower-case, without punctuation or question words. */
export function keywords(query: string): string[] {
  const words = wordsOf(query).map((w) => w.word);
  const kept = words.filter((w) => !STOP_WORDS.has(w));
  return kept.length > 0 ? kept : words;
}

/** The query's small words, which a platform may ignore: "how to learn rust" -> how, to. */
export function smallWords(query: string): string[] {
  const kws = keywords(query);
  return wordsOf(query).map((w) => w.word).filter((w) => !kws.includes(w));
}

/** The query from its first keyword to its last, as typed: "the last of us" -> "last of us", "how to learn rust" -> "learn rust". */
function phraseOf(query: string): string {
  const kws = keywords(query);
  const words = wordsOf(query).filter((w) => kws.includes(w.word));
  return words.length > 0 ? query.toLowerCase().slice(words[0]!.start, words.at(-1)!.end) : "";
}

const QUESTION_WORDS = new Set("how what whats why who which when where is are can could do does did should will would".split(" "));

/**
 * A question ("how to learn rust") or two subjects joined by a small word ("war in ukraine"): its words count in any
 * order. A name ("one piece", "game of thrones", "where winds meet") counts only as it is written.
 */
function isTopic(query: string): boolean {
  const words = wordsOf(query).map((w) => w.word);
  if (QUESTION_WORDS.has(words[0] ?? "") && STOP_WORDS.has(words[1] ?? "")) return true;
  const between = wordsOf(phraseOf(query)).map((w) => w.word).filter((w) => STOP_WORDS.has(w));
  return between.length > 0 && !between.includes("of");
}

/** What to ask a platform's own search for: a name with its small words, anything else by its keywords. */
export function searchText(query: string): { text: string; name: boolean } {
  const kws = keywords(query);
  const typed = wordsOf(phraseOf(query)).map((w) => w.word);
  const name = kws.length <= 2 && typed.length > 1 && !isTopic(query);
  return { text: (name ? typed : kws).join(" "), name };
}

// Generic words of how-to questions ("how to make X", "best free X"): kept when they match, dropped first when nothing does
const WEAK_WORDS = new Set(
  "make makes making made get gets getting got use using used create creating build building start starting find finding best good better top new easy easily free own way ways need want help learn learning guide tutorial tips step steps really actually just still even much many more most some any all there here then than so very too also like know think thing things people someone anyone something anything".split(" "),
);

/** Keywords in the order they are given up: topic words first (as typed), generic words last. */
export function dropOrder(kws: readonly string[]): string[] {
  return [...kws.filter((k) => !WEAK_WORDS.has(k)), ...kws.filter((k) => WEAK_WORDS.has(k))];
}

export const escapeRegExp = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Latin accents off, so "pokemon" finds "Pokémon"; in other scripts the marks are part of the word. */
export const foldAccents = (s: string) => (/[\u0080-\uffff]/.test(s) ? s.normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC") : s);

/** The keyword as a whole word, or its plural ("llm" finds "LLMs"), never the start of a longer word ("ado" not "adopts"). */
export const wordPattern = (k: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(k)}(?:s|es|'s)?(?![\\p{L}\\p{N}])`, flags);

// apostrophes are optional, straight or curly: "assassins creed" finds "Assassin’s Creed"; so is a gap before a number: "gta6" finds "GTA 6"
const wordSource = (w: string) =>
  escapeRegExp(w).replace(/(\p{L}{2})(?=\p{N})/gu, "$1[^\\p{L}\\p{N}.!?]*").replace(/'/g, "['’]?").replace(/(?<!\?)s$/, "['’]?s");

/** The keyword starts a word somewhere in the text ("price" also matches "prices"). */
const wordStart = (k: string) => new RegExp(`(^|[\\W_])${wordSource(k)}`, "iu");

/** How many of the query's keywords start a word in the text: ranks search results, best match first. */
export function relevance(text: string, query: string): number {
  const plain = foldAccents(text);
  return keywords(foldAccents(query)).filter((k) => wordStart(k).test(plain)).length;
}

/**
 * 1 when a keyword appears capitalized ("Ado", "ADO"), as a name does; 0 when it only appears lower-case, as a common
 * word does ("without further ado"). Breaks ties between equally relevant search results.
 */
export function namedMatch(text: string, query: string): number {
  const capitalized = (k: string) =>
    [...text.matchAll(wordPattern(k, "giu"))].some(([m]) => m[0] !== m[0]!.toLowerCase()); // "Ado" yes, "Adopt" no
  return keywords(query).some(capitalized) ? 1 : 0;
}

/** One or two keywords: the name as typed or without its small words; a topic's two words also apart, in any order. */
function shortQueryTest(query: string, kws: readonly string[]): (text: string) => boolean {
  const phrases = [phraseOf(query), kws.join(" ")];
  // "president of bangladesh" is also the "Bangladesh President"; "last of us" is not "US last week"
  if (kws.length === 2 && wordsOf(phraseOf(query)).length > 2 && kws.every((k) => k.length > 2)) phrases.push(`${kws[1]} ${kws[0]}`);
  const names = [...new Set(phrases)].map(phrasePattern);
  // generic words match by their start ("learn" finds "learning"), the rest whole ("war" is not "warm")
  const apart = kws.length === 2 && isTopic(query) ? kws.map((k) => (WEAK_WORDS.has(k) ? wordStart(k) : wordPattern(k, "iu"))) : null;
  return (text) => names.some((re) => re.test(text)) || (apart?.every((re) => re.test(text)) ?? false);
}

/**
 * Items matching the query. With three keywords or more, when none has them all, keywords are given up in dropOrder and
 * it tries again, down to two: "rice price rising" -> "rice price", "make anime website" -> "anime website" (not "make anime").
 */
export function filterByQuery<T>(items: readonly T[], text: (item: T) => string, query: string): T[] {
  const asked = foldAccents(query);
  const kws = keywords(asked);
  if (kws.length === 0) return [];
  const plain = items.map((item) => ({ item, text: foldAccents(text(item)) }));
  const keep = (test: (text: string) => boolean) => plain.filter((p) => test(p.text)).map((p) => p.item);
  if (kws.length <= 2) return keep(shortQueryTest(asked, kws));
  const order = dropOrder(kws).map(wordStart);
  for (let n = order.length; n >= 2; n -= 1) {
    const hits = keep((t) => order.slice(0, n).every((re) => re.test(t)));
    if (hits.length > 0) return hits;
  }
  return [];
}

export function dedupe(items: readonly NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
}

/** The phrase's words in order, whole (the last one also in its plural), with only spaces or punctuation between them. */
function phrasePattern(phrase: string): RegExp {
  const words = wordsOf(phrase);
  const source = words.map((w, n) => {
    if (n === 0) return wordSource(w.word);
    const between = phrase.slice(words[n - 1]!.end, w.start);
    // a sentence break parts two words, unless typed that way ("dr. stone", "node.js"); a hyphen and the gap before a number may be left out ("spiderman", "GTA6")
    const gap = /[.!?]/.test(between) ? "[^\\p{L}\\p{N}]+" : between === "-" || /^\p{N}/u.test(w.word) ? "[^\\p{L}\\p{N}.!?]*" : "[^\\p{L}\\p{N}.!?]+";
    return `${gap}${wordSource(w.word)}`;
  });
  const last = words.at(-1)?.word ?? "";
  const plural = last.length > 2 ? "(?:['’]?s)?" : ""; // "it" and "go" have no plural: "its", "goes"
  const end = /[+#]$/.test(last) ? "" : `${plural}(\\W|$)`; // "c++" also finds "C++26"
  return new RegExp(words.length > 0 ? `(^|\\W)${source.join("")}${end}` : "(?!)", "iu");
}

/**
 * The phrase appears as whole words, separated by spaces or punctuation ("one piece" matches "One  Piece!" and
 * "【Ado】シンカ" matches "ado シンカ", but "one of the best pieces" and "one big piece" do not match "one piece").
 */
export function containsPhrase(text: string, phrase: string): boolean {
  return phrasePattern(foldAccents(phrase).toLowerCase()).test(foldAccents(text));
}

/** The text has the query as typed, small words and all ("Game of Thrones"): such a result leads equally relevant ones. */
export const hasTyped = (text: string, query: string): boolean => containsPhrase(text, phraseOf(query));

export function isAuthor(author: string, query: string): boolean {
  return author.replace(/^@/, "").trim().toLowerCase() === query.trim().toLowerCase();
}
