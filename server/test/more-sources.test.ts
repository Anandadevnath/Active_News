import { describe, expect, it } from "vitest";

import { parseDevArticle } from "../src/sources/devto.js";
import { parseOutletFeed } from "../src/sources/outlets.js";
import { parseSubstackPost } from "../src/sources/feeds.js";
import { parseTrends } from "../src/sources/trends.js";

describe("Google Trends", () => {
  const xml = `<rss xmlns:ht="https://trends.google.com/trending/rss"><channel>
    <item><title>jason statham</title><ht:approx_traffic>2K+</ht:approx_traffic><pubDate>Fri, 11 Dec 2026 12:50:00 -0800</pubDate>
      <ht:picture>https://img.example/p.jpg</ht:picture>
      <ht:news_item><ht:news_item_title>New thriller</ht:news_item_title><ht:news_item_url>https://news.example/a</ht:news_item_url><ht:news_item_source>IMDb</ht:news_item_source></ht:news_item>
      <ht:news_item><ht:news_item_title>Second take</ht:news_item_title><ht:news_item_url>https://news.example/b</ht:news_item_url><ht:news_item_source>Yahoo</ht:news_item_source></ht:news_item></item>
    <item><title>no news</title></item></channel></rss>`;
  it("turns a trend into a story plus one per news article behind it", () => {
    const [item, article, bare] = parseTrends(xml);
    expect(item).toMatchObject({ platform: "trends", title: "jason statham", url: "https://news.example/a", author: "IMDb", thumbnail: "https://img.example/p.jpg", metrics: { views: 2000 } });
    expect(article).toMatchObject({ title: "Second take", url: "https://news.example/b", author: "Yahoo", description: "Trending: jason statham" });
    expect(bare).toMatchObject({ title: "no news", author: "Google Trends" }); // a trend with no article still shows
  });
});

describe("Substack search", () => {
  it("maps a post with author, subtitle and reaction counts; drops posts without an https link", () => {
    expect(parseSubstackPost({ title: "Anime picks", canonical_url: "https://x.substack.com/p/a", subtitle: "Six shows", reaction_count: 229, comment_count: 27, publishedBylines: [{ name: "Ann" }] })).toMatchObject({ title: "Anime picks", author: "Ann", description: "Six shows", metrics: { score: 229, comments: 27 } });
    expect(parseSubstackPost({ title: "x", canonical_url: "http://x" })).toBeNull();
  });
});

describe("DEV", () => {
  it("maps an article and rejects one without an https url", () => {
    const item = parseDevArticle({ title: "TS tips", url: "https://dev.to/a/b", public_reactions_count: 5, comments_count: 2, user: { name: "Ann" } });
    expect(item).toMatchObject({ platform: "devto", author: "Ann", metrics: { score: 5, comments: 2 } });
    expect(parseDevArticle({ title: "x", url: "http://dev.to/a" })).toBeNull();
  });
});

describe("feed platforms", () => {
  it("tags outlet feed items with the platform asked for", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Paper</title><link rel="alternate" href="https://x.substack.com/p/paper"/></entry></feed>`;
    expect(parseOutletFeed(xml, "substack")[0]).toMatchObject({ platform: "substack", title: "Paper" });
  });
});
