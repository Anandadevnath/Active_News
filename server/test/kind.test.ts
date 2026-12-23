import { describe, expect, it } from "vitest";

import { parseEntry, videoToEntry } from "../src/sources/youtube.js";
import { kindOf } from "../src/types.js";

describe("kindOf", () => {
  it("tells videos and posts apart, reels and Shorts counting as videos", () => {
    expect(kindOf({ url: "https://www.instagram.com/reel/abc/", video: null })).toBe("video");
    expect(kindOf({ url: "https://www.youtube.com/shorts/abcdefghijk", video: {} })).toBe("video");
    expect(kindOf({ url: "https://www.youtube.com/watch?v=abcdefghijk", video: {} })).toBe("video");
    expect(kindOf({ url: "https://example.com/reel/story", video: null })).toBe("post");
  });

  it("reads a YouTube Short", () => {
    const item = parseEntry(
      videoToEntry({
        accessibility_text: "1 million views, 5 days ago prank, 1.2 million views, 2 months ago - play Short",
        overlay_metadata: { primary_text: "Cat jumps" },
        on_tap_endpoint: { metadata: { url: "/shorts/abcdefghijk" } },
      }),
    )!;
    expect(item.url).toBe("https://www.youtube.com/shorts/abcdefghijk");
    expect(item.metrics.views).toBe(1_200_000);
    expect(Date.now() - Date.parse(item.publishedAt!)).toBeGreaterThan(50 * 86_400_000);
    expect(kindOf(item)).toBe("video");
  });
});
