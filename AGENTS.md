# Active News — Agent Instructions

## Project Structure

Monorepo with two workspaces:

| Folder | Stack | Role |
|--------|-------|------|
| `server/` | Express 5, TypeScript (ESM, NodeNext) | API: polls the platforms `enabledSources()` returns, scores heat, serves feed/search/SSE |
| `web/` | Next.js 16, React 19, Tailwind CSS 4 | Frontend: feed, search, video players, endless scroll |

## Commands

Run from repo root:

| Command | What it does |
|---------|--------------|
| `npm install` | Installs all workspaces |
| `npm run dev` | Starts server (tsx watch) + web (next dev) with hot reload |
| `npm run start` | Starts both without hot reload |
| `npm run build` | Builds web for production (`next build`) |
| `npm test` | Runs the server tests (Vitest), then the extension tests (`node --test extension/*.test.js`) |
| `npm run typecheck` | Type-checks server (`tsc --noEmit`) + web (`tsc --noEmit`) |
| `npm run check:platforms` | Live check against a running API (`--api`, default `:4000`): 3 searches per platform (results, ≥ 80% relevant) and each feed past 1,000 stories (`--target`); exits 1 on a failure. Real network, ~3 min |
| `npm run load-test` | Feed latency one at a time and 20 at once against a running API; `--pid <server pid>` adds RSS and server CPU per request (Linux) |

Server-only: `npm run test -w server`, `npm run typecheck -w server`
Web-only: `npm run build -w web`, `npm run lint -w web`. Web has **no** `typecheck` script — type-check it with `npx -w web tsc --noEmit`.

Single server test: `npx -w server vitest run test/<file>.test.ts`

## Setup (one-time)

1. **Node 22.12+** (the Docker image uses 24): Vitest 5.1 declares `^22.12.0 || ^24.0.0 || >=26.0.0`, so `npm test` needs it
2. **Python 3.13 + uv**: `uv venv --python 3.13 .venv && uv pip install --python .venv -e .` — installs `yt-dlp` (YouTube fallback; the server prefers `.venv/bin/yt-dlp`, then `PATH`) and `scrapling`, which the workspace MCP server in `.mcp.json` runs from `.venv/bin/scrapling`

## Environment

Config lives in `server/src/config.ts`. No `.env.example` is committed: create `server/.env` (git-ignored) by hand. Variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` / `HOST` | `4000` / `127.0.0.1` | API listen address |
| `WEB_ORIGIN` | `http://localhost:3000` | CORS origin |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | API URL for web |
| `ALLOW_SERVER_SESSIONS` | unset | `1` makes `config` honour the Instagram/X cookie vars; otherwise they read as empty |
| `INSTAGRAM_SESSION_ID` / `INSTAGRAM_CSRF_TOKEN` / `INSTAGRAM_USER_ID` | unset | Cookies from a logged-in instagram.com session; without the first two, `enabledSources()` leaves Instagram out unless `MONID_API_KEY` is set |
| `INSTAGRAM_USER_AGENT` | unset | The session browser's exact `navigator.userAgent`; requests fall back to a Chrome UA, which Instagram sometimes rejects |
| `INSTAGRAM_ACCOUNTS` | unset | Accounts whose posts fill the Instagram feed (up to 6) |
| `MONID_API_KEY` (then `MONID_API_KEY_01`, `_02`…; each may hold several, comma-separated) | unset | monid.ai keys, used one at a time in order: they read accounts' reels without an Instagram login. With no cookies, the feed also needs `INSTAGRAM_ACCOUNTS`, and search finds only a topic that is itself an account name |
| `X_AUTH_TOKEN` / `X_CT0` | unset | `auth_token` and `ct0` cookies from a logged-in x.com session; without both, `enabledSources()` leaves X out |
| `X_USER_AGENT` | unset | The session browser's `navigator.userAgent`; falls back to a Chrome UA |
| `YTDLP_BIN` | `.venv/bin/yt-dlp` if present, else `yt-dlp` on `PATH` | YouTube fallback binary |
| `DATABASE_URL` | unset | Postgres URL (Supabase **Session pooler** string: Render is IPv4-only, Supabase's direct host is IPv6) for the snapshot; unset = `server/.cache/pool.json` |
| `TRUST_PROXY` | unset | `1` = read the visitor IP from `X-Forwarded-For` (one proxy hop) for the search rate limit. On automatically on Render (`RENDER=true`); leave unset when the server is reachable directly |

`server/.env` is loaded via `process.loadEnvFile` in `config.ts`, **unless running under Vitest** — tests never read `.env`, so they cannot hit real APIs with your keys. Real environment variables win over the file.

## Architecture Notes

No shared package: the workspaces meet only at the HTTP API. The only database is the optional Postgres snapshot store (`DATABASE_URL`).

**Server** (`server/src/`)

- **Entry point**: `index.ts` — wires `NewsStore` + `Searcher`, restores the snapshot, starts polling once `listen` succeeds, saves the snapshot on SIGINT/SIGTERM
- **Sources**: one module per platform the server reads, in `sources/*.ts` (Substack is in `feeds.ts`), exporting `fetch<Platform>(cursor)` → `Page` and an optional `search<Platform>(query, page, sort)`; registered in `sources/index.ts` (`SOURCES: Record<Platform, SourceDef>`) with `intervalMs` and optional `live` (HN stream), `replaceOnRefresh` (4chan), `readAhead`. `fetch(null)` is the live first page every refresh re-reads; any other cursor is a deeper page
- **How each platform is read** — this decides which helper a source uses and which test mock applies:

  | Platforms | Read through | Login |
  |-----------|--------------|-------|
  | `hackernews` | Firebase lists (top, best, new, Ask, Show, Jobs) + Algolia for older posts (`fetchJson`); new stories pushed by HN's live SSE stream | none |
  | `bluesky`, `mastodon`, `lemmy` | each site's public API (`fetchJson`) | none |
  | `4chan` | catalog API through `spaced()` (1.1 s apart, 4chan's rule) + FoolFuuka archives | none |
  | `youtube` | `youtubei.js` (Innertube — its own HTTP, not `http.ts`); yt-dlp via `runCli` as fallback | none |
  | `news` | outlet RSS/Atom feeds (`outlets.ts`) + Google News RSS through `spaced(2000)` | none |
  | `instagram` | the private web GraphQL API a logged-in browser uses (`PolarisProfilePostsTabContentQuery_connection` on `/api/graphql`), direct `fetch` through `spaced(2500)`; reels through monid.ai first when `MONID_API_KEY` is set (`monid.ts`) | session cookies or `MONID_API_KEY` |
  | `x` | the private web GraphQL API (`HomeTimeline`, `ListLatestTweetsTimeline`, `SearchTimeline`); query IDs + features read from fa0311/TwitterInternalAPIDocument (6 h cache), each call signed with `x-client-transaction-id`; direct `fetch` through `spaced(1500)` | session cookies (required) |
  | `trends` | Google Trends RSS, one country per page (`fetchText`) | none |
  | `substack` | publications' RSS feeds (`fetchText`) + the post search API through `spaced(500)` (`fetchJson`), in `feeds.ts` | none |
  | `devto` | public articles API + its Algolia search (`fetchJson`) | none |
  | `twitch` | the site's own GraphQL, signed out, with its public client ID (`fetchJson` POST); no cursor paging | none |
  | `threads` | posts embedded in the signed-out home and search pages, asked with browser navigation headers (`fetchText`) | none |
  | `facebook`, `quora`, `reddit` | the browser extension only (`extension/<platform>.js`, `<platform>-net.js`); the server's `fetch` always rejects | the reader's own, in their browser |

- **Pool / paging / snapshot**: `store.ts` (`NewsStore`, an `EventEmitter` emitting `status` and `new`; up to 20,000 stories per platform); latest-sort merge in `latest.ts` (`LatestMerge`); heat scoring in `heat.ts`; sort/interleave/query helpers in `feed.ts`; live search in `search.ts` (`Searcher`: a pill asks for the platform's own order, `orders` in `sources/index.ts`, and for its best matches only where that leaves the first page thin; 2-min page cache per filter and pill, on top of `search-cache.ts` — each platform's results per query/sort/page shared by every reader and filter, identical searches in flight share one call, 10 min / 30 min for X and Instagram, stale results up to 2 h served when the platform fails, errors never cached)
- **Source helpers**: `sources/http.ts` (all network and CLI access — see Conventions), `sources/pager.ts` (`QueryPager`: cursor-paged search behind page numbers; `windowPage`: newest first where a platform only filters by age; `searchLists`: search for a platform that has none, over the lists it publishes, each kept 5 min), `sources/spaced.ts` (`spaced(gapMs)`: one-at-a-time queue for rate-limited sites; tasks started inside `urgently()` — every `Searcher` platform search — go ahead of waiting feed polls), `sources/interests.ts` (`INTERESTS` — label, query, RSS feeds — plus `topicAt`/`stepOf`/`rotation` for refreshes that take turns over the interests), `sources/article.ts` / `sources/outlets.ts` (cheerio: article meta tags / RSS + Atom feeds), `media.ts` (item normalising: `clip`, `stripHtml`, `videoFor`, `youtubeId`…)
- **Cache**: pool persisted through `snapshot-store.ts` and restored at startup — 3,000 stories per platform, anything older than 24 h dropped. Without `DATABASE_URL`: `server/.cache/pool.json` every 2 min (atomic `.tmp` + rename). With it: `PostgresSnapshotStore`, gzipped JSON in table `news_snapshots` (created on first use, last 2 rows kept) every 10 min. Both also save on SIGINT/SIGTERM. Its test runs only with `TEST_DATABASE_URL` set
- **API** (`app.ts`, `createApp(store, searcher, webOrigin)`; GET-only, CORS limited to `WEB_ORIGIN`): `/api/feed` (limit ≤ 60), `/api/search` (rate-limited 120/min per IP, `fast=1` for partial), `/api/story` (40/min per IP: one post's full text, article and comments), `/api/suggest` (120/min, pool only), `/api/status`, `/api/stream` (SSE: `status` and `new` events, 25 s heartbeat), `/api/health`

**Web** (`web/`)

- `app/page.tsx` only renders `<Feed />`. `components/feed/Feed.tsx` is the stateful client root (filter, sort, search, suggestions, drawer); `useFeedPages.ts` owns paging and endless scroll and `FeedList.tsx` draws its list; `NewsCard`, `RisingShelf`, `ScrollRow`, `Sidebar`, `VideoPlayer`, `icons` and `platformStyle.ts` are presentational. `components/` is grouped into `feed/`, `story/`, `filters/` and `layout/`; shared pieces sit at its root
- `lib/`: `api.ts` (every API call, `cache: "no-store"`), `types.ts` (copy of the server types), `seen.ts` (seen-story IDs in localStorage, 12 h), `useLiveStatus.ts` (the `/api/stream` SSE connection), `useNow.ts`, `format.ts`
- `next.config.ts` turns on `cacheComponents` and `partialPrefetching`; the page is static and every request to the API is made from the client components — nothing fetches on the server (`layout.tsx` and `page.tsx` are the only server components)

## Conventions

- **Imports**: the server is NodeNext ESM run straight from TypeScript by `tsx` (no build step, in Docker too), so relative imports **must** end in `.js` (`./store.js`). Web imports use the `@/` alias for the `web/` root (`@/lib/types`), no extension
- **Hand-synced copies** (no shared package): `server/src/types.ts` ↔ `web/lib/types.ts` (`PLATFORMS`, `NewsItem`, `Sort`… — change one, mirror the other); interests in `sources/interests.ts` ↔ `TOPICS` in `web/lib/types.ts`
- **Network access** goes through `sources/http.ts`: `fetchText`/`fetchJson` for platform APIs; `fetchPublicText` for URLs taken from posts (https only, refuses private/loopback addresses, re-checks every redirect — the SSRF guard, don't bypass it); `runCli` (no shell) for yt-dlp. The only direct network calls, each to its own fixed host, are the HN live SSE stream (`hackernews.ts`), X's GraphQL API (`x.ts`, which uses `fetchJson` only for the public query-ID document), Instagram's web and mobile APIs (`instagram.ts`: `fetch` and `node:https`) and monid.ai (`monid.ts`); `youtubei.js` does its own HTTP
- **Bump `SNAPSHOT_VERSION`** in `store.ts` whenever `RawItem` changes shape, so stale `pool.json` files are ignored. That includes changes to how items are normalised (a new `Video` kind, a URL filter): the pool stores finished `RawItem`s and `restore()` merges them as-is — nothing is re-parsed on the way back in
- **Error text is an interface**: `fixHint()` in `web/lib/types.ts` matches substrings of server error messages (`Google News`, `not found`) — keep them when rewording a source's errors
- **Feed seed**: `newSeed()` in `web/lib/api.ts` shuffles equal-heat stories per visit; reuse it for every page of that visit or paging breaks
- **Styling**: Tailwind 4 utilities only; `app/globals.css` holds design tokens and nothing else. Dark theme only, fonts Geist + Newsreader via `next/font/google`. Tailwind only sees literal class names, so platform classes live as full strings in `platformStyle.ts` — never build a class name by concatenation
- **CSP** (`next.config.ts`; no nonce, so the page stays static): scripts are `'self'` + inline only; frames only from `https://www.youtube-nocookie.com` (YouTube embeds must use that host); `connect-src` is `'self'` + `NEXT_PUBLIC_API_URL` — add a host there before the web app fetches or streams from it. `Referrer-Policy: no-referrer` is deliberate: X's video host answers 403 to any Referer. Facebook's and Instagram's want one from their own site, which the extension sets (the `media` rule in `extension/background.js`; Chrome applies it only with `host_permissions` for the file hosts and for the app's own sites); check their files in a browser with a normal user agent, as they let HeadlessChrome through

**Adding a platform** — TypeScript walks you through most of it, since `SOURCES`, `PLATFORM_LABEL`, `ACCENT` and `LOGO` are all `Record<Platform, …>`:

1. Add the id to `PLATFORMS` in **both** types files
2. Write `sources/<platform>.ts` (`fetch<Platform>`, optional `search<Platform>`) and register it in `sources/index.ts`
3. Web: `--color-<platform>` token in `globals.css`, `ACCENT` in `platformStyle.ts`, `LOGO` in `PlatformLogo.tsx`, `PLATFORM_LABEL` in `lib/types.ts`; CSP hosts in `next.config.ts` if it embeds or loads from new hosts
4. Tests in `server/test/` following the mocking patterns under Testing

## Testing

- Server tests: `server/test/*.test.ts` (Vitest, no config file; run with `-w server`). No web tests configured
- `npm test` takes ~15 s, ~14 of them in `search-sources.test.ts` (real 2 s spacing between Google News requests); every other file finishes in under a second
- Tests make no network calls and never read `.env`. Isolation patterns:
  - **Mock the boundary module** (most source tests): `const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));` then `vi.mock("../src/sources/http.js", () => ({ fetchJson }))`. The factory exports only the helpers the source imports: when a source starts using another one, add it there or the import is `undefined`
  - **Stub `global.fetch`** with `vi.stubGlobal("fetch", …)` for the code that calls `fetch` itself: `http.test.ts`, `hn-live.test.ts`, `instagram-feed.test.ts`, `instagram-monid.test.ts`, `monid-keys.test.ts`, `x.test.ts` (which also mocks `x-client-transaction-id` and `config.js`)
  - **Fake timers** for anything clock-driven: `store.test.ts` and `searcher.test.ts` (`vi.useFakeTimers()` + `advanceTimersByTimeAsync`); `hn-live.test.ts` and `search-sources.test.ts` pass `toFake: [...]` to freeze only `Date` or `setTimeout`
- Store, search and API tests (`store.test.ts`, `searcher.test.ts`, `app.test.ts`) build `NewsStore` / `Searcher` / `createApp` from in-memory fake `SourceDef`s (`fake-sources.ts`) — the constructor takes a partial source map, so one platform is enough
- Parsers (`parseHnItem`, `parseThread`, `parseEntry`…) are tested with plain fixture objects: keep parsing functions exported and free of side effects
- `npm run typecheck -w server` covers `test/` too (`tsconfig.json` includes it)

## Deploy

- Render blueprint (`render.yaml`) builds `server/Dockerfile` and serves only the API; frontend deploys separately (Vercel) with `WEB_ORIGIN` set to the Vercel URL
- The image runs the TypeScript source directly (`node --import tsx src/index.ts`) — there is no server build step. It installs only the standalone `yt-dlp` binary
- In Docker: `HOST=0.0.0.0 PORT=10000 NODE_ENV=production`; `render.yaml` sets `NODE_OPTIONS=--max-old-space-size=384` (free plan has 512 MB)
- Free Render plan sleeps after 15 min idle; ping `/api/health` to keep it awake

## TypeScript

- No root tsconfig; server uses `server/tsconfig.json` (NodeNext ESM, strict, `noUncheckedIndexedAccess` — indexed access yields `T | undefined`)
- Web uses `web/tsconfig.json` (bundler resolution, `@/*` → `./*`) — Next.js 16 conventions (see `web/AGENTS.md`)

## Known Quirks

- **News search**: Uses Google News RSS (rate-limited: 2s spacing, 2min pause on 429)
- **Bluesky videos**: HLS streams — cards show thumbnail, open post
- **Mastodon search**: Hashtag-only (no full-text without login)
- **Instagram**: no anonymous API exists (verified: profile/hashtag/GraphQL all answer a login wall), so `instagram.ts` needs session cookies plus that browser's exact user agent from a real login, or a `MONID_API_KEY`, and is registered only when `enabledSources()` sees either; read-only, 2.5 s apart, 10-min refresh. Feed = every `INSTAGRAM_ACCOUNTS` timeline, page after page; search = the query's top accounts from `fbsearch/topsearch_flat` (mobile headers, `node:https` — fetch's Sec-Fetch is rejected) and their posts
- **X**: no free anonymous API, so `x.ts` uses the logged-in web API with `X_AUTH_TOKEN` + `X_CT0` (against X's ToS — spare account); read-only, 1.5 s apart, 3-min refresh. Each answer's `x-rate-limit-remaining`/`-reset` is tracked per endpoint: once one is used up, `x.ts` stops calling it and throws `X rate limit: searches resume in N min` (keep the `X rate limit` substring: `fixHint`). X rotates GraphQL query IDs: a 404 refetches the ID document and retries once. Feed = 5 pages of the home timeline (`For you` repeats itself after that), then each interest's public X List (`xList` in `interests.ts`, 100 posts a request) in turn; search = `Top` (hot) / `Latest` (latest) through `QueryPager`. Rate limits are per account and per endpoint, 15-min windows: lists and home 500, search only 50 — never page the feed through search, or the search box gets 429s
- **4chan archives**: 42 of 53 work-safe boards; /tv/ /sp/ /x/ /adv/ (and /trv/ /po/ /cm/ /gd/ /o/ /lgbt/) are live-only. warosu serves HTML search and rate-limits bursts, so it gets a budget and a cooldown
- **The API has no auth.** It binds to 127.0.0.1 by default; the Docker image binds to 0.0.0.0, so the Render deploy is public. That is acceptable only while it stays GET-only and serves public posts: add auth before it writes or exposes private data, and leave `ALLOW_SERVER_SESSIONS` unset on a public server

## References

- `README.md` — full feature list, API docs, source table
- `docs/architecture-plan.md` — the plan to serve ~100 users on free hosting (Render + Supabase), its baseline numbers and phases
- `docs/source-references.md` — open-source projects to read when a platform source breaks. It carries a rule: learn the technique, never copy AGPL/GPL code into this repo
- `DESIGN.md` — Vercel/Geist design-system analysis (type scale, radius, spacing, do's and don'ts). It describes a light canvas; the app is dark-only, so `web/app/globals.css` and the components are the source of truth for the actual look
- `web/AGENTS.md` — Next.js 16 agent rules, re-added by `next dev` on every run (commit it rather than deleting it). It points to the bundled Next docs, which live at `node_modules/next/dist/docs/` in the repo root (`next` is hoisted, not under `web/`) — read the relevant guide before writing Next code
- Not project code — exclude from searches: `graphify-out/` (root, `server/`, `web/`: generated code-graph output, git-ignored), `.serena/`, `.claude/`, `.playwright-mcp/` (other agent tooling state), `.agents/skills/` (workspace skills)
