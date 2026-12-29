import { SignedOut, noteLogin, safeguardOn, sessions, setSafeguard } from "./guard.js";
import { instagramProfile, instagramFeed, instagramSearch } from "./instagram-net.js";
import { facebookProfile, facebookFeed, facebookSearch } from "./facebook-net.js";
import { quoraProfile, quoraFeed, quoraSearch } from "./quora-net.js";
import { redditProfile, redditFeed, redditSearch, redditReplies } from "./reddit-net.js";
import { youtubeFeed, youtubeSearch } from "./youtube-net.js";
import { xProfile, xFeed, xReplies, xSearch } from "./x-net.js";
import { threadsProfile, threadsFeed, threadsSearch, threadsReplies } from "./threads-net.js";

const MAX_QUERY = 200;
const READERS = new Map([
  ["x", { feed: xFeed, search: xSearch, replies: xReplies, profile: xProfile }],
  ["instagram", { feed: instagramFeed, search: instagramSearch, profile: instagramProfile }],
  ["facebook", { feed: facebookFeed, search: facebookSearch, profile: facebookProfile }],
  ["quora", { feed: quoraFeed, search: quoraSearch, profile: quoraProfile }],
  ["reddit", { feed: redditFeed, search: redditSearch, replies: redditReplies, profile: redditProfile }],
  ["youtube", { feed: youtubeFeed, search: youtubeSearch }],
  ["threads", { feed: threadsFeed, search: threadsSearch, replies: threadsReplies, profile: threadsProfile }],
]);

// X, Instagram, Facebook and Quora check where a request comes from: the extension's own requests to them say they come from the
// site itself, as the web app's do (Quora's says its search page: from its home page, an account that has not picked
// its topics yet gets an empty feed). Only requests this extension starts are changed, and the videos an Active News page
// plays: never the reader's browsing.
const APP_SITES = chrome.runtime.getManifest().content_scripts[0].matches.map((m) => /^\w+:\/\/(?:\*\.)?([^/:]+)/.exec(m)[1]);
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1, 2, 3, 4, 5, 6, 7],
  addRules: [
    ["x.com", "https://x.com", "https://x.com/home"],
    ["instagram.com", "https://www.instagram.com", "https://www.instagram.com/"],
    ["facebook.com", "https://www.facebook.com", "https://www.facebook.com/"],
    ["quora.com", "https://www.quora.com", "https://www.quora.com/search"],
    ["youtube.com", "https://www.youtube.com", "https://www.youtube.com/"],
    ["threads.com", "https://www.threads.com", "https://www.threads.com/"],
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
  })).concat({
    // Facebook's and Instagram's file servers refuse a video to every page but their own sites'. Chrome applies this only
    // where host_permissions names both the file server and the page
    id: 7,
    priority: 1,
    action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: "https://www.facebook.com/" }] },
    condition: { requestDomains: ["fbcdn.net", "cdninstagram.com"], initiatorDomains: APP_SITES, resourceTypes: ["media"] },
  }),
});

async function read({ type, platform, query, sort, kind, after, fresh, url, author }) {
  const reader = READERS.get(platform);
  if (!reader) throw new Error(`unsupported platform: ${platform}`);
  if (type === "replies") {
    if (!reader.replies) throw new Error(`no replies for ${platform}`);
    return reader.replies({ url }); // the reader checks the address before anything is asked
  }
  if (type === "profile") {
    if (!reader.profile) throw new Error(`no profiles for ${platform}`);
    return reader.profile({ url, author, after: typeof after === "string" ? after : null }); // the reader builds the address itself
  }
  // the page checks for new posts every 3 min: Safeguard answers from its saved page
  if (type === "feed") return reader.feed({ after, sort, kind, fresh: fresh === true && !safeguardOn() });
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY) throw new Error("bad query");
  return reader.search({ query: query.trim(), sort, after: typeof after === "string" ? after : null });
}

async function answer(msg) {
  try {
    if (msg.type === "status") return { version: chrome.runtime.getManifest().version, sessions: await sessions() };
    const page = await read(msg);
    await noteLogin(msg.platform, true);
    return page;
  } catch (err) {
    if (err instanceof SignedOut) await noteLogin(msg.platform, false).catch(() => {}); // the reader gets the error either way
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !["search", "feed", "status", "replies", "profile"].includes(msg?.type)) return false;
  setSafeguard(msg.safeguard === true);
  answer(msg).then(sendResponse);
  return true; // answers asynchronously
});
