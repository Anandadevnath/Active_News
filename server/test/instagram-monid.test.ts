import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// config reads the environment once; set it before importing the sources (tests never read .env)
process.env.ALLOW_SERVER_SESSIONS = "1";
process.env.INSTAGRAM_SESSION_ID = "sid";
process.env.INSTAGRAM_CSRF_TOKEN = "csrf";
process.env.INSTAGRAM_ACCOUNTS = "nasa";
process.env.MONID_API_KEY = "test-key";

// Instagram's top search (node:https): answers what `topsearch` holds
const topsearch = vi.hoisted(() => ({ status: 200, body: "{}" as string, calls: 0 }));
vi.mock("node:https", () => ({
  get: (_url: string, _opts: unknown, cb: (res: EventEmitter & { statusCode: number }) => void) => {
    topsearch.calls += 1;
    const res = Object.assign(new EventEmitter(), { statusCode: topsearch.status });
    queueMicrotask(() => {
      cb(res);
      res.emit("data", Buffer.from(topsearch.body));
      res.emit("end");
    });
    return Object.assign(new EventEmitter(), { destroy: () => {} });
  },
}));

const { fetchInstagram, searchInstagram, resetInstagramSearchGuard } = await import("../src/sources/instagram.js");
const { resetMonidBudget, spend, toInstagramItem } = await import("../src/sources/monid.js");

const reel = (code: string, handle: string) => ({
  url: `https://www.instagram.com/reel/${code}/`,
  author: { handle },
  text: `${handle} reel ${code}`,
  likes: 10,
  comments: 2,
  views: 300,
  postedAt: "2026-12-06T16:56:15.000Z",
  thumbnailUrl: "https://cdn/t.jpg",
});

/** monid answers with `handle`'s reels; records the handles asked for. */
function stubMonid(): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const handle = JSON.parse(String(init?.body)).input.body.handle as string;
    asked.push(handle);
    return new Response(JSON.stringify({ output: { reels: [reel(`${handle}1`, handle)], nextCursor: "NEXT" } }));
  }));
  return asked;
}

beforeEach(() => {
  resetMonidBudget();
  resetInstagramSearchGuard();
  topsearch.status = 200;
  topsearch.calls = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("Instagram through monid", () => {
  it("fills the feed from monid, not the account, and pages on with monid's cursor", async () => {
    const asked = stubMonid();
    const page = await fetchInstagram(null);
    expect(page.items.map((i) => i.url)).toEqual(["https://www.instagram.com/reel/nasa1/"]);
    expect(asked).toEqual(["nasa"]);
    const older = await fetchInstagram(page.next);
    expect(older.items).toHaveLength(1);
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(body.input.body).toEqual({ handle: "nasa", limit: 12, cursor: "NEXT" });
  });

  it("asks the account only which accounts fit the topic (verified first), once a day, and reads their posts through monid", async () => {
    topsearch.body = JSON.stringify({ list: [{ user: { username: "f1_fan_page" } }, { user: { username: "f1", is_verified: true } }, { user: { username: "scuderiaferrari", is_verified: true } }] });
    const asked = stubMonid();
    const items = await searchInstagram("formula 1", 0);
    expect(items.map((i) => i.author).sort()).toEqual(["@f1", "@scuderiaferrari"]);
    expect(asked.sort()).toEqual(["f1", "scuderiaferrari"]);
    await searchInstagram("Formula 1", 1);
    expect(topsearch.calls).toBe(1); // the second page and the other spelling reuse the day's answer
  });

  it("keeps only on-topic posts from an unverified account that Instagram's search returned", async () => {
    topsearch.body = JSON.stringify({ list: [{ user: { username: "gamenews" } }] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ output: {
      reels: [{ ...reel("a", "gamenews"), text: "Nintendo Switch 2 sales record" }, { ...reel("b", "gamenews"), text: "Will you play GTA 6?" }],
      nextCursor: null,
    } }))));
    expect((await searchInstagram("nintendo switch 2", 0)).map((i) => i.title)).toEqual(["Nintendo Switch 2 sales record"]);
  });

  it("rests the account for hours after a lock, and still reads a topic that is an account name", async () => {
    topsearch.status = 403;
    const asked = stubMonid();
    const items = await searchInstagram("nasa", 0);
    expect(items.map((i) => i.author)).toEqual(["@nasa"]);
    await expect(searchInstagram("zzqqxx", 0)).resolves.toHaveLength(1); // monid answers any handle in this stub
    expect(topsearch.calls).toBe(1); // paused: the second topic did not ask the locked account
    expect(asked).toEqual(["nasa", "zzqqxx"]);
  });
});

describe("monid free limits", () => {
  it("keeps half of each hour for searches and stops before monid's limit", () => {
    const now = 1_000_000_000;
    for (let i = 0; i < 20; i += 1) spend("feed", now);
    expect(() => spend("feed", now)).toThrow(/feed share/);
    for (let i = 0; i < 25; i += 1) spend("search", now);
    expect(() => spend("search", now)).toThrow(/hourly limit/);
    expect(() => spend("search", now + 60 * 60_000 + 1)).not.toThrow(); // a new hour
  });

  it("hands reading to the account when monid answers 429, and leaves monid alone while it rests", async () => {
    const monidCalls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("monid")) {
        monidCalls.push(url);
        return new Response("", { status: 429 });
      }
      return new Response("blocked", { status: 500 }); // the account's own read: any answer, it was asked
    }));
    await fetchInstagram(null).catch(() => {});
    await fetchInstagram(null).catch(() => {});
    expect(monidCalls).toHaveLength(1);
    const asked = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
    expect(asked.some((u) => u.includes("instagram.com"))).toBe(true);
  }, 15_000); // the account's reads keep their real spacing

  it("retries once after a network failure instead of leaving the feed empty", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls <= 2) throw new TypeError("fetch failed"); // monid, then the account: the network is not up yet
      return new Response(JSON.stringify({ output: { reels: [reel("x1", "nasa")], nextCursor: null } }));
    }));
    expect((await fetchInstagram(null)).items).toHaveLength(1); // real time: the 3 s retry wait plus the account's request spacing
  }, 20_000);

  it("serves an account's newest page from memory for 30 minutes, to the feed and to searches", async () => {
    const asked = stubMonid();
    await fetchInstagram(null);
    await fetchInstagram(null);
    expect(asked).toEqual(["nasa"]);
  });

  it("turns a reel into a card with caption, author, counts and date", () => {
    expect(toInstagramItem(reel("DgnVN8gvDk7", "nasa"))).toMatchObject({
      platform: "instagram",
      url: "https://www.instagram.com/reel/DgnVN8gvDk7/",
      author: "@nasa",
      title: "nasa reel DgnVN8gvDk7",
      publishedAt: "2026-12-06T16:56:15.000Z",
      thumbnail: "https://cdn/t.jpg",
      metrics: { score: 10, comments: 2, views: 300 },
    });
  });
});
