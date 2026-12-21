import { afterEach, describe, expect, it, vi } from "vitest";

// config reads the environment once; set the session before importing the source (tests never read .env)
process.env.ALLOW_SERVER_SESSIONS = "1";
process.env.INSTAGRAM_SESSION_ID = "sid";
process.env.INSTAGRAM_CSRF_TOKEN = "csrf";
process.env.INSTAGRAM_USER_ID = "123";
process.env.INSTAGRAM_ACCOUNTS = "nasa,natgeo";
const { fetchInstagram } = await import("../src/sources/instagram.js");

const html = '<script>["DTSGInitialData",[],{"token":"DTSG"}];["LSD",[],{"token":"LSD"}];{"IG_USER_EIMU":"123"}</script>';
const node = { code: "DgqSvVqn29N", media_type: 2, user: { username: "nasa" }, caption: { text: "Mars" }, image_versions2: { candidates: [{ url: "https://cdn/poster.jpg", width: 1080, height: 1080 }] }, video_versions: [{ url: "https://cdn/v.mp4" }] };
const response = (body: unknown) => ({ ok: true, status: 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), json: async () => body, headers: { get: () => null, getSetCookie: () => [] } });

const settle = async <T>(promise: Promise<T>): Promise<T> => {
  for (let i = 0; i < 8; i += 1) await vi.advanceTimersByTimeAsync(3000);
  return promise;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("instagram feed (GraphQL)", () => {
  it("reads the next account's newest posts and gives a cursor for older ones", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "https://www.instagram.com" || url === "https://www.instagram.com/") return response(html);
      bodies.push(String(init?.body));
      return response({ data: { xdt_api__v1__feed__user_timeline_graphql_connection: { edges: [{ node }], page_info: { has_next_page: true, end_cursor: "CURSOR" } } } });
    }));

    const page = await settle(fetchInstagram(null));
    expect(page.items.map((i) => i.url)).toEqual(["https://www.instagram.com/reel/DgqSvVqn29N/"]);
    expect(page.next).toBeTruthy();
    const form = new URLSearchParams(bodies[0]);
    expect(form.get("doc_id")).toBe("29059488230420563");
    expect(JSON.parse(form.get("variables")!).username).toBe("nasa");

    const older = await settle(fetchInstagram(page.next));
    expect(older.items).toHaveLength(1);
    expect(JSON.parse(new URLSearchParams(bodies[1]).get("variables")!).after).toBe("CURSOR");
  });
});
