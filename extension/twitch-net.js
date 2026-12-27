// The live channels the reader follows, asked from Twitch's GraphQL with their own login token, sent to Twitch only.
// Read-only: nothing is followed or chatted. Search is the same signed out, so the server does it.

import { FEED_MS, SAFE_FEED_MS, SignedOut, ask, cached, cookie, keepFor, signedIn } from "./guard.js";
import { FOLLOWED_QUERY, followedItems } from "./twitch.js";

// the public client ID Twitch's own web page sends from every browser
const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";

async function followed(fresh) {
  const who = await signedIn("twitch");
  const token = await cookie("https://www.twitch.tv", "auth-token");
  if (!token) throw new SignedOut("twitch");
  return cached(
    `twitch:followed:${who}`,
    keepFor(FEED_MS, SAFE_FEED_MS),
    async () => {
      const send = (signal) =>
        fetch("https://gql.twitch.tv/gql", { method: "POST", credentials: "omit", signal, headers: { "Client-Id": CLIENT_ID, Authorization: `OAuth ${token}` }, body: JSON.stringify({ query: FOLLOWED_QUERY }) });
      const res = await ask("twitch", send, ({ status }) => (status === 401 ? "out" : null), 0);
      const answer = await res.json();
      const user = answer.data?.currentUser;
      if (!user && !answer.errors) throw new SignedOut("twitch");
      if (!user) throw new Error(`Twitch refused the request: ${answer.errors?.[0]?.message ?? "no data"}`);
      return { items: followedItems(user), after: null };
    },
    fresh,
  );
}

export const twitchFeed = ({ fresh = false }) => followed(fresh);
export const twitchSearch = async () => {
  throw new Error("Twitch search is the server's");
};
