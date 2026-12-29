import { gzipSync } from "node:zlib";

import cors from "cors";
import express, { type Express, type Request, type RequestHandler } from "express";

import type { Searcher } from "./search.js";
import { youtubeId } from "./media.js";
import { PROFILE_PLATFORMS, loadProfile, type ProfilePlatform } from "./sources/profiles.js";
import { loadChannel } from "./sources/youtube-channel.js";
import { loadStory } from "./story.js";
import type { NewsStore } from "./store.js";
import { KINDS, PLATFORMS, SORTS, type Filter, type Kind, type NewsItem, type Platform, type Sort } from "./types.js";

const HEARTBEAT_MS = 25_000;
const MAX_OFFSET = 1_000_000;
const MAX_LIMIT = 60;
const MAX_QUERY = 120;
const MIN_GZIP = 1024; // below this the header costs more than it saves
const MAX_SEARCH_PAGE = 10_000;
const MAX_SEED = 2_147_483_647;
const SEARCH_RATE = { windowMs: 60_000, max: 120 }; // a custom feed sends one search per topic, twice (quick + full), plus the next page
const SUGGEST_RATE = { windowMs: 60_000, max: 120 }; // suggestions never touch the platforms, only the in-memory pool
const STORY_RATE = { windowMs: 60_000, max: 40 }; // each story page reads the platform and maybe the article
const MAX_URL = 2_000;
const MAX_PROFILE_PAGE = 100;

class BadRequest extends Error {}

function parseFilter(value: unknown): Filter {
  if (value === undefined || value === "all") return "all";
  if (typeof value === "string" && (PLATFORMS as readonly string[]).includes(value)) return value as Platform;
  throw new BadRequest(`platform must be "all" or one of: ${PLATFORMS.join(", ")}`);
}

function parseSort(value: unknown): Sort {
  if (value === undefined) return "hot";
  if (SORTS.includes(value as Sort)) return value as Sort;
  throw new BadRequest(`sort must be one of: ${SORTS.join(", ")}`);
}

function parseKind(value: unknown): Kind | undefined {
  if (value === undefined || KINDS.includes(value as Kind)) return value as Kind | undefined;
  throw new BadRequest(`kind must be one of: ${KINDS.join(", ")}`);
}

function parseInt(value: unknown, name: string, fallback: number, max: number, min = 0): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequest(`${name} must be an integer from ${min} to ${max}`);
  return n;
}

function parseUrl(value: unknown, name: string): string {
  const raw = typeof value === "string" ? value : "";
  if (!raw || raw.length > MAX_URL || !/^https?:\/\//.test(raw) || !URL.canParse(raw)) throw new BadRequest(`${name} must be an http(s) link`);
  return raw;
}

function parseQuery(value: unknown): string {
  const q = typeof value === "string" ? value.trim() : "";
  if (!q || q.length > MAX_QUERY) throw new BadRequest(`q must be 1 to ${MAX_QUERY} characters`);
  return q;
}

/** Tiny fixed-window limiter: search fans out to external platforms, so cap it per client. */
function rateLimit({ windowMs, max }: typeof SEARCH_RATE): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let sweepAt = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= sweepAt) {
      // drop finished windows, so one entry per visitor ever seen does not pile up
      for (const [ip, e] of hits) if (e.resetAt <= now) hits.delete(ip);
      sweepAt = now + windowMs;
    }
    const key = req.ip ?? "unknown";
    const entry = hits.get(key);
    const current = entry && entry.resetAt > now ? { ...entry, count: entry.count + 1 } : { count: 1, resetAt: now + windowMs };
    hits.set(key, current);
    if (current.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((current.resetAt - now) / 1000)));
      res.status(429).json({ error: "Too many searches. Try again in a minute." });
      return;
    }
    next();
  };
}

const wrap =
  (handler: (req: Request) => Promise<unknown> | unknown): RequestHandler =>
  async (req, res) => {
    try {
      res.json(await handler(req));
    } catch (err) {
      if (err instanceof BadRequest) {
        res.status(400).json({ error: err.message });
        return;
      }
      console.error(err);
      res.status(500).json({ error: "Something went wrong on the server." });
    }
  };

export function createApp(store: NewsStore, searcher: Searcher, webOrigin: string, behindProxy = false): Express {
  const app = express();
  app.disable("x-powered-by");
  // behind Render's proxy every request comes from the proxy: read the visitor's address from X-Forwarded-For,
  // or all readers would share one search limit. Off elsewhere, where a client could forge that header.
  if (behindProxy) app.set("trust proxy", 1);
  app.use(cors({ origin: webOrigin, methods: ["GET"] }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  // JSON answers go out compressed (a feed page is ~25 kB). The event stream writes for itself and is left alone.
  app.use((req, res, next) => {
    const plain = res.json.bind(res);
    res.json = (body: unknown) => {
      res.vary("Accept-Encoding");
      const text = JSON.stringify(body);
      if (text.length < MIN_GZIP || req.acceptsEncodings("gzip") !== "gzip") return plain(body);
      res.type("json").setHeader("Content-Encoding", "gzip");
      return res.send(gzipSync(text)); // send() still adds the ETag and answers 304
    };
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/status", (_req, res) => {
    res.json({ sources: store.statuses() });
  });

  app.get(
    "/api/feed",
    wrap((req) =>
      store.feed(
        parseFilter(req.query.platform),
        parseInt(req.query.offset, "offset", 0, MAX_OFFSET),
        parseInt(req.query.limit, "limit", 30, MAX_LIMIT, 1),
        req.query.seed === undefined ? undefined : parseInt(req.query.seed, "seed", 0, MAX_SEED),
        parseSort(req.query.sort),
        parseKind(req.query.kind),
      ),
    ),
  );

  app.get(
    "/api/search",
    rateLimit(SEARCH_RATE),
    wrap((req) =>
      searcher.search(
        parseQuery(req.query.q),
        parseFilter(req.query.platform),
        parseInt(req.query.page, "page", 0, MAX_SEARCH_PAGE),
        parseSort(req.query.sort),
        req.query.fast === "1", // answer within ~1.5s with what has arrived; the client asks again for the full page
      ),
    ),
  );

  app.get(
    "/api/story",
    rateLimit(STORY_RATE),
    wrap(async (req) => {
      const filter = parseFilter(req.query.platform);
      if (filter === "all") throw new BadRequest("platform must name one platform");
      const url = parseUrl(req.query.url, "url");
      const pooled = store.find(filter, url);
      // a search result is not in the pool: the page sends the links it has, and every fetch checks its own host
      const item: NewsItem = pooled ?? {
        platform: filter,
        url,
        discussionUrl: req.query.discussion === undefined ? null : parseUrl(req.query.discussion, "discussion"),
        id: `${filter}:${url}`,
        title: "",
        author: "",
        description: "",
        publishedAt: null,
        video: null,
        thumbnail: null,
        metrics: {},
        rank: 0,
        heat: 0,
        rising: false,
      };
      return { ...(await loadStory(item)), item: pooled ?? null };
    }),
  );

  app.get(
    "/api/profile",
    rateLimit(STORY_RATE),
    wrap(async (req) => {
      const platform = parseFilter(req.query.platform);
      const url = parseUrl(req.query.url, "url");
      const page = parseInt(req.query.page, "page", 0, MAX_PROFILE_PAGE);
      const author = typeof req.query.author === "string" ? req.query.author.slice(0, MAX_QUERY) : "";
      let profile;
      if (platform === "youtube") {
        const video = youtubeId(url);
        if (!video) throw new BadRequest("url must be a YouTube video");
        profile = await loadChannel(video, page);
      } else {
        if (!(PROFILE_PLATFORMS as readonly string[]).includes(platform)) throw new BadRequest("this platform has no profiles here");
        profile = await loadProfile(platform as ProfilePlatform, url, author, page);
      }
      return { ...profile, items: profile.items.map((i) => ({ ...i, id: `${i.platform}:${i.url}`, rank: 0, heat: 0, rising: false })) };
    }),
  );

  app.get(
    "/api/suggest",
    rateLimit(SUGGEST_RATE),
    wrap((req) => ({ suggestions: store.suggest(parseQuery(req.query.q), parseFilter(req.query.platform)) })),
  );

  /** Server-Sent Events: "status" for platform state, "new" when a refresh finds new stories. */
  app.get("/api/stream", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send("status", { sources: store.statuses() });

    const onStatus = () => send("status", { sources: store.statuses() });
    const onNew = (payload: { platform: Platform; added: number }) => send("new", payload);
    const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
    store.on("status", onStatus);
    store.on("new", onNew);
    req.on("close", () => {
      clearInterval(heartbeat);
      store.off("status", onStatus);
      store.off("new", onNew);
    });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });
  return app;
}
