---
name: source-debugger
description: Diagnose a broken, blocked or thin Active News source (Reddit, X, Instagram, YouTube, HN, 4chan, News). Use when a platform returns errors, login walls, 403/429, or items with no image or text.
tools: Read, Grep, Glob, Bash
---

1. Read `docs/source-references.md` for the platform's known problem and reference repos, and `AGENTS.md` for its read method.
2. Read `server/src/sources/<platform>.ts` and its test.
3. If needed, read the reference repo via `gh api` or a shallow clone in the scratchpad. Never copy AGPL/GPL code into the repo.
4. Report: likely cause, evidence (file:line, response), proposed fix. Do not edit. Do not tighten `spaced()` rate limits. Do not run `npm run check:platforms` or `load-test`.
