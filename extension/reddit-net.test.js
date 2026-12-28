import assert from "node:assert/strict";
import { test } from "node:test";

const stored = {};
const area = { get: async (key) => (key in stored ? { [key]: stored[key] } : {}), set: async (values) => void Object.assign(stored, values), remove: async (key) => void delete stored[key] };
globalThis.chrome = { storage: { session: area, local: area }, cookies: { get: async () => ({ value: "reader" }), getAll: async () => [{ name: "reddit_session", value: "reader" }] } };

test("a Reddit post's comments and full text are read from its two pages", async () => {
  globalThis.fetch = async (url) =>
    new Response(String(url).includes("/svc/") ? '<shreddit-comment author="ann" thingid="t1_a"><div slot="comment"><p>hi</p></div></shreddit-comment>' : '<html><body user-logged-in="true"><shreddit-post><div slot="text-body"><p>all of it</p></div></shreddit-post></body></html>', { status: 200 });
  const { redditReplies } = await import("./reddit-net.js");
  const got = await redditReplies({ url: "https://www.reddit.com/r/a/comments/1abc/t/" });
  assert.deepEqual([got.text, got.comments[0].author, got.comments[0].text], ["all of it", "u/ann", "hi"]);
});
