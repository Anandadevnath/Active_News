<div align="center">

<img src="docs/logo.svg" alt="Active News" width="420" />

### Everything the internet is posting, on every interest, in one live feed

YouTube · Reddit · Hacker News · 4chan · Bluesky · Mastodon · Lemmy · Instagram · X · news sites, merged into one endless, self-updating page.

[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

[Features](#features) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Configuration](#configuration) · [Deploy](#deploy) · [Known limits](#known-limits)

<br />

<img src="docs/feed.png" alt="Active News: a dark feed of stories from ten platforms, with a Rising now shelf" width="900" />

</div>

---

## Features

- **Ten sources, one feed.** Stories from YouTube, Reddit, Hacker News, every work-safe 4chan board, Bluesky, Mastodon, Lemmy, Instagram, X and thousands of news sites, interleaved so no single platform takes over.
- **Every interest, not just news.** 18 interests (news, tech, AI, gaming, music, movies & TV, anime, sports, science, money, food, fitness, travel, cars, fun, learning, art, books) drive what each platform is read for. Each refresh reads the next interests in turn, so all of them stay current.
- **Live.** New Hacker News stories arrive through its official live stream within seconds. The server polls every other platform on its own timer (Bluesky every minute) and pushes changes to the browser over Server-Sent Events. New stories slide in at the top on their own, or behind an "↑ N new stories" button if you have scrolled down.
- **Endless scroll.** Every platform pages deeper as you scroll, back through its archive, so the feed and search do not run out.
- **Hot or Latest.** Hot ranks by how fast stories are being discussed; Latest shows the newest posts first, one platform at a time so a busy platform cannot bury the rest.
- **Fresh on every reload.** Each visit shuffles stories of similar heat, and stories you have already seen are hidden for 12 hours (stored in your browser only).
- **Shows what each platform has:**
  - videos play in the page (YouTube, plus 4chan clips);
  - posts that link to an article show its preview image;
  - text-only posts show their own text.
- **Heat score.** Each story gets a 0–100 heat score from engagement per hour and its growth since the last refresh. The fastest risers get a **Rising** badge.
- **Search anything, including questions.** Searches every platform live and keeps paging as you scroll: "one piece" returns over 1,500 results across the first six pages, and "why is rice price rising" finds stories on six platforms. Question words are ignored; results must contain the topic's words, best matches come first, and when nothing has every keyword the search gives up generic words like "make" or "best" before topic words.
- **Fast.** The first search results show in about 1.5 s while slow platforms (X, Reddit) finish; the next page is prepared while you read. A full feed page never waits for a slow platform, and the server saves its stories (to `server/.cache/pool.json` every 2 minutes, or to Postgres every 10 minutes when `DATABASE_URL` is set), so a restart serves the feed at once.
- **Newest first, everywhere.** Hot and Latest work in the feed and in search. Searches open in Latest: results from every platform are merged newest to oldest across every page, so scrolling never jumps back to newer posts.

## Quick start

**Requirements:** Node.js 20+, Python 3.13 with [uv](https://docs.astral.sh/uv/), and git.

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
| `npm test` | Runs the server tests (Vitest) |
| `npm run typecheck` | Type-checks the server and the site |

## How it works

```mermaid
flowchart LR
  subgraph Sources
    YT[YouTube<br/>youtubei.js]
    RD[Reddit<br/>API / Arctic Shift / PullPush]
    HN[Hacker News<br/>Firebase + Algolia]
    FC[4chan<br/>catalogs + archives]
    BS[Bluesky<br/>public API]
    MA[Mastodon<br/>mastodon.social API]
    LE[Lemmy<br/>lemmy.world API]
    IG[Instagram<br/>web API + session cookies]
    XX[X<br/>web GraphQL + session cookies]
    NW[News sites<br/>outlet feeds + Google News RSS]
  end
  Sources --> S[NewsStore<br/>pool, heat score, paging]
  S -- REST /api/feed --> W[Next.js site]
  S -- SSE /api/stream --> W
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
| Reddit | `hot` from Reddit across ~80 subreddits of all 18 interests (API keys or public JSON); when Reddit blocks the network, the same subreddits from the [Arctic Shift](https://arctic-shift.photon-reddit.com) archive, 3 interests per refresh, newest first | The query's own subreddits (Arctic Shift), matching posts from the subreddits that discuss it, and title matches across all of Reddit ([PullPush](https://pullpush.io)) | 2 min |
| YouTube | "Hot today" and "latest today" for every interest, 4 streams per refresh, continued page after page ([youtubei.js](https://github.com/LuanRT/YouTube.js); yt-dlp as fallback) | YouTube's own search, every page; Latest reads today's uploads, then this week, month and year (up to ~100 videos each, since YouTube cannot sort by date), then any time | 3 min |
| Bluesky | Bluesky's "What's Hot" feed, page after page, plus the top posts of one interest per refresh (public API, no login); adult-labelled posts are dropped | Bluesky's own search: the 100 best posts (hot), or newest first page after page (latest) | 1 min |
| Mastodon | Trending posts across the fediverse, then each interest's hashtags, plus one interest per refresh (public API, no login); sensitive posts and content warnings are dropped | The query's hashtags ("one piece" -> #onepiece, #one, #piece), newest first, keeping posts with its words | 2 min |
| Lemmy | The Hot list of every community lemmy.world knows, page after page (public API, no login); NSFW posts and communities are dropped | Lemmy's own search, top of all time (hot) or newest first (latest) | 2 min |
| Instagram | The newest posts of the accounts in `INSTAGRAM_ACCOUNTS`, 24 per page, one account per refresh and then every account's older posts as you scroll (the web app's own GraphQL query with your session cookies, no anonymous access) | Instagram's top accounts for the query (its own top search), then their posts page after page; hashtag-only posts need a signed request | 10 min |
| X | Your home timeline ("For you"), then the newest posts of a public X List per interest (news, tech, gaming, sports…), 100 posts a page, older posts as you scroll (X's own web GraphQL API with your session cookies, no anonymous access); reposts show the original post, sensitive posts and ads are dropped | X's own search: Top (hot) or Latest (latest), page after page | 3 min |
| News sites | The outlets' own RSS / Atom feeds (41 feeds, e.g. BBC, NYT, The Verge, IGN, Variety, Space.com), with direct links, summaries and pictures: world news plus one interest per refresh; scrolling reads every interest's outlets, then Google News one week at a time going back | [Google News](https://news.google.com) RSS: the most relevant (or today's) articles, then one week at a time going back | 5 min |

The interests, their subreddits and news outlets live in [`server/src/sources/interests.ts`](server/src/sources/interests.ts); refresh intervals in [`server/src/sources/index.ts`](server/src/sources/index.ts).

### API

| Endpoint | Returns |
|---|---|
| `GET /api/feed?platform=&offset=&limit=&seed=&sort=` | A page of the feed. `platform` is `all` or one platform; `limit` is at most 60; `sort` is `hot` or `latest` |
| `GET /api/search?q=&platform=&page=&sort=&fast=` | Search results, `hot` or `latest`, limited to 30 requests per minute per client. `fast=1` answers within about 1.5 s with what the quick platforms found (`partial: true`, slow ones in `pending`); ask again without it for the full page. The next page is built in the background |
| `GET /api/status` | Each platform's story count, last update and error |
| `GET /api/stream` | Server-Sent Events: `status` and `new` |

## Configuration

Set these as environment variables, or put them in `server/.env` (copy [`server/.env.example`](server/.env.example)). `.env` files are git-ignored.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `4000` / `127.0.0.1` | Where the API listens |
| `WEB_ORIGIN` | `http://localhost:3000` | Allowed CORS origin |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | API address used by the site |
| `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` | unset | A Reddit "script" app for the official API (live `hot` list) |
| `REDDIT_SESSION` | unset | The `reddit_session` cookie of a spare logged-in Reddit account: Reddit's own search, page after page (the server is blocked otherwise). Against Reddit's rules; heavy use can ban that account |
| `MONID_API_KEY` | unset | A [monid.ai](https://monid.ai/free-reddit-api) key: Reddit search's last backup and Instagram's post reader (free: 50 calls/hour). More keys go in `MONID_API_KEY_01`, `_02`, ...: used one after another, in number order |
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

## Browser extension (Reddit through your own login)

Reddit refuses most servers, so the [`extension/`](extension) folder holds a small Chrome/Chromium extension (Manifest V3) that runs Reddit's own search in the reader's browser. When it is installed and **Reddit** is the selected platform, the search box gets its results from `reddit.com/search.json` through your browser session instead of the server, 50 posts per page, with paging as you scroll. If the extension fails (Reddit answers 403/429, or it does not answer), the page falls back to the server's results.

To load it:

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick the repository's `extension/` folder.
3. Sign in at reddit.com in the same browser (optional: logged-out search often works too).
4. Reload Active News on `http://localhost:3000` or `https://active-news.vercel.app`, pick **Reddit**, and search.

After editing the extension, click its reload button on `chrome://extensions` and reload the Active News tab.

What it does and does not do:

- It fetches only `https://www.reddit.com/search.json`; the page can send only the query text, the sort and Reddit's `after` token, never a URL.
- The browser attaches your reddit.com cookies to that request. The extension never reads, stores or sends cookies or passwords, and talks to no server but reddit.com.
- One request at a time, at least 3 s apart, only when you search or scroll; a page asked twice within 5 minutes is answered from memory.
- A content script bridges the page and the extension with `window.postMessage`, so the page needs no extension ID. It marks the page with `data-active-news-extension="1"` on `<html>`.

The mapping to the site's card shape ([`extension/reddit.js`](extension/reddit.js)) mirrors the server's `parseListing`; `npm test` runs its tests (`node --test extension/*.test.js`).

Instagram and X would plug in the same way: add the host to `host_permissions`, a mapper module next to `reddit.js`, and a branch on `platform` in `background.js`; then let `searchNews` in [`web/lib/api.ts`](web/lib/api.ts) ask the extension for that platform. Instagram's web search needs only its `x-ig-app-id` header. X's GraphQL needs the `ct0` cookie echoed in a header, which would mean reading a cookie, so it needs a separate decision.

## Deploy

The site runs on Vercel and the API on Render, with the story pool in Supabase Postgres.

1. **API (Render):** New → Blueprint → pick this repository. [`render.yaml`](render.yaml) builds [`server/Dockerfile`](server/Dockerfile) on the free plan (512 MB). Set `WEB_ORIGIN` to the Vercel URL, `DATABASE_URL` to the Supabase Session pooler string, and any platform cookies you use.
2. **Site (Vercel):** import the repository with `web` as the root directory and set `NEXT_PUBLIC_API_URL` to the Render URL.
3. The free Render plan sleeps after 15 minutes without requests: ping `/api/health` every 10 minutes to keep it awake.

## Known limits

- **Reddit** blocks many networks (VPNs, shared ISP addresses) with HTTP 403. The server then reads the Arctic Shift and PullPush archives. Arctic Shift scores are snapshots taken when a post is archived, so the newest posts show low points; PullPush is about six weeks behind.
- **News sites** in the feed come from the outlets' own feeds (listed per interest in [`interests.ts`](server/src/sources/interests.ts)); some outlets (the Guardian, ESPN) refuse automated readers and are left out. News search and the deep archive use Google News RSS: those cards show the headline, publisher and time but no image, and links open through news.google.com. Google limits quick bursts (HTTP 429), so requests are spaced 2 s apart and News pauses for 2 minutes after a 429.
- **Quora and Threads** are not included. They block automated readers or need a logged-in account, and the only ways around that break their rules or need a paid API.
- **Mastodon** full-text search needs a login, so search reads hashtags: a post about the topic without a matching hashtag is not found.
- **Instagram** has no anonymous API at all: every profile, hashtag and post route answers a login wall to a server without cookies. The source therefore reads the same private web API a logged-in browser uses, with the session cookies from your own instagram.com login (`INSTAGRAM_SESSION_ID`, `INSTAGRAM_CSRF_TOKEN`, `INSTAGRAM_USER_ID`, plus that browser's user agent in `INSTAGRAM_USER_AGENT`); without the first two the platform is left out of the feed. It is read-only, one request at a time, 2.5 s apart, on a 10-minute refresh, to stay under Instagram's throttle. The feed reads the accounts in `INSTAGRAM_ACCOUNTS` through the web app's own GraphQL query, 24 posts at a time, and keeps paging each account's older posts as the reader scrolls. Search resolves the query through Instagram's top search and pages the matching accounts' posts; hashtag posts that no matching account carries are not reachable. If the session expires, Instagram answers a redirect or 401 and the card says to refresh the cookie; a 403 means a security checkpoint to clear in the browser.
- **X** has no free anonymous API, so the source reads the private web API a logged-in browser uses, with your session cookies. This goes against X's terms and can get the account locked: use a spare account. It is read-only, one request every 1.5 s, on a 3-minute refresh. X limits each account per 15 minutes: 500 home-timeline and List reads but only 50 searches, so the feed reads Lists and leaves the searches for the search box. X changes its GraphQL query IDs often; the server reads the current ones from [TwitterInternalAPIDocument](https://github.com/fa0311/TwitterInternalAPIDocument) and signs each request with [x-client-transaction-id](https://www.npmjs.com/package/x-client-transaction-id). A 401/403 means the cookies expired; a 429 means X's rate limit, which lifts after about 15 minutes.
- **Bluesky** videos are HLS streams, which browsers cannot play without a player library, so their cards show the thumbnail and open the post. Bluesky's search cursor needs a login, so deeper search pages ask for posts older than the last page instead.
- **4chan archives** cover 42 of the 53 work-safe boards (desuarchive, b4k and palanq through their JSON search API; warosu renders search as HTML, so it is read a board at a time and skipped for a while when it starts timing out). The rest (for example /tv/, /sp/, /x/, /adv/) have no public archive that answers this server, so they are searched in live threads only.
- **Shared services.** Arctic Shift, PullPush and the 4chan archives are run by volunteers; the server limits how often it calls them, and they sometimes answer slowly.
- **YouTube** results lean toward your IP's region and language.
- **No accounts.** The API is read-only and has no authentication; search is limited to 30 requests a minute per visitor. Locally it binds to 127.0.0.1.

## Contributing

1. Fork the repository and create a branch.
2. Make your change and add tests for new logic in [`server/test/`](server/test).
3. Run `npm test` and `npm run typecheck`.
4. Open a pull request describing what changed and why.
