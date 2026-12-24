<div align="center">

<img src="docs/logo.svg" alt="Active News" width="420" />

### Everything the internet is posting, on every interest, in one live feed

YouTube · Hacker News · 4chan · Bluesky · Mastodon · Lemmy · Instagram · X · news sites · Google Trends · GitHub · Product Hunt · Substack · DEV, merged into one endless, self-updating page.

[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

[Features](#features) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Configuration](#configuration) · [Browser extension](#browser-extension-x-instagram-facebook-quora-and-reddit) · [Deploy](#deploy) · [Known limits](#known-limits)

<br />

<img src="docs/feed.png" alt="Active News: search results for “mars rover” from six platforms in one dark grid, with the platform sidebar, type filters and sorts" width="900" />

</div>

---

## Features

- **Fifteen sources, one feed.** Stories from YouTube, Hacker News, every work-safe 4chan board, Bluesky, Mastodon, Lemmy, Instagram, X, thousands of news sites, Google Trends, GitHub, Product Hunt, Substack and DEV, interleaved so no single platform takes over. Facebook, Quora and Reddit are added through the browser extension.
- **Every interest, not just news.** 18 interests (news, tech, AI, gaming, music, movies & TV, anime, sports, science, money, food, fitness, travel, cars, fun, learning, art, books) drive what each platform is read for. Each refresh reads the next interests in turn, so all of them stay current.
- **Live.** New Hacker News stories arrive through its official live stream within seconds. The server polls every other platform on its own timer (Bluesky every minute) and pushes changes to the browser over Server-Sent Events. New stories slide in at the top on their own, or behind an "↑ N new stories" button if you have scrolled down.
- **Endless scroll.** Every platform pages deeper as you scroll, back through its archive, so the feed and search do not run out.
- **Five ways to sort.** Hot ranks by how fast stories are being discussed; Rising puts the fastest-growing and newest (6 h) stories first; Top today shows the most liked posts of the last 24 hours; Most discussed shows the most comments and replies; Latest shows the newest posts first. Every sort takes one story per platform per round, so a busy platform cannot bury the rest.
- **X, Instagram, Facebook, Quora and Reddit through the reader's own browser.** On a computer, the [browser extension](#browser-extension-x-instagram-facebook-quora-and-reddit) reads these with the reader's own logins, so the server needs no accounts and no one account carries every visitor's reading. The extension is optional: without it the other platforms work. Phones cannot install it.
- **Fresh on every reload.** Each visit shuffles stories of similar heat, and stories you have already seen are hidden from Hot for 12 hours (stored in your browser only). The other orders always show everything.
- **Shows what each platform has:**
  - videos play in the page (YouTube, plus 4chan clips);
  - posts that link to an article show its preview image;
  - text-only posts show their own text.
- **Heat score.** Each story gets a 0–100 heat score from engagement per hour and its growth since the last refresh. The fastest risers get a **Rising** badge.
- **Search anything, including questions.** Searches every platform live and keeps paging as you scroll: "one piece" returns over 1,500 results across the first six pages, and "why is rice price rising" finds stories on six platforms. Question words are ignored; results must contain the topic's words, best matches come first, and when nothing has every keyword the search gives up generic words like "make" or "best" before topic words.
- **Find your way.** A sidebar picks one platform, the **All / Videos / Posts** filter picks the kind of story, and **My topics** builds a feed from the interests you choose. A card's menu hides its author or platform.
- **Suggestions and recent searches.** Titles already collected are suggested as you type; an empty search box lists your recent searches (kept in your browser, with a Clear button).
- **Shareable searches.** The query lives in the address bar (`?q=`), so a search can be bookmarked or sent to someone.
- **Fast.** The first search results show in about 1.5 s while slow platforms (X) finish; the next page is prepared while you read. A full feed page never waits for a slow platform, and the server saves its stories (to `server/.cache/pool.json` every 2 minutes, or to Postgres every 10 minutes when `DATABASE_URL` is set), so a restart serves the feed at once.
- **Every sort, everywhere.** All five sorts work in the feed and in search. A platform's tab offers only the sorts its data supports: YouTube gives no comment counts, so it has no Most discussed. Latest search merges every platform's results newest to oldest, page after page; only posts older than a year can come out of order on YouTube, GitHub and Substack, which cannot sort by date. Top today and Rising ask each platform for today's or its newest posts on the topic. Facebook, Quora and Instagram offer no such search, so there every sort puts the best matches in order.

## Quick start

**Requirements:** Node.js 22.12+, Python 3.13 with [uv](https://docs.astral.sh/uv/), and git.

```bash
# 1. Node dependencies (server + web workspaces)
npm install

# 2. Python tool the server shells out to: yt-dlp (YouTube fallback)
uv venv --python 3.13 .venv
uv pip install --python .venv -e .

# 3. Run
npm run dev
```

Open **http://localhost:3000**. The API runs on http://127.0.0.1:4000.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API and the site with hot reload |
| `npm start` | Starts both without hot reload |
| `npm run build` | Builds the site for production |
| `npm test` | Runs the server tests (Vitest) and the extension tests (`node --test`) |
| `npm run typecheck` | Type-checks the server and the site |
| `npm run pack:extension` | Rebuilds the X request signer and packs `web/public/active-news-extension.zip`, the file the site's Download button serves |

## How it works

Active News has no accounts and no database of its own. A small Express server polls public sources on timers, scores every story, and serves one merged feed. The site is a static Next.js page that talks to that API from the browser. Platforms that have no public API (Instagram, X, Facebook, Quora and Reddit) are read **in the reader's own browser, with the reader's own login**, by a small extension. The server never holds anyone's session.

### The big picture

```mermaid
flowchart LR
  subgraph PUB["Public sources: no login, read by the server"]
    direction TB
    P1["Hacker News, Bluesky, Mastodon, Lemmy"]
    P2["YouTube, 4chan, GitHub, Product Hunt"]
    P3["Substack, DEV, Google Trends, News sites"]
  end
  subgraph SRV["Server: Express 5"]
    ST["NewsStore<br/>pool, heat score, paging"]
    SE["Searcher<br/>live search, shared cache"]
  end
  subgraph BRW["Reader's browser"]
    WEB["Next.js site"]
    EXT["Extension<br/>reader's own logins"]
  end
  subgraph PRIV["Login-only platforms"]
    L1["Instagram"]
    L2["X"]
    L3["Facebook"]
    L4["Quora"]
    L5["Reddit"]
  end
  PUB --> ST
  PUB --> SE
  ST -- "REST /api/feed" --> WEB
  ST -- "SSE /api/stream" --> WEB
  SE -- "REST /api/search" --> WEB
  WEB <-- "window.postMessage" --> EXT
  EXT -- "reader's session" --> PRIV
```

### How each platform is read

| Platform | Read by | Login needed | Without the extension | With the extension |
|---|---|---|---|---|
| Hacker News | Server: official Firebase + live stream, Algolia for older posts | No | Full | Same |
| 4chan | Server: catalog API and FoolFuuka archives | No | Full | Same |
| Bluesky | Server: public API | No | Full | Same |
| Mastodon | Server: public API | No | Full (hashtag search) | Same |
| Lemmy | Server: public API | No | Full | Same |
| YouTube | Server: youtubei.js, yt-dlp fallback | No | Full | Same |
| News sites | Server: outlet RSS feeds + Google News RSS | No | Full | Same |
| Google Trends | Server: public RSS | No | Full | Same |
| GitHub | Server: trending page + search API | No | Full | Same |
| Product Hunt | Server: public RSS | No | Full | Same |
| Substack | Server: public feeds + search API | No | Full | Same |
| DEV | Server: public API | No | Full | Same |
| Instagram | **Reader's browser** (extension) | Yes, the reader's | Hidden, unless the server owner opts in | Feed and search |
| X | **Reader's browser** (extension) | Yes, the reader's | Hidden, unless the server owner opts in | Feed and search |
| Facebook | **Reader's browser** (extension) | Yes, the reader's | Hidden | Feed and search |
| Quora | **Reader's browser** (extension) | Yes, the reader's | Hidden | Feed and search |
| Reddit | **Reader's browser** (extension) | Yes, the reader's | Hidden | Feed and search |

### Whose login is used

```mermaid
flowchart TB
  V["A visitor opens the site"] --> Q{"Extension installed?"}
  Q -- "No" --> A["Server feed from public sources<br/>Instagram, X, Facebook, Quora, Reddit not available"]
  Q -- "Yes" --> B["Same server feed, plus the extension<br/>reads Instagram, X, Facebook, Quora, Reddit<br/>with the visitor's own login"]
  O{"Server owner sets<br/>ALLOW_SERVER_SESSIONS=1?"} -- "No (default)" --> N["Server ignores every login cookie<br/>nobody browses through the owner's account"]
  O -- "Yes (private, single-user)" --> Y["Server may use INSTAGRAM_*, X_*<br/>for the owner's own use"]
```

This is the key design rule: **one person's login never serves other people.** The extension uses each reader's session for that reader only, one request at a time, with per-browser rate limits. The server ignores `INSTAGRAM_*` and `X_*` unless `ALLOW_SERVER_SESSIONS=1`, which is meant for running the site on your own computer.

### What happens on a search

```mermaid
sequenceDiagram
  participant R as Reader
  participant W as Site (Next.js)
  participant S as Server /api/search
  participant P as Public platforms
  participant E as Extension
  R->>W: types a query
  W->>S: search, fast=1
  S->>P: all public platforms in parallel
  P-->>S: results
  S-->>W: first page in about 1.5 s, slow platforms pending
  W->>E: Instagram, X, Facebook, Quora, Reddit search
  E-->>W: results from the reader's own session
  W->>S: same query, full page
  S-->>W: merged, ranked results
  W-->>R: one list, best match first, endless scroll
```

The query is also written to the address bar as `?q=`, so a search can be bookmarked or shared. Opening that link runs the search.

### How a story gets its place

```mermaid
flowchart LR
  F["Fetch on a timer<br/>(1 to 30 min per platform)"] --> N["Normalise to one story shape"]
  N --> POOL["Pool: up to 20,000 stories per platform"]
  POOL --> H["Heat score 0 to 100<br/>engagement per hour + growth"]
  H --> SORT["Sort: Hot, Rising, Top, Discussed, Latest"]
  SORT --> MIX["One story per platform per round"]
  MIX --> OUT["Feed page + live SSE updates"]
  POOL --> SNAP["Snapshot to disk or Postgres"]
```

The project has two parts:

| Folder | Stack | Role |
|---|---|---|
| [`server/`](server) | Express 5, TypeScript | Polls every platform, keeps a pool of up to 20,000 stories per platform, scores heat, and serves the feed, search and live stream |
| [`web/`](web) | Next.js 16, React 19, Tailwind CSS 4 | The page: the feed, filters, search, video players and endless scroll |

### Where the news comes from

| Platform | Feed (Hot and Latest) | Search | Refresh |
|---|---|---|---|
| Hacker News | Top, best and new stories, plus the newest Ask, Show and Job posts (Firebase); new stories pushed live by HN's own stream; then every older post newest first, including jobs and polls (Algolia) | Every title match across stories, jobs and polls, then older date windows past Algolia's 1,000-hit limit | 1 min |
| 4chan | Every live thread on all ~50 work-safe boards (1 request per second, 4chan's API rule) | Live threads (subject, opening post and preview replies), then archived threads from the FoolFuuka archives (desuarchive, b4k, palanq) and warosu: every thread whose posts or subject mention the query, not just thread starters | 3 min |
| YouTube | "Hot today" and "latest today" for every interest, 4 streams per refresh, continued page after page ([youtubei.js](https://github.com/LuanRT/YouTube.js); yt-dlp as fallback) | YouTube's own search, every page; Top today and Rising read today's uploads; Latest reads today's uploads, then this week, month and year (up to ~100 videos each, since YouTube cannot sort by date), then any time | 3 min |
| Bluesky | Bluesky's "What's Hot" feed, page after page, plus the top posts of one interest per refresh (public API, no login); adult-labelled posts are dropped | Bluesky's own search: the 100 best posts (hot), or newest first page after page (latest) | 1 min |
| Mastodon | Trending posts across the fediverse, then each interest's hashtags, plus one interest per refresh (public API, no login); sensitive posts and content warnings are dropped | The query's hashtags ("one piece" -> #onepiece, #one, #piece), newest first, keeping posts with its words | 2 min |
| Lemmy | The Hot list of every community lemmy.world knows, page after page (public API, no login); NSFW posts and communities are dropped | Lemmy's own search, top of all time (hot) or newest first (latest) | 2 min |
| Instagram | The newest posts of the accounts in `INSTAGRAM_ACCOUNTS`, 24 per page, one account per refresh and then every account's older posts as you scroll (the web app's own GraphQL query; no anonymous access, so the server reads it only when its owner opts in with `ALLOW_SERVER_SESSIONS=1`, otherwise the reader's extension does) | Instagram's top accounts for the query (its own top search), then their posts page after page; hashtag-only posts need a signed request | 10 min |
| X | Your home timeline ("For you"), then the newest posts of a public X List per interest (news, tech, gaming, sports…), 100 posts a page, older posts as you scroll (X's own web GraphQL API; no anonymous access, so the server reads it only when its owner opts in with `ALLOW_SERVER_SESSIONS=1`, otherwise the reader's extension does); reposts show the original post, sensitive posts and ads are dropped | X's own search: Top (hot) or Latest (latest), page after page | 3 min |
| News sites | The outlets' own RSS / Atom feeds (41 feeds, e.g. BBC, NYT, The Verge, IGN, Variety, Space.com), with direct links, summaries and pictures: world news plus one interest per refresh; scrolling reads every interest's outlets, then Google News one week at a time going back | [Google News](https://news.google.com) RSS: the most relevant (or today's) articles, then one week at a time going back | 5 min |

The interests and their news outlets live in [`server/src/sources/interests.ts`](server/src/sources/interests.ts); refresh intervals in [`server/src/sources/index.ts`](server/src/sources/index.ts).

### API

| Endpoint | Returns |
|---|---|
| `GET /api/feed?platform=&offset=&limit=&seed=&sort=&kind=` | A page of the feed. `platform` is `all` or one platform; `limit` is at most 60; `sort` is `hot`, `rising`, `top`, `discussed` or `latest`; `kind` is `video` or `post` |
| `GET /api/search?q=&platform=&page=&sort=&fast=` | Search results in any of the five sorts, limited to 120 requests per minute per client. `fast=1` answers within about 1.5 s with what the quick platforms found (`partial: true`, slow ones in `pending`); ask again without it for the full page. The next page is built in the background |
| `GET /api/suggest?q=&platform=` | Titles from the collected stories that match what is typed |
| `GET /api/story?platform=&url=&discussion=` | One story's full text, linked article and comments |
| `GET /api/status` | Each platform's story count, last update and error |
| `GET /api/stream` | Server-Sent Events: `status` and `new` |

## Configuration

Set these as environment variables, or put them in `server/.env` (create it by hand; `.env` files are git-ignored).

> **Public server: set only `WEB_ORIGIN`, `NODE_OPTIONS` and optionally `DATABASE_URL`.** The account variables below (`INSTAGRAM_*`, `X_*`) put every visitor's reading on one of your own accounts, which X and Instagram lock or ban under that load. The server therefore **ignores them unless `ALLOW_SERVER_SESSIONS=1`**, and that flag is for running the site for yourself on your own computer. Visitors get X, Instagram, Facebook, Quora and Reddit from the browser extension instead. `MONID_API_KEY*` are paid credits that many visitors use up quickly.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `4000` / `127.0.0.1` | Where the API listens |
| `WEB_ORIGIN` | `http://localhost:3000` | Allowed CORS origin |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | API address used by the site |
| `MONID_API_KEY` | unset | A [monid.ai](https://monid.ai) key: Instagram's post reader (free: 50 calls/hour). More keys go in `MONID_API_KEY_01`, `_02`, ...: used one after another, in number order |
| `ALLOW_SERVER_SESSIONS` | unset | Set `1` to let the server use its own `INSTAGRAM_*` and `X_*` login cookies. Off by default: every visitor would browse through that account; readers use their own login via the extension |
| `INSTAGRAM_SESSION_ID`, `INSTAGRAM_CSRF_TOKEN`, `INSTAGRAM_USER_ID` | unset | Cookies from a logged-in instagram.com session (read-only); without them the Instagram source stays off |
| `INSTAGRAM_USER_AGENT` | `Chrome` on Linux | The exact `navigator.userAgent` of the browser that session was created in; Instagram may reject requests from another one |
| `INSTAGRAM_ACCOUNTS` | unset | Comma-separated accounts whose posts fill the Instagram feed, e.g. `nasa,natgeo` (up to 6) |
| `X_AUTH_TOKEN`, `X_CT0` | unset | The `auth_token` and `ct0` cookies of a logged-in x.com session (read-only); without them the X source stays off |
| `X_USER_AGENT` | `Chrome` on Linux | The exact `navigator.userAgent` of the browser that session was created in |
| `DATABASE_URL` | unset | Postgres connection string (Supabase **Session pooler**) where the story pool is kept across restarts; unset = `server/.cache/pool.json` |
| `TRUST_PROXY` | unset | `1` = read the visitor's IP from `X-Forwarded-For` for the search rate limit, when the API sits behind one proxy. Turned on automatically on Render |
| `YTDLP_BIN` | `.venv/bin/yt-dlp`, then `PATH` | Path to the YouTube fallback binary |

To get the Instagram values: sign in at instagram.com, open DevTools → Application → Cookies → `https://www.instagram.com`, and copy `sessionid`, `csrftoken` and `ds_user_id` (the last one goes in `INSTAGRAM_USER_ID`). Then run `navigator.userAgent` in the Console and paste the whole string into `INSTAGRAM_USER_AGENT`; Instagram sometimes rejects other user agents. The session ends when Instagram asks for a security check, the account signs in elsewhere, or the browser updates its user agent (sign in again and copy fresh values).

To get the X values: sign in at x.com (a spare account is safer), open DevTools → Application → Cookies → `https://x.com`, and copy `auth_token` into `X_AUTH_TOKEN` and `ct0` into `X_CT0`. Optionally paste `navigator.userAgent` from the Console into `X_USER_AGENT`. The cookies stop working when you log out of that browser session; copy fresh ones then.

## Browser extension (X, Instagram, Facebook, Quora and Reddit)

X, Instagram, Facebook, Quora and Reddit ban accounts that read for many people. So the [`extension/`](extension) folder holds a small Chrome/Chromium extension (Manifest V3) that reads all five in each reader's own browser, with that reader's own logins. The server keeps serving every other platform.

What it adds when installed:

- **X:** the reader's "For you" timeline (Latest: their "Following" timeline, newest first), then the newest posts of the 15 interest Lists, and X's own search (Top, then Latest when Top runs out). Needs a login at x.com in that browser.
- **Facebook:** the reader's own Facebook feed, its reels row included, and search. In the Facebook tab, **Videos** shows the reader's own Reels tab, which has no end. Needs a login at facebook.com in that browser.
- **Quora:** the reader's own home feed and answer search. Needs a login at quora.com in that browser.
- **Reddit:** the reader's own home feed (Latest: its newest posts) and post search. Needs a login at reddit.com in that browser.
- **Instagram:** the reader's own home feed with the posts Instagram suggests in it, but no ads (Latest: its "Following" view, newest first), and Instagram's post search. An empty home feed shows the accounts in `INSTAGRAM_ACCOUNTS` in [`extension/instagram.js`](extension/instagram.js) instead. Needs a login at instagram.com in that browser.

The X and Instagram tabs read only from the extension; a few of their posts are also mixed into the All feed. The page shows the server's feed at once and swaps live posts in as they arrive, so the extension never slows the first screen.

**Optional install.** Desktop visitors without the extension see a popup that explains it, with a **Download extension** button and the install steps. It can be skipped ("Skip for now" or Escape) and is not shown again for the rest of the session; the platforms that need no login keep working. Phones (Android, iPhone, iPad) never see it. Set `NEXT_PUBLIC_EXTENSION_URL` on the site to link a store listing instead of the zip.

To install it:

1. Click **Download extension** on the site and unzip `active-news-extension.zip`, or use the repository's `extension/` folder.
2. Open `chrome://extensions` (Brave: `brave://extensions`, Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder.
4. Sign in at x.com, instagram.com, facebook.com, quora.com and reddit.com in the same browser.
5. Reload Active News.

After changing the extension, run `npm run pack:extension` so the site serves the new zip, and click the extension's reload button on `chrome://extensions`. If a tab shows an error, open the extension's **service worker** link on that page to see why.

How it keeps accounts safe:

- Read-only: it never posts, likes or follows. The page can send only a platform, a sort and the platform's own paging token, never a URL.
- One request at a time per platform, at least 2 s apart, and only while the site is open. The one exception carries no login: YouTube's lists do not say who posted a Short, so the extension asks for each Short's channel, age and length, all at once, as a signed-out visitor.
- When a platform refuses the login or shows a security check, the extension stops asking it: 30 minutes, or 5 for a check on Quora or Reddit. Logging in again ends the pause for a refused login, never the one for a security check.
- After a rate limit (429) it asks once more 20 seconds later, then leaves the platform alone for 2 minutes.
- It notices by itself when you log in, log out or switch accounts. The guide on the left marks platforms that need a login or are paused, and the settings menu lists every account with its state.
- Answers are reused: each feed's first page for 1 minute (every page of the Instagram and Facebook feeds, which answer slowly), searches for 2 minutes. Saved answers belong to the account that read them (a short hash of its cookie), so they are not shown after you log out or switch accounts.
- **Safeguard** (in the settings menu in the header, on by default) adds more. Off, only the rules above apply.
  - At most 100 requests an hour to X, 60 each to Facebook, Quora, Reddit and YouTube, 30 to Instagram. These are careful guesses, not limits the platforms publish.
  - Feeds are reused for 10 minutes and searches for 30.
  - Each refusal pauses the platform for longer: 30 minutes, 6 hours, then 24 hours; three quiet days start over.
  - A rate limit rests the platform for 15 minutes at once.
  - While a platform rests, its last saved posts are shown instead of an error, until the browser closes.
- Cookies: it reads `auth_token`, `twid` and `ct0` (x.com), `sessionid`, `ds_user_id` and `csrftoken` (instagram.com), `xs` and `c_user` (facebook.com), `LOGIN_INFO` and `SAPISID` (youtube.com), `m-b` (quora.com) and `reddit_session` (reddit.com), to tell whether and as whom the reader is logged in and to do what each site's own web app does. Only a short hash is kept to notice a change of account. No cookie value is stored or given to the Active News page; they go only back to their own site. A session rule sets the `Origin` and `Referer` of the extension's own requests to x.com, instagram.com, facebook.com, quora.com and youtube.com. Another sets the `Referer` of the Facebook and Instagram videos an Active News page plays, because their file servers refuse them without it. Neither touches your own browsing.
- Opening a post from these five platforms does not send its link to the Active News server, unless the post links to an outside article.

This lowers the risk of a lock or ban; it cannot rule it out.

A content script bridges the page and the extension with `window.postMessage` (same origin only), so the page needs no extension ID; it marks the page with `data-active-news-extension="1"` on `<html>`. Allowed sites are `http://localhost:3000` and `https://active-news.vercel.app` (in both `content_scripts.matches` and `host_permissions` in [`manifest.json`](extension/manifest.json)): add your own domain to both. Any page served from an allowed site can ask the extension for your feeds, so list only sites you control (and remove `localhost:3000` if you do not run Active News locally). X requests are signed with [x-client-transaction-id](https://www.npmjs.com/package/x-client-transaction-id), bundled with linkedom into `extension/vendor/x-signer.js` by `npm run build:extension`. The mappers mirror the server's parsers; `npm test` runs their tests.

## Deploy

The site runs on Vercel and the API on Render, optionally with the story pool in Supabase Postgres.

1. **API (Render):** New → Blueprint → pick this repository; [`render.yaml`](render.yaml) sets everything. Or New → Web Service with:
   - Language: **Docker**; Branch: `main`; Root Directory: empty
   - Dockerfile Path: `server/Dockerfile`; Docker Build Context Directory: `.`
   - Health Check Path: `/api/health`; Instance type: Free (512 MB)
   - Environment: `WEB_ORIGIN` = the Vercel URL (no trailing slash), `NODE_OPTIONS` = `--max-old-space-size=384`, and optionally `DATABASE_URL` (Supabase Session pooler). Leave every account variable unset (see [Configuration](#configuration)).
   - Optional: Ignored Paths `web/**` and `extension/**`, so site-only changes do not rebuild the API.
2. **Site (Vercel):** import the repository with `web` as the root directory. Add `NEXT_PUBLIC_API_URL` = the Render URL as a **Config** variable (it is public by design), then redeploy: the site reads it at build time.
3. **Extension:** add your site's domain to `content_scripts.matches` and `host_permissions` in [`extension/manifest.json`](extension/manifest.json) (without the second, Facebook and Instagram videos do not play), run `npm run pack:extension` and commit the zip.
4. The free Render plan sleeps after 15 minutes without requests: ping `/api/health` every 10 minutes (for example with UptimeRobot) to keep it awake. Without `DATABASE_URL`, a restart starts from an empty pool.

## Known limits

- **News sites** in the feed come from the outlets' own feeds (listed per interest in [`interests.ts`](server/src/sources/interests.ts)); some outlets (the Guardian, ESPN) refuse automated readers and are left out. News search and the deep archive use Google News RSS: those cards show the headline, publisher and time but no image, and links open through news.google.com. Google limits quick bursts (HTTP 429), so requests are spaced 2 s apart and News pauses for 2 minutes after a 429.
- **Quora** has no public API, and its rules do not allow automated reading: the extension reads it at a slow pace with the reader's own login, but Quora could still limit or ban that account (a spare one is safer). Its query IDs are fixed in [`extension/quora.js`](extension/quora.js); when Quora changes them the tab shows `PersistedQueryNotFound`.
- **Reddit** refuses its `.json` listings (403), and its rules do not allow automated reading without approval: the extension reads the site's own pages at a slow pace with the reader's own login, but Reddit could still limit or ban that account. A change to Reddit's page markup breaks it: see [`extension/reddit.js`](extension/reddit.js).
- **Threads** is not included. It blocks automated readers or needs a logged-in account, and the only ways around that break its rules or need a paid API.
- **Mastodon** full-text search needs a login, so search reads hashtags: a post about the topic without a matching hashtag is not found.
- **Instagram** (server source, local use only) has no anonymous API at all: every profile, hashtag and post route answers a login wall to a server without cookies. The source therefore reads the same private web API a logged-in browser uses, with the session cookies from your own instagram.com login (`INSTAGRAM_SESSION_ID`, `INSTAGRAM_CSRF_TOKEN`, `INSTAGRAM_USER_ID`, plus that browser's user agent in `INSTAGRAM_USER_AGENT`); without the first two, or without `ALLOW_SERVER_SESSIONS=1`, the platform is left out of the server's feed. It is read-only, one request at a time, 2.5 s apart, on a 10-minute refresh, to stay under Instagram's throttle. The feed reads the accounts in `INSTAGRAM_ACCOUNTS` through the web app's own GraphQL query, 24 posts at a time, and keeps paging each account's older posts as the reader scrolls. Search resolves the query through Instagram's top search and pages the matching accounts' posts; hashtag posts that no matching account carries are not reachable. If the session expires, Instagram answers a redirect or 401 and the card says to refresh the cookie; a 403 means a security checkpoint to clear in the browser.
- **X** (server source, local use only) has no free anonymous API, so the source reads the private web API a logged-in browser uses, with your session cookies. This goes against X's terms and can get the account locked: use a spare account. It is read-only, one request every 1.5 s, on a 3-minute refresh. X limits each account per 15 minutes: 500 home-timeline and List reads but only 50 searches, so the feed reads Lists and leaves the searches for the search box. X changes its GraphQL query IDs often; the server reads the current ones from [TwitterInternalAPIDocument](https://github.com/fa0311/TwitterInternalAPIDocument) and signs each request with [x-client-transaction-id](https://www.npmjs.com/package/x-client-transaction-id). A 401/403 means the cookies expired; a 429 means X's rate limit, which lifts after about 15 minutes.
- **Bluesky** videos are HLS streams, which browsers cannot play without a player library, so their cards show the thumbnail and open the post. Bluesky's search cursor needs a login, so deeper search pages ask for posts older than the last page instead.
- **4chan archives** cover 42 of the 53 work-safe boards (desuarchive, b4k and palanq through their JSON search API; warosu renders search as HTML, so it is read a board at a time and skipped for a while when it starts timing out). The rest (for example /tv/, /sp/, /x/, /adv/) have no public archive that answers this server, so they are searched in live threads only.
- **Shared services.** The 4chan archives are run by volunteers; the server limits how often it calls them, and they sometimes answer slowly.
- **YouTube** results lean toward your IP's region and language.
- **Phones** cannot install the extension, so they see no X, Instagram, Facebook, Quora or Reddit.
- **No accounts.** The API is read-only and has no authentication; search is limited to 120 requests a minute per visitor. Locally it binds to 127.0.0.1.

## Contributing

1. Fork the repository and create a branch.
2. Make your change and add tests for new logic in [`server/test/`](server/test).
3. Run `npm test` and `npm run typecheck`.
4. Open a pull request describing what changed and why.
