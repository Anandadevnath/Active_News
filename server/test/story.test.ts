import { describe, expect, it } from "vitest";

import { capComments, devComment, htmlText, linksOut, parseArticle, plainMarkdown, treeOf } from "../src/story.js";
import type { Comment, NewsItem } from "../src/types.js";

const c = (text: string, replies: Comment[] = []): Comment => ({ author: "a", text, publishedAt: null, replies });

describe("story page helpers", () => {
  it("turns post HTML into text with its paragraph breaks", () => {
    expect(htmlText("<p>One &amp; two</p><p>Three<br>four</p>")).toBe("One & two\n\nThree\nfour");
    expect(htmlText(null)).toBe("");
  });

  it("shows Lemmy Markdown as plain text", () => {
    expect(plainMarkdown("## Tracklist\n1. **Intro** *(feat. Method Man)* see [the post](https://x.y/z) ~~old~~")).toBe("Tracklist\n1. Intro (feat. Method Man) see the post old");
    expect(plainMarkdown("2 * 3 * 4 and snake_case_name")).toBe("2 * 3 * 4 and snake_case_name");
  });

  it("drops empty (deleted) comments and caps how deep replies go", () => {
    let deep = c("6");
    for (let i = 5; i >= 0; i -= 1) deep = c(String(i), [deep]);
    const kept = capComments([c(""), deep]);
    expect(kept).toHaveLength(1);
    let depth = 0;
    for (let n: Comment | undefined = kept[0]; n; n = n.replies[0]) depth += 1;
    expect(depth).toBe(6);
  });

  it("builds a reply tree from flat rows that name their parent", () => {
    const rows = [
      { id: "1", parent: null, text: "root" },
      { id: "2", parent: "1", text: "reply" },
      { id: "3", parent: "9", text: "orphan" }, // parent not loaded: shown at the top level
    ];
    const tree = treeOf(rows, (r) => r.id, (r) => r.parent, (r) => ({ author: "", text: r.text, publishedAt: null }));
    expect(tree.map((t) => t.text)).toEqual(["root", "orphan"]);
    expect(tree[0]?.replies.map((t) => t.text)).toEqual(["reply"]);
  });

  it("reads an article's paragraphs and headings, skipping menus and short lines", () => {
    const long = (s: string) => `${s} `.repeat(12).trim();
    const html = `<nav><p>${long("menu")}</p></nav><article><h2>Section</h2><p>Share</p><p>${long("first")}</p><p>${long("second")}</p></article>`;
    expect(parseArticle(html)).toEqual(["## Section", long("first"), long("second")]);
  });

  it("gives up on pages without an article body", () => {
    expect(parseArticle("<body><h2>Sign in</h2><p>Subscribe to read</p></body>")).toBeNull();
  });

  it("reads the article of platforms whose card is the article, and nests DEV comments", () => {
    const item = (platform: string, url: string) => ({ platform, url, discussionUrl: null, video: null }) as unknown as NewsItem;
    expect(linksOut(item("substack", "https://a.example/p/post"))).toBe(true);
    expect(linksOut(item("trends", "https://news.example/story"))).toBe(true);
    expect(linksOut(item("lemmy", "https://lemmy.world/post/1"))).toBe(false);
    const got = devComment({ body_html: "<p>hi</p>", created_at: "2026-01-01T00:00:00Z", user: { username: "u" }, children: [{ body_html: "<p>yo</p>", created_at: "", user: { name: "V" } }] });
    expect([got.author, got.text, got.replies[0]?.author, got.replies[0]?.text]).toEqual(["u", "hi", "V", "yo"]);
  });
});
