---
name: nextjs-turbopack
description: Next.js 16+ and Turbopack guidance — incremental Rust bundling, file-system caching, faster dev startup and HMR, Turbopack vs webpack tradeoffs, and the middleware.ts to proxy.ts filename change. Use when developing or debugging Next.js 16+ apps, diagnosing slow dev startup or hot reload, choosing between bundlers, or reviewing middleware/proxy file naming.
metadata:
  origin: ECC
---

# Next.js and Turbopack

`web/package.json` pins the Next.js version. For Next.js 16:

- Turbopack is the default for both `next dev` and `next build`. Add `--webpack` to either one only for a Turbopack bug or a webpack-only plugin.
- Restarts reuse the file-system cache, typically under `.next`. If dev gets slow, check that nothing clears it.
- `npx -w web next analyze --port 4001` shows what fills the bundles. Its default port, 4000, is this project's API.
- Middleware goes in `web/proxy.ts` and exports `proxy`. `middleware.ts` is the deprecated name, so do not suggest renaming back to it.

Reference: [Next.js proxy docs](https://nextjs.org/docs/app/getting-started/proxy)
