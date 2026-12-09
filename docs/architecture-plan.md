# Architecture plan: run for ~100 users on free hosting

Status: proposal, nothing built yet (2026-12-09).

## Goal and constraints

Chosen by the project owner:

| Question | Answer |
|---|---|
| Users at the same time | up to ~100 |
| Hosting budget | free tiers only |
| Instagram / X search (one logged-in account each) | shared: cache results, queue when the account's limit is used up |
| User accounts | optional (saved topics, seen stories across devices) |

Out of scope for now: more than one API server, a shared types package, web tests (worth doing, but they do not serve this goal).

## Free-tier facts this plan depends on

Read from the providers' pages on 2026-12-09. Re-check them before building, since providers change free plans.

| Provider | Fact | Consequence |
|---|---|---|
| Render free web service ([docs](https://render.com/docs/free)) | 0.1 CPU, 512 MB RAM | CPU, not RAM, is the tight limit (see baseline) |
| | spins down after 15 min without traffic; spin-up takes about a minute | pollers stop while asleep; the first visitor waits |
| | filesystem lost on every redeploy, restart or spin-down; Render may restart a free service at any time; no persistent disks | `server/.cache/pool.json` does not survive in production |
| | 750 free instance hours per workspace per month | one service running 24/7 (744 h in a 31-day month) fits, a second does not |
| | free Postgres expires 30 days after creation; free Key Value is in-memory only | neither can hold data long-term |
| Supabase free ([pricing](https://supabase.com/pricing)) | 500 MB database, 50,000 monthly active users for Auth, 2 active projects | enough for snapshots and accounts |
| | paused after 1 week of inactivity | the server's regular snapshot writes keep it active |
| Neon free ([pricing](https://neon.com/pricing)) | 1 GB, 100 CU-hours per project per month, scale-to-zero after 5 min | snapshot writes every few minutes keep it awake and use up the compute hours |
| Upstash Redis free ([pricing](https://upstash.com/pricing/redis)) | 500K commands per month (about 11 per minute) | too few for a per-request cache |

Choice: **Supabase** (Postgres + Auth) is the only external service. Caches stay in the server's memory: with one server there is nothing to share them with.

## Baseline (measured 2026-12-09, local machine, full CPU)

One server process with the restored snapshot and all 10 platforms polling:

| Measure | Value |
|---|---|
| Stories in memory | 24,579 |
| Memory (RSS) | 291 MB idle, 305 MB after load |
| `pool.json` | 12.4 MB |
| `/api/feed` (30 stories), one request at a time | p50 22 ms, p95 24 ms |
| `/api/feed`, 20 requests at once (200 total) | p50 434 ms, p95 470 ms |

CPU profile under feed load: the feed's sort and shuffle (`shuffleByHeat`, `seededRandom`, `byHeat`, `interleave` in `feed.ts`) take about half of all active CPU. They are recomputed over the whole pool on every request.

Phase 0 baseline from the repo scripts (same machine, fresh server, all 10 platforms):

```
npm run load-test -- --pid <server pid>
server pid …: RSS 291 MB, background CPU 8.6% of one core
one at a time            n=50  p50=16.4 ms p95=18.6 ms max=26.2 ms    59.8 req/s
20 at once               n=200 p50=256.6 ms p95=561.6 ms max=2106.2 ms 64.9 req/s
server CPU ≈ 15 ms per feed request; RSS after load 296 MB
```

`npm run check:platforms`: 28 of 30 searches and 10 of 10 feeds (1,000+ stories each) passed.

| Failure | Detail |
|---|---|
| Reddit "where winds meet" | 0 results on the first run, 115 on a rerun minutes later (the "gta 6" search also varied, 158 then 7): the archive fallbacks (Arctic Shift, PullPush) are intermittent from this network |
| Instagram "where winds meet" | 77.3% relevant, under the 80% bar: posts of the matched accounts that do not mention the game |

Feed checks for 9 platforms answered from the restored snapshot (0 s); only X loaded new pages live (1,044 stories in 47 s).

What that means on Render free: at 0.1 CPU a 22 ms request costs about 220 ms, so 20 visitors scrolling at once wait several seconds. Memory is fine today (305 of 512 MB), but the store allows 20,000 stories per platform, and 10 full platforms would not fit.

## Problems, in order of impact

1. **Feed CPU per request.** Each request sorts and shuffles every story. This is the real limit for 100 users.
2. **The pool is lost in production.** Every spin-down or restart starts with an empty feed, which takes minutes to refill and spends Instagram and X request budget again.
3. **The server sleeps.** After 15 idle minutes polling stops, and the next visitor waits about a minute.
4. **Shared account limits.** X allows 50 searches per 15 minutes per account, and 100 users share one account. Today a busy minute turns into 429 errors for everyone.
5. **Memory cap too high.** 20,000 stories per platform can exceed 512 MB.
6. **No accounts.** Seen stories and preferences live only in one browser's localStorage.

## Target design

```
                 Vercel (static Next.js)
                         │  HTTPS, CORS = WEB_ORIGIN
                         ▼
   ┌──────────────── Render free: one Node process ────────────────┐
   │  API (app.ts)                                                  │
   │   ├─ /api/feed ── FeedCache (sorted views, per filter + sort)  │
   │   ├─ /api/search ─ SearchCache + single-flight ─┐              │
   │   └─ /api/me/* ── verifies Supabase JWT          │              │
   │  NewsStore (pool, capped per platform)           │              │
   │  Pollers (sources/*) ── RequestBudget per account ◄┘            │
   │  SnapshotStore: file (dev) | Postgres (prod)                   │
   └──────────────┬─────────────────────────────────────────────────┘
                  ▼
        Supabase: Postgres (snapshots, user data) + Auth
```

Still one process: one free service, no network hops between parts, no queue.

### 1. Feed cache

- Keep each sorted view (per filter + sort) ready and rebuild it only when the pool changes (the store already emits `new` and `status`). Rebuilds are throttled to at most one every few seconds.
- The per-visit `seed` shuffle stays, but only reorders stories that tie on heat within the page being served, instead of the whole pool.
- Target: under 3 ms CPU per feed request locally (under ~30 ms on Render), with the same order for a given seed as today.
- Tests: the same seed gives the same pages; paging has no repeats or gaps; a new story appears after a rebuild.

### 2. Search cache and account budgets

- `SearchCache`: key = platform + normalised query + sort + page. Time to live: 10 min for live platforms, 30 min for Instagram and X. In memory, least-recently-used eviction, capped by entry count.
- Single-flight: identical searches already in progress share one upstream request.
- `RequestBudget` per logged-in account and endpoint. X: read `x-rate-limit-remaining` and `x-rate-limit-reset` from each response. Instagram: a fixed budget. When a budget is used up, return cached results if there are any, otherwise a clear status: "X searches resume at 12:05". That is a status, not an error. The feed keeps its own budget (X Lists, 500 per 15 min) apart from search.
- The web app's `fixHint` matches error text, so new messages keep the existing substrings, or move to error codes in the same change.

### 3. Snapshot in Postgres

- `SnapshotStore` interface with `load()` and `save(snapshot)`. Two implementations: `FileSnapshotStore` (today's `pool.json`, for development) and `PostgresSnapshotStore` (production, picked when `DATABASE_URL` is set).
- One table, `snapshots(id, version, created_at, data bytea)`. `data` is the gzipped JSON. Keep the last 2 rows.
- Save every 10 minutes and on SIGTERM. A save never blocks requests; a failed save is logged and retried at the next interval.
- The existing `SNAPSHOT_VERSION` rule still applies.

### 4. Keep awake and memory caps

- A free external pinger (a GitHub Actions cron or an uptime monitor) calls `/api/health` every 10 minutes. With one service this stays within the 750 free hours.
- Lower the in-memory cap from 20,000 to about 3,000 stories per platform (the snapshot already keeps 3,000). Measure memory again under load: the target is under 350 MB.

### 5. Optional accounts

- Supabase Auth in the web app (email magic link plus GitHub or Google). Reading without an account stays exactly as today.
- The API verifies the Supabase JWT on `/api/me/*` only. CORS stays limited to `WEB_ORIGIN`.
- Tables: `profiles`, `saved_topics(user_id, topic)`, `seen(user_id, story_id, seen_at)` (pruned after 12 h, like today). Row-level security turned on for all three.
- After sign-in, localStorage `seen.ts` merges into the account.
- New endpoints are rate-limited per user and per IP.

## Migration plan

Each phase is its own branch and pull request. Tests and the typecheck stay green, and the app keeps working between phases.

| Phase | Change | Done when |
|---|---|---|
| 0 | Move the live platform check (search, 1,000+ scroll, relevance) and a load test into `scripts/`, and record the baseline | done: `npm run check:platforms`, `npm run load-test` |
| 1 | Feed cache | done: see "Phase 1 results" |
| 2 | Search cache, single-flight, account budgets | done: see "Phase 2 results" |
| 3 | `SnapshotStore` and Postgres | done: see "Phase 3 results" |
| 4 | Pinger and memory cap | RSS under 350 MB after an hour of load |
| 5 | Optional accounts | sign-in, saved topics and seen sync work; anonymous use unchanged |

## Phase 1 results (2026-12-09)

Built differently from section 1 above, with the same aim: instead of keeping sorted views, a feed request now computes only the stories its page needs (`topByShuffledHeat`, `roundsFor` in `feed.ts`, `ranked` in `store.ts`). The order is exactly the same as before: tests compare every page with the full ordering for each filter, sort and seed.

| `npm run load-test` (same machine) | Before | After |
|---|---|---|
| Server CPU per first-page request | ~15 ms | 1.3 ms |
| First page, 20 at once | p50 257 ms, p95 562 ms, 65 req/s | p50 8.5 ms, p95 24 ms, 1,721 req/s |
| Deep page (offset 900), CPU per request | not measured | 4.1 ms |
| Deep page, 20 at once | not measured | p50 47 ms, p95 96 ms |
| RSS after load | 296 MB | 294 MB |

`npm run check:platforms`: 10 of 10 feeds and 28 of 30 searches passed, the same two search failures as the baseline. Reddit's "where winds meet" returned 0 on the first run after a start in both runs, so it looks like a cold-start problem rather than chance. It belongs with phase 2 (search).

## Phase 2 results (2026-12-09)

- `search-cache.ts` (`SearchCache`): each platform's results per query, sort and page, shared by every reader and by "all" and single-platform searches. Identical searches in flight make one upstream call. Results last 10 min (30 min for X and Instagram). When a platform fails, results up to 2 h old are served instead of the error. Errors are never stored. The `Searcher`'s 2-min page cache now also drops a page that has a failed platform.
- X budget (`x.ts`): `x-rate-limit-remaining` / `x-rate-limit-reset` are read from every answer. Once an endpoint is used up, X is not called again before the reset, and the error says `X rate limit: searches resume in N min`.
- Reader first (`spaced.ts`): searches run inside `urgently()`, so on every rate-limited queue (Instagram, X, 4chan, Google News) they go ahead of waiting feed polls. Before, an Instagram search queued behind the startup refresh timed out at 25 s.
- Reddit: when both archives fail on a search's first page, `arcticSearchPage` now throws (with each archive's own error) instead of returning an empty page that was then cached as "no results". This was the "where winds meet" failure on the first run after a start.
- Instagram: no fixed budget was added; the 2-hour stale results cover its rate limits for now.

Measured:

| Check | Result |
|---|---|
| 100 concurrent searches for one query (mixed case, trailing space, "all" and "x") | 1 request to X, 0 errors |
| `npm run check:platforms`, first run after a start | 39 of 40 pass (all 10 feeds; Reddit 3 of 3, first time since the baseline); the one failure is Instagram "where winds meet" at 77.3% relevant, as in the baseline |
| `npm test` | 194 passing |

## Phase 3 results (2026-12-09)

- `snapshot-store.ts`: `SnapshotStore` (`load`, `save`, `close`) with `FileSnapshotStore` (development, unchanged format) and `PostgresSnapshotStore`, picked by `DATABASE_URL`. Client: postgres.js 4.3 with `prepare: false` and one connection, so it works through Supabase's shared pooler in session or transaction mode.
- Table `news_snapshots(id, created_at, data bytea)`, created on first use, last 2 rows kept. There is no `version` column: the version stays inside the JSON, and `restore()` already ignores a wrong one.
- Saves every 10 minutes with Postgres (2 with the file) and on SIGTERM. A save never overlaps another one; a failed save or restore is logged, and the server starts empty instead of not starting.
- Connection: Render's free plan has no IPv6 and Supabase's direct host is IPv6-only, so use the **Session pooler** string from Supabase's Connect dialog.

Measured on a local Postgres 17 container:

| Check | Result |
|---|---|
| Full pool (21,437 stories, 13.7 MB JSON) | 3.7 MB gzipped; encode 387 ms (the JSON.stringify part on the main thread), decode 138 ms |
| Database size | 2 rows, about 7.5 MB of the 500 MB free limit |
| Write volume | about 0.5 GB a day at one save per 10 min |
| Restart on Postgres | stories served from the snapshot before the first refresh finished; table stayed at 2 rows |

Not yet checked against a real Supabase project.

## Risks and open questions

- Every free-tier number above can change. Check before phases 3 to 5.
- Instagram and X ban accounts, not IPs. Caching lowers the request count but does not remove that risk.
- A Supabase project paused after a week without saves would need manual unpausing. The 10-minute saves prevent that while the server is awake.
- A Supabase project for accounts holds user emails: it needs a privacy note on the site.
