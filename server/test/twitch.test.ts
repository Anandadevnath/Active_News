import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("../src/sources/http.js", () => ({ fetchJson }));
const { fetchTwitch, parseStream, searchTwitch } = await import("../src/sources/twitch.js");
const { kindOf } = await import("../src/types.js");

const stream = (login: string) => ({ title: "Speedrun", viewersCount: 42, createdAt: "2026-12-27T06:00:00Z", game: { displayName: "Chess" }, broadcaster: { login, displayName: "Ann", roles: { isPartner: true } } });

afterEach(() => fetchJson.mockReset());

describe("Twitch", () => {
  it("maps a live stream and drops one without a title or a sound login", () => {
    expect(parseStream(stream("ann"))).toMatchObject({ platform: "twitch", url: "https://www.twitch.tv/ann", author: "Ann", verified: true, live: true, description: "Chess", metrics: { views: 42 } });
    expect(kindOf(parseStream(stream("ann"))!)).toBe("video");
    expect(parseStream({ ...stream("ann"), title: " " })).toBeNull();
    expect(parseStream(stream("a/../b"))).toBeNull();
  });

  it("lists each channel once across categories, and one page of search", async () => {
    const edges = [{ node: stream("ann") }];
    fetchJson.mockResolvedValueOnce({ data: { games: { edges: [{ node: { streams: { edges } } }, { node: { streams: { edges } } }] } } });
    expect((await fetchTwitch()).items).toHaveLength(1);
    expect(await searchTwitch("chess", 1)).toEqual([]);
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it("reports a refusal that came with HTTP 200", async () => {
    fetchJson.mockResolvedValue({ data: { searchStreams: null }, errors: [{ message: "failed integrity check" }] });
    await expect(searchTwitch("chess", 0)).rejects.toThrow("failed integrity check");
  });
});
