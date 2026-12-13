import { describe, expect, it } from "vitest";

import { parseDevArticle } from "../src/sources/devto.js";
import { parseOutletFeed } from "../src/sources/outlets.js";
import { parseGem, parseTrending } from "../src/sources/github.js";
import { parseChannel } from "../src/sources/telegram.js";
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

describe("GitHub hidden gems", () => {
  it("labels low-star repos as hidden gems with star count and language", () => {
    expect(parseGem({ full_name: "a/b", html_url: "https://github.com/a/b", description: "Tiny tool", language: "Go", stargazers_count: 42, created_at: "2026-11-01T00:00:00Z" })).toMatchObject({ title: "a/b", author: "Hidden gem · Go", metrics: { score: 42 } });
    expect(parseGem({ full_name: "a/b", html_url: "http://evil", stargazers_count: 1 })).toBeNull();
  });
});

describe("Substack search", () => {
  it("maps a post with author, subtitle and reaction counts; drops posts without an https link", () => {
    expect(parseSubstackPost({ title: "Anime picks", canonical_url: "https://x.substack.com/p/a", subtitle: "Six shows", reaction_count: 229, comment_count: 27, publishedBylines: [{ name: "Ann" }] })).toMatchObject({ title: "Anime picks", author: "Ann", description: "Six shows", metrics: { score: 229, comments: 27 } });
    expect(parseSubstackPost({ title: "x", canonical_url: "http://x" })).toBeNull();
  });
});

describe("Telegram", () => {
  const html = `<div class="tgme_widget_message" data-post="cnnbrk/42"><div class="tgme_widget_message_text">Breaking: it happened</div>
    <a class="tgme_widget_message_date"><time datetime="2026-12-11T10:00:00+00:00"></time></a><span class="tgme_widget_message_views">1.2K</span></div>
    <div class="tgme_widget_message" data-post="cnnbrk/43"><div class="tgme_widget_message_text"></div></div>`;
  it("reads posts with text, views and link; drops empty ones", () => {
    const items = parseChannel(html, "cnnbrk");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ platform: "telegram", url: "https://t.me/cnnbrk/42", author: "@cnnbrk", metrics: { views: 1200 } });
  });
});

describe("GitHub Trending", () => {
  it("reads repo path, description, language and stars today", () => {
    const html = `<article class="Box-row"><h2><a href="/owner/repo">owner / repo</a></h2><p class="col-9">Does things</p>
      <span itemprop="programmingLanguage">Rust</span><span class="d-inline-block float-sm-right">1,234 stars today</span></article>`;
    expect(parseTrending(html)[0]).toMatchObject({ platform: "github", title: "owner/repo", url: "https://github.com/owner/repo", author: "Rust", description: "Does things", metrics: { score: 1234 } });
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
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Paper</title><link rel="alternate" href="https://www.producthunt.com/posts/ps/1"/></entry></feed>`;
    expect(parseOutletFeed(xml, "producthunt")[0]).toMatchObject({ platform: "producthunt", title: "Paper" });
  });
});
