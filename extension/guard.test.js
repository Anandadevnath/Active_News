import assert from "node:assert/strict";
import { test } from "node:test";

import { accountTag, cached, guard, keepFor, pause, restIfLimited, setSafeguard } from "./guard.js";

function memoryStore() {
  const data = {};
  return { get: async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {}), set: async (o) => Object.assign(data, structuredClone(o)) };
}

test("X and Instagram have no request cap, only a pause after the platform refuses", async () => {
  const store = memoryStore();
  for (let i = 0; i < 200; i += 1) {
    await guard("instagram", i, store);
    await guard("x", i, store);
  }
});

test("a pause stops every request until it ends, and survives in the store", async () => {
  const store = memoryStore();
  await pause("x", 60_000, "X refused this browser's login", 0, store);
  await assert.rejects(guard("x", 30_000, store), /paused for 1 min/);
  await guard("x", 60_001, store);
});

test("cached reuses an answer until it is too old, and force reads it again", async () => {
  const store = memoryStore();
  let calls = 0;
  const compute = async () => ++calls;
  assert.equal(await cached("k", 60_000, compute, false, store), 1);
  assert.equal(await cached("k", 60_000, compute, false, store), 1);
  assert.equal(await cached("k", 60_000, compute, true, store), 2);
});

const HOUR = 60 * 60_000;

test("Safeguard: an hourly budget per platform, freed as the hour passes; none when off", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  setSafeguard(true);
  for (let i = 0; i < 30; i += 1) await guard("instagram", i, store, safe);
  await assert.rejects(guard("instagram", 30, store, safe), /Instagram: Safeguard's hourly limit is reached; more in 60 min/);
  await guard("x", 30, store, safe); // each platform has its own
  await guard("instagram", HOUR, store, safe);
  setSafeguard(false);
  await guard("instagram", 31, store);
});

test("Safeguard: each refusal pauses for longer, forgotten after three quiet days; off keeps the plain pause", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  setSafeguard(true);
  let now = 0;
  for (const hours of [0.5, 6, 24, 24]) {
    await pause("quora", 5 * 60_000, "a check", now, store, safe);
    await assert.rejects(guard("quora", now + hours * HOUR - 1, store, safe), /Quora is paused/);
    now += hours * HOUR;
    await guard("quora", now, store, safe);
  }
  now += 73 * HOUR;
  await pause("quora", 5 * 60_000, "a check", now, store, safe);
  await guard("quora", now + HOUR / 2, store, safe);
  setSafeguard(false);
  await guard("quora", now + 5 * 60_000, store); // only the platform's own 5 minutes
});

test("Safeguard: a 429 rests the platform 15 minutes; off, it is left to the retries", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  await restIfLimited("reddit", 429, 0);
  setSafeguard(true);
  await restIfLimited("reddit", 200, 0, safe);
  await assert.rejects(restIfLimited("reddit", 429, 0, safe), /Reddit asked to slow down: paused for 15 min/);
  await assert.rejects(guard("reddit", 14 * 60_000, store, safe), /paused for 1 min/);
  await guard("reddit", 15 * 60_000, store, safe);
});

test("Safeguard: saved posts stand in while a platform rests, but other errors still show", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  await cached("home", 0, async () => "saved", false, store);
  const resting = () => cached("home", 0, () => guard("x", 0, store, safe), false, store);
  setSafeguard(true);
  await pause("x", 60_000, "refused", 0, store, safe);
  assert.equal(await resting(), "saved");
  await assert.rejects(cached("new topic", 0, () => guard("x", 0, store, safe), false, store), /X is paused/);
  await assert.rejects(cached("home", 0, async () => { throw new Error("Log in to x.com"); }, false, store), /Log in/);
  setSafeguard(false);
  await assert.rejects(resting(), /X is paused/);
  assert.equal(keepFor(1, 10), 1);
});

test("a full store drops old answers instead of failing a good read", async () => {
  const data = { "cache:old": { at: 1 }, "cache:new": { at: 2 } };
  let full = true;
  const store = {
    get: async (k) => (k === null ? { ...data } : k in data ? { [k]: data[k] } : {}),
    set: async (o) => {
      if (full) throw new Error("QUOTA_BYTES quota exceeded");
      Object.assign(data, o);
    },
    remove: async (keys) => ((full = false), keys.forEach((k) => delete data[k])),
  };
  assert.equal(await cached("k", 60_000, async () => 7, false, store), 7);
  assert.deepEqual(Object.keys(data), ["cache:new", "cache:k"]);
});

test("Safeguard turned on while a call waits does not break it", async (t) => {
  t.after(() => setSafeguard(false));
  const store = memoryStore();
  const call = guard("x", 0, store, null);
  setSafeguard(true);
  await call;
});

test("saved answers are tagged by a hash of the account, never by the cookie itself", async (t) => {
  let value = "secret-session-a";
  globalThis.chrome = { cookies: { get: async () => (value ? { value } : null) } };
  t.after(() => delete globalThis.chrome);
  const a = await accountTag("https://x.com", "auth_token");
  value = "secret-session-b";
  const b = await accountTag("https://x.com", "auth_token");
  value = null;
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notEqual(a, b);
  assert.equal(await accountTag("https://x.com", "auth_token"), null);
});
