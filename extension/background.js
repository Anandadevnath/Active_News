import { safeguardOn, setSafeguard } from "./guard.js";
import { instagramFeed, instagramSearch } from "./instagram-net.js";
import { facebookFeed, facebookSearch } from "./facebook-net.js";
import { quoraFeed, quoraSearch } from "./quora-net.js";
import { redditFeed, redditSearch } from "./reddit-net.js";
import { youtubeFeed, youtubeSearch } from "./youtube-net.js";
import { xFeed, xSearch } from "./x-net.js";

const MAX_QUERY = 200;

// X, Instagram, Facebook and Quora check where a request comes from: the extension's own requests to them say they come from the
// site itself, as the web app's do (Quora's says its search page: from its home page, an account that has not picked
// its topics yet gets an empty feed). Only requests this extension starts are changed, never the reader's browsing.
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1, 2, 3, 4, 5],
  addRules: [
    ["x.com", "https://x.com", "https://x.com/home"],
    ["instagram.com", "https://www.instagram.com", "https://www.instagram.com/"],
    ["facebook.com", "https://www.facebook.com", "https://www.facebook.com/"],
    ["quora.com", "https://www.quora.com", "https://www.quora.com/search"],
    ["youtube.com", "https://www.youtube.com", "https://www.youtube.com/"],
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
  if (platform !== "instagram" && platform !== "x" && platform !== "facebook" && platform !== "quora" && platform !== "reddit" && platform !== "youtube") return { error: `unsupported platform: ${platform}` };
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY) return { error: "bad query" };
  const cursor = typeof after === "string" ? after : null;
  if (platform === "facebook") return facebookSearch({ query: query.trim(), after: cursor });
  if (platform === "quora") return quoraSearch({ query: query.trim(), after: cursor });
  if (platform === "youtube") return youtubeSearch({ query: query.trim(), after: cursor });
  if (platform === "reddit") return redditSearch({ query: query.trim(), sort, after: cursor });
  if (platform === "x") return xSearch({ query: query.trim(), sort, after: cursor });
  return instagramSearch({ query: query.trim(), after: cursor });
}

function feed({ platform, after, fresh }) {
  const anew = fresh === true && !safeguardOn(); // the page checks for new posts every 3 min: Safeguard answers from its saved page
  if (platform === "facebook") return facebookFeed({ after, fresh: anew });
  if (platform === "quora") return quoraFeed({ after, fresh: anew });
  if (platform === "youtube") return youtubeFeed({ after, fresh: anew });
  if (platform === "reddit") return redditFeed({ after, fresh: anew });
  if (platform === "x") return xFeed({ after, fresh: anew });
  if (platform === "instagram") return instagramFeed({ after, fresh: anew });
  return Promise.resolve({ error: `unsupported platform: ${platform}` });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || (msg?.type !== "search" && msg?.type !== "feed")) return false;
  setSafeguard(msg.safeguard === true);
  (msg.type === "feed" ? feed(msg) : search(msg)).then(sendResponse, (err) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
  return true; // answers asynchronously
});
