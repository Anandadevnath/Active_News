import assert from "node:assert/strict";
import { test } from "node:test";

import { cached, guard, pause } from "./guard.js";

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
