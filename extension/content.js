// Bridge between the Active News page and the extension's service worker. The page posts
// { type: "active-news:search", id, platform, query, sort, after }; the answer comes back as
// { type: "active-news:result", id, items, after } or { type: "active-news:result", id, error }.
// Only the page's own window can ask, and only for a search: the worker builds the Reddit URL itself.
document.documentElement.dataset.activeNewsExtension = "1";

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.type !== "active-news:search" || typeof msg.id !== "string") return;
  const { id, platform, query, sort, after } = msg;
  chrome.runtime.sendMessage({ type: "search", platform, query, sort, after }, (reply) => {
    const answer = chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : reply ?? { error: "no answer" };
    window.postMessage({ ...answer, type: "active-news:result", id }, location.origin);
  });
});
