// X requests with the reader's own x.com login, sent the way X's web app sends them. Read-only: nothing is
// posted, liked or followed. Request shapes mirror server/src/sources/x.ts.

import { cached, cookie, guard, pause, spacedQueue } from "./guard.js";
import { ClientTransaction, parseHTML } from "./vendor/x-signer.js";
import { API_DOC, APP_SHELL, BEARER, FALLBACK_FEATURES, FALLBACK_IDS, feedRequest, nextFeedCursor, parseFeedCursor, timelineItems, timelineOf } from "./x.js";

const GAP_MS = 2_000;
const TOP_CACHE_MS = 60_000; // the top of the feed is at most a minute old
const DOC_TTL_MS = 6 * 3_600_000;
const SIGNER_TTL_MS = 60 * 60_000;
const LOGIN_PAUSE_MS = 60 * 60_000;
const RATE_PAUSE_MS = 15 * 60_000;
const queue = spacedQueue(GAP_MS);

/** X rotates its GraphQL query ids and feature flags with each web build: read them from the public document. */
async function operation(op, refresh = false) {
  const doc = await cached("x:doc", DOC_TTL_MS, async () => {
    try {
      const api = await (await fetch(API_DOC, { credentials: "omit" })).json();
      const ops = Object.keys(FALLBACK_IDS);
      return {
        ids: Object.fromEntries(ops.map((o) => [o, api.graphql?.[o]?.queryId ?? FALLBACK_IDS[o]])),
        features: Object.fromEntries(ops.map((o) => [o, api.graphql?.[o]?.features ?? FALLBACK_FEATURES])),
      };
    } catch {
      return { ids: FALLBACK_IDS, features: Object.fromEntries(Object.keys(FALLBACK_IDS).map((o) => [o, FALLBACK_FEATURES])) };
    }
  }, refresh);
  return { id: doc.ids[op], features: doc.features[op] };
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
  if (!ct0 || !(await cookie("https://x.com", "auth_token"))) throw new Error("Log in to x.com in this browser to see X posts here");
  return queue(async () => {
    const send = async (refresh) => {
      await guard("x");
      const { id, features } = await operation(op, refresh);
      const path = `/i/api/graphql/${id}/${op}`;
      const params = new URLSearchParams({ variables: JSON.stringify(variables), features: JSON.stringify(features) });
      return fetch(`https://x.com${path}?${params}`, {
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
    };
    let res = await send(false);
    if (res.status === 404) res = await send(true); // a rotated query id or stale signing keys: re-read both once
    if (res.status === 401 || res.status === 403) {
      await pause("x", LOGIN_PAUSE_MS, "X refused this browser's login");
      throw new Error("X refused this browser's login: open x.com, check you are logged in; X is paused for an hour");
    }
    const remaining = res.headers.get("x-rate-limit-remaining");
    const reset = Number(res.headers.get("x-rate-limit-reset")) * 1000;
    if (res.status === 429 || remaining === "0") await pause("x", reset > Date.now() ? reset - Date.now() : RATE_PAUSE_MS, "X's rate limit");
    if (res.status === 429) throw new Error("X rate limit: X is paused until it resets");
    if (!res.ok) throw new Error(`X answered ${res.status}`);
    const body = await res.json();
    if (!body?.data && body?.errors?.length) throw new Error(`X: ${body.errors[0]?.message ?? "error"}`);
    return body;
  });
}

/** One page of the X feed: the reader's "For you" timeline, then the topic lists. */
export async function xFeed({ after }) {
  const position = parseFeedCursor(after);
  if (!position) throw new Error("bad X cursor");
  const read = async () => {
    const { op, variables } = feedRequest(position);
    const page = timelineItems(timelineOf(op, await graphql(op, variables)));
    if (!after && page.items.length === 0) throw new Error("X returned an empty timeline: open x.com and check you are logged in");
    return { items: page.items, after: nextFeedCursor(position, page.next) };
  };
  return after ? read() : cached("x:top", TOP_CACHE_MS, read);
}
