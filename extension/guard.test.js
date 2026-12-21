import assert from "node:assert/strict";
import { test } from "node:test";

import { cached, guard, pause } from "./guard.js";

function memoryStore() {
  const data = {};
  return { get: async (k) => (k in data ? { [k]: structuredClone(data[k]) } : {}), set: async (o) => Object.assign(data, structuredClone(o)) };
}

test("guard allows the window's share, then refuses until the window moves on", async () => {
  const store = memoryStore();
  const t0 = 1_000_000;
  for (let i = 0; i < 30; i += 1) await guard("x", t0 + i * 30_000 + i, store); // spaced past the burst cap
  await assert.rejects(guard("x", t0 + 14.6 * 60_000, store), /safe share/);
  await guard("x", t0 + 15 * 60_000 + 1, store); // the first request left the window
});

test("guard refuses a burst even with the window's share left", async () => {
  const store = memoryStore();
  for (let i = 0; i < 10; i += 1) await guard("x", i * 1000, store);
  await assert.rejects(guard("x", 11_000, store), /reading slowly/);
});

test("instagram has no request cap, only a pause after Instagram refuses", async () => {
  const store = memoryStore();
  for (let i = 0; i < 200; i += 1) await guard("instagram", i, store);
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
