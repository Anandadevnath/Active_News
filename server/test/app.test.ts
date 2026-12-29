import { get } from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { Searcher } from "../src/search.js";
import type { SourceDef } from "../src/sources/index.js";
import { NewsStore } from "../src/store.js";
import type { Platform } from "../src/types.js";
import { item, pagedSource } from "./fake-sources.js";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("HTTP API", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  async function start(store: NewsStore, sources: Partial<Record<Platform, SourceDef>>, behindProxy = false): Promise<string> {
    server = createApp(store, new Searcher(store, sources), "http://localhost:3000", behindProxy).listen(0, "127.0.0.1");
    await new Promise((r) => server!.once("listening", r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it("pages the feed with CORS for the web app only and validates input", async () => {
    const sources = { hackernews: pagedSource(2, 20) };
    const store = new NewsStore(sources);
    const base = await start(store, sources);
    const resp = await fetch(`${base}/api/feed?offset=0&limit=10`, { headers: { Origin: "http://localhost:3000" } });
    expect(resp.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    const body = await resp.json();
    expect(body.items).toHaveLength(10);
    expect(body.hasMore).toBe(true);
    expect((await fetch(`${base}/api/feed?platform=myspace`)).status).toBe(400);
    expect((await fetch(`${base}/api/feed?limit=999`)).status).toBe(400);
    expect((await fetch(`${base}/api/feed?kind=podcast`)).status).toBe(400);
    expect((await fetch(`${base}/api/search?q=`)).status).toBe(400);
    expect((await fetch(`${base}/api/search?q=a&sort=bad`)).status).toBe(400);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it("compresses a feed page and still answers 304 to its ETag", async () => {
    const sources = { hackernews: pagedSource(1, 20) };
    const store = new NewsStore(sources);
    await store.refresh("hackernews"); // one page, no deeper one: both reads answer the same
    const base = await start(store, sources);
    const first = await fetch(`${base}/api/feed?limit=10&seed=1`);
    expect(first.headers.get("content-encoding")).toBe("gzip");
    expect((await first.json()).items).toHaveLength(10);
    // plain http: fetch adds Cache-Control: no-cache to a conditional request, which forces a full answer
    const again = await new Promise<number>((done) => get(`${base}/api/feed?limit=10&seed=1`, { headers: { "accept-encoding": "gzip", "if-none-match": first.headers.get("etag")! } }, (r) => done(r.resume().statusCode!)));
    expect(again).toBe(304);
    expect((await fetch(`${base}/api/health`)).headers.get("content-encoding")).toBeNull(); // too small to be worth it
  });

  it("suggests collected titles that match the typed words", async () => {
    const sources = { hackernews: { intervalMs: 1000, fetch: async () => ({ items: [item("https://a", 1, "hackernews", "One Piece season 2 trailer"), item("https://b", 1, "hackernews", "Rust 2.0")], next: null }) } };
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const base = await start(store, sources);
    const body = await (await fetch(`${base}/api/suggest?q=one%20pie`)).json();
    expect(body).toEqual({ suggestions: [{ title: "One Piece season 2 trailer", platform: "hackernews" }] });
    expect((await fetch(`${base}/api/suggest?q=`)).status).toBe(400);
  });

  it("rate limits search", async () => {
    const sources = { hackernews: pagedSource(1, 1) };
    const base = await start(new NewsStore(sources), sources);
    const statuses = [];
    for (let i = 0; i < 121; i += 1) statuses.push((await fetch(`${base}/api/search?q=a${i}`)).status);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
  });

  it("behind a proxy, limits each visitor separately by X-Forwarded-For", async () => {
    const sources = { hackernews: pagedSource(1, 1) };
    const base = await start(new NewsStore(sources), sources, true);
    const as = (ip: string, i: number) => fetch(`${base}/api/search?q=a${i}`, { headers: { "X-Forwarded-For": ip } });
    for (let i = 0; i < 120; i += 1) await as("203.0.113.1", i);
    expect((await as("203.0.113.1", 120)).status).toBe(429);
    expect((await as("203.0.113.2", 31)).status).toBe(200);
  });

  it("streams status and new-story events", async () => {
    let batch = [item("https://a")];
    const sources = { hackernews: { intervalMs: 1000, fetch: async () => ({ items: batch, next: null }) } };
    const store = new NewsStore(sources);
    await store.refresh("hackernews");
    const base = await start(store, sources);
    const resp = await fetch(`${base}/api/stream`);
    expect(resp.headers.get("content-type")).toBe("text/event-stream");
    const reader = resp.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    batch = [item("https://b")];
    void store.refresh("hackernews");
    while (!text.includes("event: new")) text += decoder.decode((await reader.read()).value);
    expect(text).toContain("event: status");
    expect(text).toContain('"added":1');
    await reader.cancel();
  });
});
