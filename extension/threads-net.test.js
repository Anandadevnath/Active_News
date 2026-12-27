import assert from "node:assert/strict";
import { test } from "node:test";

const area = () => {
  const kept = new Map();
  return { get: async (k) => (kept.has(k) ? { [k]: kept.get(k) } : {}), set: async (o) => Object.entries(o).forEach(([k, v]) => kept.set(k, v)), remove: async (k) => kept.delete(k) };
};
globalThis.chrome = { storage: { session: area(), local: area() }, cookies: { get: async () => ({ value: "1" }) } };

test("Threads: search pages through the API; a refusal hands over to the tabs without resting the platform", async () => {
  const post = { code: "Ab_1", caption: { text: "Hi" }, user: { username: "jo" } };
  const results = (cursor) => ({ searchResults: { edges: [{ thread_items: [{ post }] }], page_info: { has_next_page: true, end_cursor: cursor } } });
  const page = `["CurrentUserInitialData",[],{"USER_ID":"5"},1]["DTSGInitialData",[],{"token":"d"},1]["LSD",[],{"token":"l"},2]<script type="application/json">${JSON.stringify(results("x"))}</script>`;
  globalThis.fetch = async (url, init) => {
    const after = init.method === "POST" ? JSON.parse(new URLSearchParams(init.body).get("variables")).after : undefined;
    const res = after === undefined ? new Response(page) : after === null ? new Response(JSON.stringify({ data: results("abc==") })) : new Response("no", { status: 403 });
    Object.defineProperty(res, "url", { value: url });
    return res;
  };
  console.warn = () => {};
  console.info = () => {};
  const { threadsSearch } = await import("./threads-net.js");
  assert.equal((await threadsSearch({ query: "ai" })).after, "c:abc==");
  assert.deepEqual(await threadsSearch({ query: "ai", after: "c:abc==" }), { items: [], after: "s:1" });
  assert.equal((await threadsSearch({ query: "ai", after: "s:1" })).items.length, 1);
});
