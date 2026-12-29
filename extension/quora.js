// Quora web JSON -> Active News NewsItem, and the Quora requests the worker sends: the reader's own home feed
// (MultifeedQuery) and Quora's answer search (SearchResultsListQuery), as the web app sends them.

import { clip, scoreRaw } from "./util.js";

export const WEB = "https://www.quora.com";
export const FEED_QUERY = "MultifeedQuery";
export const FEED_HASH = "3136705773f37943b29c76d3edd64b87fa4fce371ef5f5b57796069cf7e1b864"; // current web build
export const SEARCH_QUERY = "SearchResultsListQuery";
export const SEARCH_HASH = "3fd59653dcbbb8503e010e6302429b3e72a77d067e11f28c3b3fbb61e54d492b";
const PAGE_COUNT = 10; // stories asked per request; Quora adds ads and prompts, which are dropped

export const graphqlUrl = (queryName) => `${WEB}/graphql/gql_para_POST?q=${queryName}`;

/** The form key Quora's web app sends with its queries, read from the logged-in start page; null when logged out. */
export function formKey(html) {
  return /"isLoggedIn"\s*:\s*true/.test(html) ? (html.match(/"formkey"\s*:\s*"([^"]+)"/)?.[1] ?? null) : null;
}

/** Quora answers 403 both to a signed-out reader (its own sign-in page) and with a security check. */
export const isSignInPage = (html) => /<title>[^<]*Sign in to continue/i.test(html);

/** The JSON body for one page of the reader's home feed; `shown` is how many stories the earlier pages held. */
export function feedBody({ shown, cursor }) {
  return JSON.stringify({
    queryName: FEED_QUERY,
    variables: {
      first: PAGE_COUNT,
      multifeedAfter: cursor,
      multifeedNumBundlesOnClient: shown,
      multifeedPage: "home_page",
      pageData: 0,
      injectionType: null,
      injectionData: null,
      filterStoryType: null,
      filterStoryOid: null,
      showLiveBanner: false,
    },
    extensions: { hash: FEED_HASH },
  });
}

/** The JSON body for one page of an answer search. */
export function searchBody(query, cursor) {
  return JSON.stringify({
    queryName: SEARCH_QUERY,
    variables: { query, disableSpellCheck: null, resultType: "answer", author: null, time: "all_times", sortOrder: "relevance", first: PAGE_COUNT, after: cursor, tribeId: null, tid: null },
    extensions: { hash: SEARCH_HASH },
  });
}

/** `f:<shown>:<cursor>` -> its parts; null = the first page; undefined = refused. */
export function parseFeedCursor(after) {
  if (after === null || after === undefined) return { shown: 0, cursor: null };
  const m = /^f:(\d{1,6}):(\d{1,30})$/.exec(after);
  return m ? { shown: Number(m[1]), cursor: m[2] } : undefined;
}

/** `s:<cursor>` -> the cursor; null = the first page; undefined = refused. */
export function parseSearchCursor(after) {
  if (after === null || after === undefined) return null;
  return /^s:(\d{1,6})$/.exec(after)?.[1];
}

/** An answer's first JSON line; throws Quora's own error message (a changed query id also answers 200). */
export function firstLine(text) {
  const json = JSON.parse(text.split("\n")[0]);
  if (json?.errors?.length) throw new Error(`Quora: ${String(json.errors[0]?.message ?? "error").slice(0, 160)}`);
  return json;
}

// ---- parsing ----

/** Quora's rich text (a JSON string of sections and spans) as plain text, its first picture and its first link preview. */
function richText(json) {
  let sections = [];
  try {
    sections = JSON.parse(json ?? "null")?.sections ?? [];
  } catch {} // not rich text: no text
  const spans = sections.flatMap((s) => s.spans ?? []);
  const image = spans.find((s) => s.modifiers?.image && !s.modifiers.is_deleted && !s.modifiers.is_sensitive)?.modifiers.image;
  return {
    text: sections.map((s) => (s.spans ?? []).map((x) => x.text ?? "").join("")).join(" ").replaceAll("\ufffc", "").trim(),
    image: typeof image === "string" && image.startsWith("https://") ? image : null,
    snippet: spans.find((s) => s.modifiers?.embed?.snippet)?.modifiers.embed.snippet ?? "",
  };
}

/** An absolute https link on quora.com or one of its Spaces; null for anything else. */
function quoraUrl(path) {
  if (typeof path !== "string" || !URL.canParse(path, WEB)) return null;
  const url = new URL(path, WEB);
  return url.protocol === "https:" && /(^|\.)quora\.com$/.test(url.hostname) ? url.href : null;
}

function authorName(author) {
  const name = author?.isAnon ? null : author?.names?.[0];
  if (!name) return "";
  const parts = [name.givenName, name.familyName];
  return (name.reverseOrder ? parts.reverse() : parts).filter(Boolean).join(" ");
}

/** An answer or a Space/profile post as a story; null when deleted or without a link. */
export function parseEntry(entry) {
  const url = quoraUrl(entry?.url);
  if (!url || entry.isDeleted) return null;
  const body = richText(entry.content);
  const text = body.text || body.snippet;
  const author = authorName(entry.author);
  const title = clip(richText(entry.question?.title ?? entry.title).text || text, 140) || (author ? `${author} on Quora` : "Quora post");
  const picture = entry.author?.isAnon ? null : entry.author?.profileImageUrl;
  const metrics = {};
  if (entry.numUpvotes) metrics.score = entry.numUpvotes;
  if (entry.numDisplayComments) metrics.comments = entry.numDisplayComments;
  if (entry.numViews) metrics.views = entry.numViews;
  const description = clip(text);
  return {
    platform: "quora",
    title,
    url,
    author,
    ...(typeof picture === "string" && picture.startsWith("https://") && { avatar: picture }),
    description: description === title ? "" : description,
    publishedAt: Number.isFinite(entry.creationTime) ? new Date(entry.creationTime / 1000).toISOString() : null, // microseconds
    discussionUrl: null,
    video: null,
    thumbnail: body.image,
    metrics,
  };
}

/** The answers and posts one feed or search node holds; none for ads, prompts and the rest. */
function entriesOf(node) {
  if (node?.__typename === "PostBundle") return (node.stories ?? []).map((s) => s.post);
  if (node?.__typename === "AnswersBundle") return (node.bundleConnection?.edges ?? []).map((e) => e.node?.answer);
  if (node?.__typename === "QuestionSearchPageResult") return [node.previewAnswer];
  return [];
}

function toPage(connection, prefix, now) {
  if (!Array.isArray(connection?.edges)) throw new Error("Quora sent an unexpected answer");
  const seen = new Set();
  const posts = connection.edges.flatMap((e) => entriesOf(e.node)).map(parseEntry).filter((i) => i !== null && !seen.has(i.url) && seen.add(i.url));
  const { hasNextPage, endCursor } = connection.pageInfo ?? {};
  return { items: scoreRaw(posts, now), next: hasNextPage && /^\d+$/.test(endCursor) ? `${prefix}:${endCursor}` : null };
}

/** A home feed answer as NewsItems plus the next cursor. */
export function feedItems(json, shown = 0, now = Date.now()) {
  const connection = json?.data?.multifeedObject?.multifeedConnection;
  return toPage(connection, `f:${shown + (connection?.edges?.length ?? 0)}`, now);
}

/** An answer-search answer as NewsItems plus the next cursor. */
export function searchItems(json, now = Date.now()) {
  return toPage(json?.data?.searchConnection, "s", now);
}
