import { instagramFeed, instagramSearch } from "./instagram-net.js";
import { feedUrl, searchUrl, toNewsItems } from "./reddit.js";
import { facebookFeed, facebookSearch } from "./facebook-net.js";
import { xFeed, xSearch } from "./x-net.js";

// Polite: one Reddit request at a time, at least GAP_MS apart, only when the reader searches or scrolls.
const GAP_MS = 3_000;
const MAX_QUERY = 200;
const CACHE_MS = 5 * 60_000;
const FEED_CACHE_MS = 30_000; // the live feed stays under a minute old
const CACHE_MAX = 50;
const cache = new Map(); // url -> { at, answer }: the same page asked twice (a re-render) costs no request
let queue = Promise.resolve();
let lastAt = 0;

// X, Instagram and Facebook check where a request comes from: the extension's own requests to them say they come from the
// site itself, as the web app's do. Only requests this extension starts are changed, never the reader's browsing.
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1, 2, 3],
  addRules: [
    ["x.com", "https://x.com", "https://x.com/home"],
    ["instagram.com", "https://www.instagram.com", "https://www.instagram.com/"],
    ["facebook.com", "https://www.facebook.com", "https://www.facebook.com/"],
  ].map(([domain, origin, referer], i) => ({
    id: i + 1,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [
        { header: "origin", operation: "set", value: origin },
        { header: "referer", operation: "set", value: referer },
      ],
    },
    condition: { requestDomains: [domain], initiatorDomains: [chrome.runtime.id], resourceTypes: ["xmlhttprequest"] },
  })),
});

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
  if (platform !== "reddit" && platform !== "instagram" && platform !== "x" && platform !== "facebook") return { error: `unsupported platform: ${platform}` };
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY) return { error: "bad query" };
  if (platform === "facebook") return facebookSearch({ query: query.trim(), after: typeof after === "string" ? after : null });
  if (platform === "x") return xSearch({ query: query.trim(), sort, after: typeof after === "string" ? after : null });
  if (platform === "instagram") return instagramSearch({ query: query.trim(), after: typeof after === "string" ? after : null });
  return listing(searchUrl(query.trim(), sort, typeof after === "string" ? after : null), CACHE_MS);
}

function feed({ platform, sort, after, fresh }) {
  if (platform === "facebook") return facebookFeed({ after, fresh: fresh === true });
  if (platform === "x") return xFeed({ after, fresh: fresh === true });
  if (platform === "instagram") return instagramFeed({ after, fresh: fresh === true });
  if (platform !== undefined && platform !== "reddit") return Promise.resolve({ error: `unsupported platform: ${platform}` });
  return listing(feedUrl(sort, typeof after === "string" ? after : null), FEED_CACHE_MS);
}

async function listing(url, maxAge) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < maxAge) return hit.answer;
  const json = await politeFetch(url);
  const answer = { items: toNewsItems(json), after: json?.data?.after ?? null };
  cache.set(url, { at: Date.now(), answer });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return answer;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || (msg?.type !== "search" && msg?.type !== "feed")) return false;
  (msg.type === "feed" ? feed(msg) : search(msg)).then(sendResponse, (err) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
  return true; // answers asynchronously
});
