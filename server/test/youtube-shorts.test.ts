import { expect, it, vi } from "vitest";

const { asked, refuse } = vi.hoisted(() => ({ asked: [] as string[], refuse: new Set<string>() }));
vi.mock("youtubei.js", () => {
  const short = (id: string) => ({ accessibility_text: `T, 5 views - play Short`, overlay_metadata: { primary_text: `Short ${id[0]}` }, on_tap_endpoint: { metadata: { url: `/shorts/${id}` } } });
  const video = { id: "ccccccccccc", title: "Video", author: { name: "Own" }, view_count: "9 views" };
  const fetch = async (_path: string, { body }: { body: string }) => {
    const { videoId } = JSON.parse(body).playerRequest;
    asked.push(videoId);
    if (refuse.has(videoId)) throw new Error("status code 403");
    return { json: async () => ({ playerResponse: { videoDetails: { author: `Channel ${videoId[0]}`, lengthSeconds: "65" } } }) };
  };
  const client = { search: async () => ({ videos: [short("aaaaaaaaaaa"), short("bbbbbbbbbbb"), video], has_continuation: false }), session: { http: { fetch } } };
  return { Innertube: { create: async () => client }, Log: { setLevel: () => {}, Level: {} } };
});
const { searchYouTube } = await import("../src/sources/youtube.js");

it("asks once who posted each Short; one that fails stays as listed and is asked for again", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const read = async (query: string) => (await searchYouTube(query, 0)).map((i) => [i.title, i.author, i.duration]);
  refuse.add("bbbbbbbbbbb");
  expect(await read("one")).toEqual([["Short a", "Channel a", 65], ["Short b", "", undefined], ["Video", "Own", undefined]]);
  expect(log.mock.calls).toEqual([["[youtube] 1 Shorts without a channel: Error: status code 403"]]);
  refuse.clear();
  asked.length = 0;
  expect(await read("two")).toEqual([["Short a", "Channel a", 65], ["Short b", "Channel b", 65], ["Video", "Own", undefined]]);
  expect(asked).toEqual(["bbbbbbbbbbb"]);
});
