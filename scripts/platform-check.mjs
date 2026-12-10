#!/usr/bin/env node
// Live check of every platform a running API serves: search finds results (1), the feed scrolls past
// --target stories with a title and link each (2), and search results are about the query (3); media= is the share
// with a picture or video. Exits 1 if any check fails.
//
//   node scripts/platform-check.mjs [--api URL] [--platforms a,b] [--only search|feed] [--target 1000] [--json FILE] [--queries JSON]
//
// It talks only to the API (default http://127.0.0.1:4000), so start the server first. Searches are spaced
// 2.2 s apart because /api/search allows 30 per minute per IP.
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    api: { type: "string", default: "http://127.0.0.1:4000" },
    platforms: { type: "string" },
    only: { type: "string" },
    target: { type: "string", default: "1000" },
    json: { type: "string" },
    queries: { type: "string" }, // '{"query": ["term", ...]}' in place of the built-in topics
  },
});

// query -> a result counts as relevant if its title, description, author or url contains one of these
const DEFAULT_QUERIES = {
  "where winds meet": ["where winds meet", "wherewindsmeet", "wwm"],
  "gta 6": ["gta", "grand theft auto"],
  "elden ring": ["elden ring", "eldenring", "nightreign"],
  spacex: ["spacex", "starship", "falcon 9"],
  "taylor swift": ["taylor swift", "taylorswift", "swifties"],
};
const QUERIES = args.queries ? JSON.parse(args.queries) : DEFAULT_QUERIES;
const MIN_RELEVANT = 0.8;
const SEARCH_GAP_MS = 2200;
const FEED_PAGE = 60;
const MAX_FEED_PAGES = 60;
const REQUEST_TIMEOUT_MS = 90_000;

/** Share of stories with a picture or video, and how many have no title or link: "is all the content showing". */
function contentOf(items) {
  const media = items.filter((i) => i.thumbnail || i.video).length;
  const broken = items.filter((i) => !i.title?.trim() || !/^https?:\/\//.test(i.url ?? "")).length;
  return { media: items.length ? media / items.length : 0, broken };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(path, params) {
  const url = `${args.api}${path}?${new URLSearchParams(params)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { ...body, error: `HTTP ${res.status}: ${body.error ?? ""}`.trim(), items: [] };
  } catch (err) {
    return { error: String(err), items: [] };
  }
}

const fold = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function isRelevant(item, terms) {
  const text = fold(`${item.title} ${item.description} ${item.author} ${item.url}`);
  const compact = text.replaceAll(" ", "");
  return terms.some((t) => text.includes(t) || compact.includes(t.replaceAll(" ", "")));
}

async function searchCheck(platform, query, terms) {
  const items = [];
  const errors = [];
  for (const page of [0, 1]) {
    const d = await get("/api/search", { q: query, platform, page, sort: "hot" });
    await sleep(SEARCH_GAP_MS);
    if (d.error) errors.push(d.error);
    for (const e of d.errors ?? []) errors.push(e.error);
    items.push(...(d.items ?? []));
    if (!d.hasMore) break;
  }
  const relevant = items.filter((i) => isRelevant(i, terms)).length;
  const share = items.length ? relevant / items.length : 0;
  const pass = items.length > 0 && errors.length === 0 && share >= MIN_RELEVANT;
  const misses = items.filter((i) => !isRelevant(i, terms)).map((i) => i.title.slice(0, 90));
  const content = contentOf(items);
  console.log(`${pass ? "PASS" : "FAIL"} search ${platform.padEnd(10)} ${JSON.stringify(query).padEnd(20)} n=${String(items.length).padStart(3)} relevant=${(100 * share).toFixed(1).padStart(5)}% media=${(100 * content.media).toFixed(0).padStart(3)}% broken=${content.broken}${errors.length ? ` error=${errors[0]}` : ""}`);
  for (const m of misses.slice(0, 3)) console.log(`       miss: ${m}`);
  return { platform, query, count: items.length, relevant, ...content, pass, errors: errors.slice(0, 2), misses: misses.slice(0, 5) };
}

async function feedCheck(platform, target) {
  const seen = new Map();
  const started = Date.now();
  let offset = 0;
  let pages = 0;
  let last = {};
  while (seen.size < target && pages < MAX_FEED_PAGES) {
    last = await get("/api/feed", { platform, offset, limit: FEED_PAGE, seed: 12345, sort: "hot" });
    pages += 1;
    if (last.error) break;
    const items = last.items ?? [];
    for (const i of items) seen.set(i.id, i);
    offset += items.length;
    if (!last.hasMore || items.length === 0) break;
  }
  const content = contentOf([...seen.values()]);
  const pass = seen.size >= target && content.broken === 0;
  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`${pass ? "PASS" : "FAIL"} feed   ${platform.padEnd(10)} unique=${seen.size} pages=${pages} secs=${secs} media=${(100 * content.media).toFixed(0)}% broken=${content.broken} hasMore=${last.hasMore}${last.error ? ` error=${last.error}` : ""}`);
  return { platform, unique: seen.size, pages, secs, ...content, hasMore: last.hasMore ?? null, error: last.error ?? null, pass };
}

async function main() {
  const status = await get("/api/status", {});
  if (status.error) throw new Error(`API not reachable at ${args.api}: ${status.error}`);
  const served = status.sources.map((s) => s.platform);
  const platforms = args.platforms ? args.platforms.split(",") : served;
  const unknown = platforms.filter((p) => !served.includes(p));
  if (unknown.length) throw new Error(`not served by this API: ${unknown.join(", ")} (served: ${served.join(", ")})`);

  const report = { api: args.api, at: new Date().toISOString(), search: [], feed: [] };
  if (args.only !== "feed") {
    for (const p of platforms) for (const [q, terms] of Object.entries(QUERIES)) report.search.push(await searchCheck(p, q, terms));
  }
  if (args.only !== "search") {
    report.feed = await Promise.all(platforms.map((p) => feedCheck(p, Number(args.target))));
  }
  if (args.json) writeFileSync(args.json, JSON.stringify(report, null, 1));

  const failed = [...report.search, ...report.feed].filter((r) => !r.pass);
  console.log(failed.length ? `\n${failed.length} check(s) failed` : "\nall checks passed");
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
