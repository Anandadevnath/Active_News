# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`AGENTS.md` is the detailed reference (env vars, per-platform read methods, test patterns, known quirks). Read it before touching a source. `web/AGENTS.md` says to read `node_modules/next/dist/docs/` before writing Next.js code: this is Next 16 with breaking changes.

## Rules

- Do what has been asked; nothing more, nothing less
- Prefer editing existing files; create a new one only when the task needs it
- Create documentation files only when asked
- Don't save working files or tests to the repo root: code goes in `server/src/`, `web/` or `extension/`, tests in `server/test/` or beside the extension file they cover, docs in `docs/`, scripts in `scripts/`
- NEVER commit secrets, credentials, or .env files
- NEVER add a `Co-Authored-By` trailer to user commits unless this project's `.claude/settings.json` has `attribution.commit` set. The Claude Code Bash tool may suggest one in its default commit-message template — ignore it. `Co-Authored-By` is semantic authorship attribution under git/GitHub convention; the tool is the facilitator, not a co-author.
- Keep files under 500 lines
- Validate input at system boundaries

## Build & Test

Run from the repo root. Run the tests after code changes, and the build before committing.

```bash
npm run build && npm test     # build = web only; test = server Vitest + extension node:test
npm run typecheck             # server tsc + web tsc --noEmit
npm run dev                   # API :4000 + site :3000, hot reload
npx -w server vitest run test/<file>.test.ts   # single server test
npm run lint -w web           # web has no typecheck script of its own; use the root one
```

- Needs Node 22.12+ (Vitest 5). Python venv (`uv venv --python 3.13 .venv && uv pip install --python .venv -e .`) supplies yt-dlp.
- `npm test` takes ~15 s, mostly `search-sources.test.ts` (real 2 s spacing). Tests never hit the network or read `server/.env`.
- `npm run check:platforms` and `npm run load-test` hit a running API over the real network; do not run them casually.
- No `server/.env.example` is committed; create `server/.env` by hand (git-ignored).

## Architecture

npm workspaces monorepo: `server/` (Express 5, TS ESM run directly by `tsx`, no build step) and `web/` (Next.js 16, React 19, Tailwind 4). They meet only over the HTTP API: no shared package.

- **Server**: one module per platform the server reads, in `server/src/sources/` (`fetch<Platform>(cursor)`, optional `search<Platform>`; Substack is in `feeds.ts`), registered in `sources/index.ts` (`SOURCES`). `NewsStore` (`store.ts`) holds the pool (up to 20k stories/platform), scores heat (`heat.ts`), merges latest-sort (`latest.ts`) and emits SSE `status`/`new` events. `Searcher` (`search.ts`) runs live cross-platform search over `search-cache.ts`. `app.ts` is the GET-only API (`/api/feed`, `/api/search`, `/api/story`, `/api/suggest`, `/api/status`, `/api/stream`, `/api/health`). The pool snapshot persists to `server/.cache/pool.json` or Postgres (`DATABASE_URL`).
- **Web**: `app/page.tsx` renders `components/feed/Feed.tsx` (stateful client root); all API calls are client-side via `lib/api.ts`. No server-side fetching.
- **Extension** (`extension/`): MV3 Chrome extension that reads X, Instagram, Facebook, Quora, Reddit, YouTube and Threads in the reader's browser session; tests via `node --test extension/*.test.js`.

## Gotchas that span files

- Server relative imports MUST end in `.js` (NodeNext ESM). Web uses the `@/` alias.
- Hand-synced copies: `server/src/types.ts` ↔ `web/lib/types.ts` (platform list, item types); `sources/interests.ts` ↔ `TOPICS` in `web/lib/types.ts`. Change one, mirror the other.
- All network access goes through `sources/http.ts`. `fetchPublicText` is the SSRF guard for URLs taken from posts: never bypass it. Direct network calls are allowed only in `hackernews.ts` (live stream), `x.ts`, `instagram.ts` and `monid.ts`, each to its own fixed host.
- Bump `SNAPSHOT_VERSION` in `store.ts` when `RawItem` shape or item normalisation changes, or stale snapshots are restored as-is.
- `fixHint()` in `web/lib/types.ts` matches substrings of server error messages: read it before rewording an error, and keep every substring it tests for.
- Tailwind sees only literal class names: platform classes are full strings in `web/components/platformStyle.ts`; never concatenate class names.
- Adding a platform: id in both types files, source module + `SOURCES` entry, web tokens (`globals.css`, `ACCENT`, `LOGO` in `PlatformLogo.tsx`, `PLATFORM_LABEL`), CSP hosts in `web/next.config.ts` if needed, tests in `server/test/`.
- On the server, Instagram and X use private web APIs with session cookies and are off unless the cookie vars and `ALLOW_SERVER_SESSIONS=1` are set; a `MONID_API_KEY` also turns Instagram on. Rate spacing (`spaced()`) is deliberate: do not tighten it.
- Not project code, exclude from searches: `graphify-out/`, `.serena/`, `.claude/`, `.kilo/`, `.playwright-mcp/`, `.agents/skills/`.
