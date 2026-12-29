import { describe, expect, it } from "vitest";

import { lockupToItem } from "../src/sources/youtube-channel.js";

const lockup = {
  content_id: "2wvRG12xP1c",
  content_type: "VIDEO",
  content_image: { overlays: [{ badges: [{ text: "1:04:05" }] }] },
  metadata: { title: "Hardware hacking", metadata: { metadata_rows: [{ metadata_parts: [{ text: "146K" }, { text: "6d ago" }] }] } },
};

describe("a channel's video", () => {
  it("keeps views, length, age and the channel's picture", () => {
    const item = lockupToItem(lockup, { name: "Google", avatar: "https://yt3.googleusercontent.com/a" });
    expect(item).toMatchObject({ title: "Hardware hacking", author: "Google", avatar: "https://yt3.googleusercontent.com/a", duration: 3845, metrics: { views: 146_000 } });
    expect(Date.parse(item!.publishedAt!)).toBeLessThan(Date.now() - 5 * 86_400_000);
  });

  it("is dropped when it is not a video", () => {
    expect(lockupToItem({ ...lockup, content_type: "PLAYLIST" }, { name: "Google" })).toBeNull();
  });
});
