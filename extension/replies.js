// The comments under one Reddit or Threads post, parsed from the pages those sites send a signed-in reader.
// Made from each site's known page shape, not from a captured account: every parser says what it found when it finds nothing.

import { parseHTML } from "./vendor/x-signer.js";

const MAX = 300;
const DEPTH = 5;
const jsonBlocks = (html) =>
  [...html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)].flatMap(([, block]) => {
    try {
      return [JSON.parse(block)];
    } catch {
      return [];
    }
  });
const iso = (seconds) => (seconds > 0 ? new Date(seconds * 1000).toISOString() : null);

function address(url, hosts, path) {
  if (typeof url !== "string" || !URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === "https:" && hosts.includes(u.hostname) ? path.exec(u.pathname) : null;
}

/** Flat rows naming their parent, as a tree; rows too deep or without a loaded parent stay at the top. */
function tree(rows) {
  const nodes = new Map(rows.map((r) => [r.id, { author: r.author, text: r.text, publishedAt: r.publishedAt, score: r.score, replies: [] }]));
  const roots = [];
  for (const r of rows) (nodes.get(r.parent)?.replies ?? roots).push(nodes.get(r.id));
  return roots;
}

// ---- Threads ----

const THREADS_PATH = /^\/@[\w.]+\/post\/([\w-]+)\/?$/;

export const threadsPost = (url) => address(url, ["www.threads.com"], THREADS_PATH)?.[1] ?? null;

function threadsComment(post) {
  const author = post?.user?.username;
  const text = post?.caption?.text?.trim();
  return author && text ? { author: `@${author}`, text, publishedAt: iso(post.taken_at), score: post.like_count ?? 0, replies: [] } : null;
}

/** The post's own list of threads holds the post and then one thread per reply; other lists on the page are other posts. */
export function threadsReplies(html, code) {
  const blocks = jsonBlocks(html);
  const lists = [];
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value.edges) && value.edges.some((e) => e?.node?.thread_items)) lists.push(value.edges.map((e) => (e?.node?.thread_items ?? []).map((t) => t.post)));
    for (const [key, child] of Object.entries(value)) if (key !== "relatedPosts") walk(child);
  };
  blocks.forEach(walk);
  const own = lists.find((threads) => threads.some((posts) => posts.some((p) => p?.code === code)));
  if (!own) throw new Error(`Threads' page loaded, but the post's replies were not in it (${blocks.length} data blocks)`);
  const main = own.flat().find((p) => p?.code === code);
  const comments = [];
  for (const posts of own) {
    if (posts.some((p) => p?.code === code)) continue;
    const chain = posts.map(threadsComment).filter(Boolean).slice(0, DEPTH);
    for (let i = chain.length - 1; i > 0; i -= 1) chain[i - 1].replies.push(chain[i]);
    if (chain.length) comments.push(chain[0]);
  }
  return { text: main?.caption?.text?.trim() || null, comments: comments.slice(0, MAX) };
}

// ---- Reddit ----

const REDDIT_PATH = /^\/(?:r|user)\/([\w-]+)\/comments\/([a-z0-9]{1,16})(?:\/|$)/;

/** Where the comments of a post are read; null when the address is not a Reddit post's. */
export function redditThread(url) {
  const m = address(url, ["www.reddit.com"], REDDIT_PATH);
  return m ? `https://www.reddit.com/svc/shreddit/comments/r/${m[1]}/t3_${m[2]}?sort=confidence` : null;
}

/** The whole text of the post on its own page; null for a link or picture post. */
export function redditBody(html) {
  const { document } = parseHTML(html);
  const body = document.querySelector('shreddit-post [slot="text-body"]');
  return body ? [...body.querySelectorAll("p, li")].map((p) => p.textContent.trim()).filter(Boolean).join("\n\n") || null : null;
}

export function redditReplies(html) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const elements = [...document.querySelectorAll("shreddit-comment")];
  const rows = elements.slice(0, MAX).flatMap((el) => {
    const body = [...el.children].find((c) => c.getAttribute("slot") === "comment");
    const paragraphs = body ? [...body.querySelectorAll("p, li")].map((p) => p.textContent.trim()).filter(Boolean) : [];
    const text = paragraphs.join("\n\n") || (body?.textContent ?? "").trim();
    const author = el.getAttribute("author");
    const id = el.getAttribute("thingid");
    if (!author || !text || !id) return [];
    const at = Date.parse((el.getAttribute("created") ?? "").replace(/\+0000$/, "Z"));
    return [{ id, parent: el.getAttribute("parentid"), author: `u/${author}`, text, publishedAt: Number.isNaN(at) ? null : new Date(at).toISOString(), score: Number(el.getAttribute("score")) || 0 }];
  });
  if (rows.length === 0) throw new Error(`Reddit's page loaded, but no comments were in it (${elements.length} comment elements, ${html.length} characters)`);
  return tree(rows);
}
