import { describe, expect, it } from "vitest";

// parsers only: they take the private API's JSON, so no network is touched
const { parseIgFeed, parseIgMedia, parseIgProfile } = await import("../src/sources/instagram.js");

const image = (url: string, w = 640, h = 640) => ({ candidates: [{ url, width: w, height: h }] });

describe("instagram posts (API shape)", () => {
  it("builds a post with its caption, author, date and largest picture", () => {
    const item = parseIgMedia({
      code: "C8fHk5OOBd6",
      media_type: 1,
      user: { username: "nasa", full_name: "NASA" },
      caption: { text: "A new view of Mars &amp; its moons" },
      taken_at: 1796000000,
      like_count: 1200,
      comment_count: 34,
      image_versions2: { candidates: [{ url: "https://scontent.cdninstagram.com/small.jpg", width: 320, height: 320 }, { url: "https://scontent.cdninstagram.com/big.jpg", width: 1080, height: 1080 }] },
    });
    expect(item).toMatchObject({
      platform: "instagram",
      title: "A new view of Mars & its moons",
      url: "https://www.instagram.com/p/C8fHk5OOBd6/",
      author: "@nasa",
      publishedAt: "2026-11-30T00:53:20.000Z",
      thumbnail: "https://scontent.cdninstagram.com/big.jpg",
      video: null,
      metrics: { score: 1200, comments: 34 },
    });
  });

  it("turns a video post into a playable file and links reels under /reel/", () => {
    const item = parseIgMedia({
      code: "Reel123",
      product_type: "clips",
      user: { username: "natgeo" },
      caption: { text: "Lions at dusk" },
      video_versions: [{ url: "https://scontent.cdninstagram.com/v.mp4" }],
      image_versions2: image("https://scontent.cdninstagram.com/poster.jpg"),
      play_count: 9000,
      taken_at: 1796000000,
    });
    expect(item).toMatchObject({
      url: "https://www.instagram.com/reel/Reel123/",
      video: { kind: "file", url: "https://scontent.cdninstagram.com/v.mp4" },
      thumbnail: "https://scontent.cdninstagram.com/poster.jpg",
      metrics: { views: 9000 },
    });
  });

  it("shows a carousel's first slide and keeps the post link for the rest", () => {
    const item = parseIgMedia({
      code: "carousel1",
      media_type: 8,
      user: { username: "x" },
      caption: { text: "slides" },
      carousel_media: [{ image_versions2: image("https://scontent.cdninstagram.com/slide1.jpg") }],
    });
    expect(item).toMatchObject({ thumbnail: "https://scontent.cdninstagram.com/slide1.jpg", video: null });
  });

  it("falls back to a title and drops posts with no code", () => {
    expect(parseIgMedia({ code: "c1", user: { username: "a" }, image_versions2: image("https://x/y.jpg") })?.title).toBe("@a on Instagram");
    expect(parseIgMedia({ user: { username: "a" } })).toBeNull();
  });
});

describe("instagram posts (profile GraphQL shape)", () => {
  it("reads shortcode, display_url, is_video, edge_media_to_caption and edge_liked_by", () => {
    const item = parseIgMedia({
      shortcode: "DbXyz12",
      is_video: true,
      video_url: "https://scontent.cdninstagram.com/profile.mp4",
      display_url: "https://scontent.cdninstagram.com/profile.jpg",
      owner: { username: "natgeo" },
      edge_media_to_caption: { edges: [{ node: { text: "A whale breach" } }] },
      taken_at_timestamp: 1796000000,
      edge_liked_by: { count: 55000 },
      edge_media_to_comment: { count: 210 },
    });
    // a profile video without product_type links like any post (Instagram only uses /reel/ for clips)
    expect(item).toMatchObject({
      url: "https://www.instagram.com/p/DbXyz12/",
      video: { kind: "file", url: "https://scontent.cdninstagram.com/profile.mp4" },
      thumbnail: "https://scontent.cdninstagram.com/profile.jpg",
      title: "A whale breach",
      author: "@natgeo",
      metrics: { score: 55000, comments: 210 },
    });
  });

  it("takes a sidecar's first child as the slide", () => {
    const item = parseIgMedia({
      shortcode: "side1",
      edge_sidecar_to_children: { edges: [{ node: { display_url: "https://scontent.cdninstagram.com/child1.jpg" } }] },
    });
    expect(item?.thumbnail).toBe("https://scontent.cdninstagram.com/child1.jpg");
  });
});

describe("instagram profile timeline", () => {
  it("reads a profile's posts and its next cursor", () => {
    const page = parseIgProfile({
      data: {
        user: {
          edge_owner_to_timeline_media: {
            edges: [{ node: { shortcode: "p1", owner: { username: "nasa" }, edge_media_to_caption: { edges: [{ node: { text: "hello" } }] } } }],
            page_info: { has_next_page: true, end_cursor: "CURSOR" },
          },
        },
      },
    });
    expect(page.items).toHaveLength(1);
    expect(page.next).toBe("CURSOR");
    expect(parseIgProfile({ data: { user: { edge_owner_to_timeline_media: { page_info: { has_next_page: false } } } } }).next).toBeNull();
  });
});

describe("instagram profile feed (GraphQL)", () => {
  it("reads the profile tab's posts and its next cursor", () => {
    const page = parseIgFeed({
      data: {
        xdt_api__v1__feed__user_timeline_graphql_connection: {
          edges: [
            {
              node: {
                code: "DgqSvVqn29N",
                media_type: 2,
                caption: { text: "A new view of Mars" },
                user: { username: "nasa" },
                taken_at: 1796000000,
                like_count: 1200,
                comment_count: 34,
                play_count: 9000,
                video_versions: [{ url: "https://scontent.cdninstagram.com/v.mp4" }],
                image_versions2: image("https://scontent.cdninstagram.com/poster.jpg"),
              },
            },
          ],
          page_info: { has_next_page: true, end_cursor: "CURSOR" },
        },
      },
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      platform: "instagram",
      title: "A new view of Mars",
      url: "https://www.instagram.com/reel/DgqSvVqn29N/",
      author: "@nasa",
      video: { kind: "file", url: "https://scontent.cdninstagram.com/v.mp4" },
      metrics: { score: 1200, comments: 34, views: 9000 },
    });
    expect(page.next).toBe("CURSOR");
    expect(parseIgFeed({ data: { xdt_api__v1__feed__user_timeline_graphql_connection: { page_info: { has_next_page: false } } } }).next).toBeNull();
  });
});
