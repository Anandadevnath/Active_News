// X requests with the reader's own x.com login, sent the way X's web app sends them. Read-only: nothing is
// posted, liked or followed. Request shapes mirror server/src/sources/x.ts.

import { FEED_MS, SAFE_FEED_MS, SAFE_SEARCH_MS, SignedOut, ask, cached, cookie, guard, keepFor, newestOr, signedIn, spacedQueue } from "./guard.js";
import { handleOf } from "./profile.js";
import { ClientTransaction, parseHTML } from "./vendor/x-signer.js";
import { API_DOC, APP_SHELL, BEARER, FALLBACK_FEATURES, FALLBACK_IDS, conversation, feedRequest, nextFeedCursor, parseFeedCursor, parseSearchCursor, queryId, repliesRequest, searchRequest, timelineItems, timelineOf } from "./x.js";

const GAP_MS = 2_000;
const DOC_TTL_MS = 6 * 3_600_000;
const SIGNER_TTL_MS = 60 * 60_000;
const SEARCH_MS = 2 * 60_000;
const queue = spacedQueue(GAP_MS);

/** X rotates its GraphQL query ids and feature flags with each web build: read them from the public document. */
async function operation(op, signal, refresh) {
  const doc = await cached("x:doc", DOC_TTL_MS, async () => {
    try {
      const api = await (await fetch(API_DOC, { credentials: "omit", signal })).json();
      const ops = Object.keys(FALLBACK_IDS);
      return {
        ids: Object.fromEntries(ops.map((o) => [o, queryId(api.graphql?.[o]?.queryId, FALLBACK_IDS[o])])),
        features: Object.fromEntries(ops.map((o) => [o, api.graphql?.[o]?.features ?? FALLBACK_FEATURES])),
      };
    } catch {
      return { ids: FALLBACK_IDS, features: Object.fromEntries(Object.keys(FALLBACK_IDS).map((o) => [o, FALLBACK_FEATURES])) };
    }
  }, refresh);
  return { id: doc.ids[op] ?? FALLBACK_IDS[op], features: doc.features[op] ?? FALLBACK_FEATURES };
}

/** The x-client-transaction-id every X request carries, signed with keys read from X's start page. */
async function transactionId(path, signal, refresh) {
  const keys = await cached("x:signer", SIGNER_TTL_MS, async () => {
    const html = await (await fetch(APP_SHELL, { credentials: "omit", signal, headers: { accept: "text/html" } })).text();
    const tx = await ClientTransaction.create(parseHTML(html).document);
    return tx.keys;
  }, refresh);
  const tx = new ClientTransaction(null);
  tx.keys = keys;
  return tx.generateTransactionId("GET", path);
}

async function graphql(op, variables) {
  const ct0 = await cookie("https://x.com", "ct0");
  if (!ct0) throw new SignedOut("x");
  return queue(async () => {
    const send = async (signal, refresh) => {
      const { id, features } = await operation(op, signal, refresh);
      const path = `/i/api/graphql/${id}/${op}`;
      const params = new URLSearchParams({ variables: JSON.stringify(variables), features: JSON.stringify(features) });
      return fetch(`https://x.com${path}?${params}`, {
        credentials: "include", // the browser adds the reader's x.com cookies
        signal,
        headers: {
          authorization: BEARER,
          "x-csrf-token": ct0,
          "x-twitter-auth-type": "OAuth2Session",
          "x-twitter-active-user": "yes",
          "x-twitter-client-language": "en",
          "x-client-transaction-id": await transactionId(path, signal, refresh),
          "content-type": "application/json",
        },
      });
    };
    const res = await ask(
      "x",
      async (signal) => {
        const first = await send(signal, false);
        if (first.status !== 404) return first;
        await guard("x");
        return send(signal, true); // a rotated query id or stale signing keys: re-read both once
      },
      ({ status }) => (status === 401 ? "out" : status === 403 ? "refused" : null),
    );
    const body = await res.json();
    if (!body?.data && body?.errors?.length) throw new Error(`X: ${body.errors[0]?.message ?? "error"}`);
    return body;
  });
}

/** One page of the X feed: the reader's "For you" timeline, or for Latest their "Following" one, newest first; then the topic lists. */
export async function xFeed({ after, sort, fresh = false }) {
  const position = parseFeedCursor(after, sort);
  if (!position) throw new Error("bad X cursor");
  const who = await signedIn("x");
  const read = async (at) => {
    const { op, variables } = feedRequest(at);
    const page = timelineItems(timelineOf(op, await graphql(op, variables)));
    return { items: page.items, after: nextFeedCursor(at, page.next) };
  };
  if (after) return read(position);
  const forYou = () =>
    cached(`x:top:${who}`, keepFor(FEED_MS, SAFE_FEED_MS), async () => {
      const page = await read(parseFeedCursor(null));
      if (page.items.length === 0) throw new Error("X returned an empty timeline: open x.com and check you are logged in");
      return page;
    }, fresh);
  return position.kind === "following" ? newestOr(`x:following:${who}`, () => read(position), forYou, fresh) : forYou();
}

/** Live topic search with the reader's own login: X's search (Top, or Latest for newest first), paged by X's cursor. */
export async function xSearch({ query, sort, after = null }) {
  const position = parseSearchCursor(after);
  if (!position) throw new Error("bad X cursor");
  const { op, variables } = searchRequest(query, position.cursor, sort);
  const read = async () => {
    const page = timelineItems(timelineOf(op, await graphql(op, variables)));
    return { items: page.items, after: page.next ? `c:${page.next}` : null };
  };
  return cached(`x:search:${await signedIn("x")}:${JSON.stringify(variables)}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), read);
}

/** The replies under one post, read when the reader opens it, and no more often than a search. */
export async function xReplies({ url }) {
  const request = repliesRequest(url);
  if (!request) throw new Error("bad X post address");
  const { op, id, variables } = request;
  return cached(`x:replies:${await signedIn("x")}:${id}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => conversation(await graphql(op, variables), id));
}

/** One account's own posts, as its profile page on X lists them. */
export async function xProfile({ author, after = null }) {
  const handle = handleOf(author);
  const position = parseSearchCursor(after);
  if (!handle || !position) throw new Error("bad X profile address");
  const who = await signedIn("x");
  const userId = await cached(`x:user:${handle}`, DOC_TTL_MS, async () => {
    const id = (await graphql("UserByScreenName", { screen_name: handle, withGrokTranslatedBio: false }))?.data?.user?.result?.rest_id;
    if (!id) throw new Error("X has no such account");
    return id;
  });
  return cached(`x:profile:${who}:${userId}:${position.cursor ?? ""}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), async () => {
    const variables = { userId, count: 20, includePromotedContent: false, withQuickPromoteEligibilityTweetFields: false, withVoice: true, ...(position.cursor ? { cursor: position.cursor } : {}) };
    const user = (await graphql("UserTweets", variables))?.data?.user?.result;
    const instructions = (user?.timeline ?? user?.timeline_v2)?.timeline?.instructions;
    if (!instructions) throw new Error("X sent an unexpected answer for this profile");
    const page = timelineItems(instructions);
    return { items: page.items, after: page.next ? `c:${page.next}` : null };
  });
}
