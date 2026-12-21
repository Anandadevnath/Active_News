---
name: check-sync
description: Verify hand-synced Active News files agree (types, interests/TOPICS, SNAPSHOT_VERSION, fixHint strings). Use after editing server/src/types.ts, web/lib/types.ts, sources/interests.ts or error messages.
user-invocable: false
---

Compare, report mismatches only, change nothing:

- Platform list and item types: `server/src/types.ts` vs `web/lib/types.ts`.
- `server/src/sources/interests.ts` vs `TOPICS` in `web/lib/types.ts`.
- `RawItem` or normalisation changed in `git diff` but `SNAPSHOT_VERSION` in `server/src/store.ts` not bumped.
- `fixHint()` in `web/lib/types.ts` substrings (`Arctic Shift`, `Google News`, `X rate limit`) still present in server error messages.
