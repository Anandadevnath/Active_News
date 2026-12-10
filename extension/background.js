import { searchUrl, toNewsItems } from "./reddit.js";

// Polite: one Reddit request at a time, at least GAP_MS apart, only when the reader searches or scrolls.
const GAP_MS = 3_000;
const MAX_QUERY = 200;
const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 50;
const cache = new Map(); // url -> { at, answer }: the same page asked twice (a re-render) costs no request
let queue = Promise.resolve();
let lastAt = 0;

function politeFetch(url) {
  const run = queue.then(async () => {
    const wait = lastAt + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    // the browser adds the reader's own reddit.com cookies; the extension never reads them
    const resp = await fetch(url, { credentials: "include", headers: { accept: "application/json" } });
    if (!resp.ok) throw new Error(`Reddit answered ${resp.status}`);
    return resp.json();
  });
  queue = run.catch(() => {});
  return run;
}

async function search({ platform, query, sort, after }) {
  if (platform !== "reddit") return { error: `unsupported platform: ${platform}` };
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY) return { error: "bad query" };
  const url = searchUrl(query.trim(), sort, typeof after === "string" ? after : null);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.answer;
  const listing = await politeFetch(url);
  const answer = { items: toNewsItems(listing), after: listing?.data?.after ?? null };
  cache.set(url, { at: Date.now(), answer });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return answer;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "search") return false;
  search(msg).then(sendResponse, (err) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
  return true; // answers asynchronously
});
