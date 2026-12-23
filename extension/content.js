// Bridge between the Active News page and the extension's service worker. The page posts
// { type: "active-news:search", id, platform, query, sort, after }; the answer comes back as
// { type: "active-news:result", id, items, after } or { type: "active-news:result", id, error }.
// { type: "active-news:feed", id, platform, sort, after } asks for a live feed (x, instagram, facebook, quora, reddit, youtube) and is answered
// the same way. Only the page's own window can ask, and only for a search or a feed: the worker builds every URL itself.
document.documentElement.dataset.activeNewsExtension = "1";
document.documentElement.dataset.activeNewsSafeguard = "1"; // this version knows the Safeguard switch

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || (msg.type !== "active-news:search" && msg.type !== "active-news:feed") || typeof msg.id !== "string") return;
  const { id, platform, query, sort, after, fresh, safeguard } = msg;
  const ask = msg.type === "active-news:feed" ? { type: "feed", platform, sort, after, fresh, safeguard } : { type: "search", platform, query, sort, after, safeguard };
  chrome.runtime.sendMessage(ask, (reply) => {
    const answer = chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : reply ?? { error: "no answer" };
    window.postMessage({ ...answer, type: "active-news:result", id }, location.origin);
  });
});
