import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config.js", () => ({ config: { monidApiKey: "k1, k2,k3" } }));
const { monidInstagramReels, resetMonidBudget, spend } = await import("../src/sources/monid.js");

const keyOf = (call: unknown[]) => ((call[1] as RequestInit).headers as Record<string, string>).Authorization;

beforeEach(() => resetMonidBudget());
afterEach(() => vi.unstubAllGlobals());

describe("several monid keys", () => {
  it("uses the first key until it is full, then the next one, never two at once", () => {
    const now = 1_000_000_000;
    const used = Array.from({ length: 50 }, () => spend("search", now));
    expect(used.slice(0, 45).every((k) => k === "k1")).toBe(true);
    expect(used.slice(45)).toEqual(["k2", "k2", "k2", "k2", "k2"]);
  });

  it("moves to the next key when monid answers 429, and leaves the resting key alone", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      keyOf([_url, init]) === "Bearer k1" ? new Response("", { status: 429 }) : new Response(JSON.stringify({ output: { reels: [], nextCursor: null } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    await monidInstagramReels("nasa", null, "search");
    await monidInstagramReels("nasa", null, "search");
    expect(fetchMock.mock.calls.map(keyOf)).toEqual(["Bearer k1", "Bearer k2", "Bearer k2"]);
  });

  it("says every key is full once all of them are", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429 })));
    await expect(monidInstagramReels("nasa", null, "search")).rejects.toThrow(/every key/);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
  });
});
