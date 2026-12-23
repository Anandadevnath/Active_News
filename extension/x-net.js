// X requests with the reader's own x.com login, sent the way X's web app sends them. Read-only: nothing is
// posted, liked or followed. Request shapes mirror server/src/sources/x.ts.

import { SAFE_FEED_MS, SAFE_SEARCH_MS, accountTag, cached, cookie, guard, keepFor, pause, restIfLimited, sleep, spacedQueue } from "./guard.js";
import { ClientTransaction, parseHTML } from "./vendor/x-signer.js";
import { API_DOC, APP_SHELL, BEARER, FALLBACK_FEATURES, FALLBACK_IDS, feedRequest, nextFeedCursor, parseFeedCursor, parseSearchCursor, queryId, searchRequest, timelineItems, timelineOf } from "./x.js";

const GAP_MS = 2_000;
const TOP_CACHE_MS = 60_000; // the top of the feed is at most a minute old
const DOC_TTL_MS = 6 * 3_600_000;
const SIGNER_TTL_MS = 60 * 60_000;
const RETRY_WAITS_MS = [20_000, 60_000, 180_000]; // after a rate limit or a server error: wait quietly, then ask again
const SEARCH_MS = 2 * 60_000;
const LOGIN_MESSAGE = "Log in to x.com in this browser to see X posts here";

async function account() {
  const who = await accountTag("https://x.com", "auth_token");
  if (!who) throw new Error(LOGIN_MESSAGE);
  return who;
}
const queue = spacedQueue(GAP_MS);

/** X rotates its GraphQL query ids and feature flags with each web build: read them from the public document. */
async function operation(op, refresh = false) {
  const doc = await cached("x:doc", DOC_TTL_MS, async () => {
    try {
      const api = await (await fetch(API_DOC, { credentials: "omit" })).json();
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
async function transactionId(path, refresh = false) {
  const keys = await cached("x:signer", SIGNER_TTL_MS, async () => {
    const html = await (await fetch(APP_SHELL, { credentials: "omit", headers: { accept: "text/html" } })).text();
    const tx = await ClientTransaction.create(parseHTML(html).document);
    return tx.keys;
  }, refresh);
  const tx = new ClientTransaction(null);
  tx.keys = keys;
  return tx.generateTransactionId("GET", path);
}

async function graphql(op, variables) {
  const ct0 = await cookie("https://x.com", "ct0");
  if (!ct0 || !(await cookie("https://x.com", "auth_token"))) throw new Error(LOGIN_MESSAGE);
  return queue(async () => {
    const send = async (refresh) => {
      await guard("x");
      const { id, features } = await operation(op, refresh);
      const path = `/i/api/graphql/${id}/${op}`;
      const params = new URLSearchParams({ variables: JSON.stringify(variables), features: JSON.stringify(features) });
      const res = await fetch(`https://x.com${path}?${params}`, {
        credentials: "include", // the browser adds the reader's x.com cookies
        headers: {
          authorization: BEARER,
          "x-csrf-token": ct0,
          "x-twitter-auth-type": "OAuth2Session",
          "x-twitter-active-user": "yes",
          "x-twitter-client-language": "en",
          "x-client-transaction-id": await transactionId(path, refresh),
          "content-type": "application/json",
        },
      });
      await restIfLimited("x", res.status);
      return res;
    };
    let res = await send(false);
    if (res.status === 404) res = await send(true); // a rotated query id or stale signing keys: re-read both once
    for (let attempt = 0; (res.status === 429 || res.status >= 500) && attempt < RETRY_WAITS_MS.length; attempt += 1) {
      await sleep(RETRY_WAITS_MS[attempt]); // the reader just sees loading
      res = await send(false);
    }
    if (res.status === 403) await pause("x", 30 * 60_000, "X refused the login"); // stop asking a flagged account
    if (res.status === 401 || res.status === 403) throw new Error("X refused this browser's login: open x.com and check you are logged in");
    if (res.status === 429) throw new Error("X rate limit: try again in a moment");
    if (!res.ok) throw new Error(`X answered ${res.status}`);
    const body = await res.json();
    if (!body?.data && body?.errors?.length) throw new Error(`X: ${body.errors[0]?.message ?? "error"}`);
    return body;
  });
}

/** One page of the X feed: the reader's "For you" timeline, then the topic lists. */
export async function xFeed({ after, fresh = false }) {
  const position = parseFeedCursor(after);
  if (!position) throw new Error("bad X cursor");
  const who = await account();
  const read = async () => {
    const { op, variables } = feedRequest(position);
    const page = timelineItems(timelineOf(op, await graphql(op, variables)));
    if (!after && page.items.length === 0) throw new Error("X returned an empty timeline: open x.com and check you are logged in");
    return { items: page.items, after: nextFeedCursor(position, page.next) };
  };
  return after ? read() : cached(`x:top:${who}`, keepFor(TOP_CACHE_MS, SAFE_FEED_MS), read, fresh);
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
  return cached(`x:search:${await account()}:${JSON.stringify(variables)}`, keepFor(SEARCH_MS, SAFE_SEARCH_MS), read);
}
