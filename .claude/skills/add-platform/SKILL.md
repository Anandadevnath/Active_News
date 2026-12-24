---
name: add-platform
description: Checklist for adding a new news platform to Active News (server source + web tokens + tests)
disable-model-invocation: true
---

Read `AGENTS.md` and `docs/source-references.md` first. Then do every step; the hand-synced copies drift if one is skipped.

1. Platform id in BOTH `server/src/types.ts` and `web/lib/types.ts`.
2. `server/src/sources/<platform>.ts` exporting `fetch<Platform>(cursor)` (optional `search<Platform>`); register in `sources/index.ts` `SOURCES`. Server relative imports end in `.js`. All network via `sources/http.ts`; never bypass `fetchPublicText`.
3. Web: tokens in `web/app/globals.css`, `ACCENT` in `web/components/platformStyle.ts` (full literal class strings, no concatenation), `LOGO` (one SVG path on a 24×24 grid) in `web/components/PlatformLogo.tsx`, `PLATFORM_LABEL`.
4. CSP hosts in `web/next.config.ts` if the platform serves media from new hosts.
5. Bump `SNAPSHOT_VERSION` in `server/src/store.ts` if `RawItem` shape or normalisation changed.
6. Tests in `server/test/` (no network). Run `npm run typecheck && npm test`.
