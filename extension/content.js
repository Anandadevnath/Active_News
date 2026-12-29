// Bridge between the Active News page and the extension's service worker. The page posts
// { type: "active-news:search", id, platform, query, sort, after }; the answer comes back as
// { type: "active-news:result", id, items, after } or { type: "active-news:result", id, error }.
// { type: "active-news:feed", id, platform, sort, kind, after } asks for a live feed (x, instagram, facebook, quora, reddit, youtube) and is answered
// the same way (`kind` "video": Facebook's Reels tab instead of its News Feed); { type: "active-news:status", id } answers { version, sessions }: which logins work and which platforms rest.
// { type: "active-news:replies", id, platform, url } answers { text, comments, images } for one post.
// { type: "active-news:profile", id, platform, url, author, after } answers { items, after }: the posts of whoever wrote that post.
// Only the page's own window can ask, and only for these: the worker builds every URL itself.
document.documentElement.dataset.activeNewsExtension = "1";
document.documentElement.dataset.activeNewsSafeguard = "1"; // this version knows the Safeguard switch
document.documentElement.dataset.activeNewsProfiles = "x instagram reddit facebook threads quora"; // the platforms whose profiles this version reads
document.documentElement.dataset.activeNewsReplies = "x reddit threads"; // the platforms whose replies this version reads

const ASKS = new Map([["active-news:search", "search"], ["active-news:feed", "feed"], ["active-news:status", "status"], ["active-news:replies", "replies"], ["active-news:profile", "profile"]]);

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  const type = ASKS.get(msg?.type);
  if (!type || typeof msg.id !== "string") return;
  const { id, platform, query, sort, kind, after, fresh, safeguard, url, author } = msg;
  const reply = (answer) => window.postMessage({ ...answer, type: "active-news:result", id }, location.origin);
  try {
    chrome.runtime.sendMessage({ type, platform, query, sort, kind, after, fresh, safeguard, url, author }, (answer) => {
      if (chrome.runtime.lastError) console.warn(`[extension] ${chrome.runtime.lastError.message}`);
      reply(answer ?? { error: "The extension stopped before it answered: try again" });
    });
  } catch {
    reply({ error: "The extension was updated or turned off: reload this page" }); // this page still runs the old copy
  }
});
