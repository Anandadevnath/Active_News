import { instagramFeed, instagramSearch } from "./instagram-net.js";
import { facebookFeed, facebookSearch } from "./facebook-net.js";
import { xFeed, xSearch } from "./x-net.js";

const MAX_QUERY = 200;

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

async function search({ platform, query, sort, after }) {
  if (platform !== "instagram" && platform !== "x" && platform !== "facebook") return { error: `unsupported platform: ${platform}` };
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY) return { error: "bad query" };
  const cursor = typeof after === "string" ? after : null;
  if (platform === "facebook") return facebookSearch({ query: query.trim(), after: cursor });
  if (platform === "x") return xSearch({ query: query.trim(), sort, after: cursor });
  return instagramSearch({ query: query.trim(), after: cursor });
}

function feed({ platform, after, fresh }) {
  if (platform === "facebook") return facebookFeed({ after, fresh: fresh === true });
  if (platform === "x") return xFeed({ after, fresh: fresh === true });
  if (platform === "instagram") return instagramFeed({ after, fresh: fresh === true });
  return Promise.resolve({ error: `unsupported platform: ${platform}` });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || (msg?.type !== "search" && msg?.type !== "feed")) return false;
  (msg.type === "feed" ? feed(msg) : search(msg)).then(sendResponse, (err) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
  return true; // answers asynchronously
});
