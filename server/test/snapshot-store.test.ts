import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decodeSnapshot, encodeSnapshot, FileSnapshotStore, PostgresSnapshotStore } from "../src/snapshot-store.js";
import type { Snapshot } from "../src/store.js";

const snap = (at: number): Snapshot => ({ version: 4, at, pools: { hackernews: [{ platform: "hackernews", title: `story ${at}`, url: `https://hn/${at}`, author: "", description: "", publishedAt: null, discussionUrl: null, video: null, thumbnail: null, metrics: { score: 1 } }] } });

describe("snapshot encoding", () => {
  it("gzips JSON and reads it back unchanged", async () => {
    const data = await encodeSnapshot(snap(1));
    expect(data[0]).toBe(0x1f); // gzip magic bytes
    expect(data[1]).toBe(0x8b);
    expect(await decodeSnapshot(data)).toEqual(snap(1));
  });
});

describe("FileSnapshotStore", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "snap-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("loads what it saved, and nothing before the first save", async () => {
    const store = new FileSnapshotStore(path.join(dir, "a", "pool.json"));
    expect(await store.load()).toBeNull();
    await store.save(snap(1));
    await store.save(snap(2));
    expect(await store.load()).toEqual(snap(2));
  });

  it("reports a broken file instead of hiding it", async () => {
    const file = path.join(dir, "broken.json");
    writeFileSync(file, "{not json");
    await expect(new FileSnapshotStore(file).load()).rejects.toThrow();
  });
});

// Needs a real Postgres: TEST_DATABASE_URL=postgres://… npx vitest run test/snapshot-store.test.ts
describe.skipIf(!process.env.TEST_DATABASE_URL)("PostgresSnapshotStore", () => {
  let store: PostgresSnapshotStore;
  beforeAll(() => void (store = new PostgresSnapshotStore(process.env.TEST_DATABASE_URL!, "test_news_snapshots")));
  afterAll(async () => {
    await store.dropForTests();
    await store.close();
  });

  it("starts empty, loads the newest save, and keeps only the last two", async () => {
    await store.dropForTests();
    expect(await store.load()).toBeNull();
    for (const at of [1, 2, 3]) await store.save(snap(at));
    expect(await store.load()).toEqual(snap(3));
    expect(await store.count()).toBe(2);
  });
});
