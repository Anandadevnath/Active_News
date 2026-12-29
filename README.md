<div align="center">

<img src="docs/logo.svg" alt="Active News" width="420" />

### Everything the internet is posting, on every interest, in one live feed

Active News merges 16 platforms into one endless page, ranks every story by how fast it is being discussed, and searches all of them at once.

[![License](https://img.shields.io/badge/License-Apache_2.0-D22128)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

**[Open the live site](https://active-news.vercel.app)**

[Screenshots](#screenshots) · [Features](#features) · [Quick start](#quick-start) · [Platforms](#platforms) · [How it works](#how-it-works) · [API](#api) · [Configuration](#configuration) · [Browser extension](#browser-extension) · [Deployment](#deployment) · [Known limits](#known-limits)

<br />

<img src="docs/feed.png" alt="The Active News home feed: a sidebar of platforms, sort orders, a grid of story cards and a Rising now shelf" width="900" />

</div>

---

## Overview

News, videos and discussions are spread over many sites. Active News puts them on one page.

- **11 platforms work at once, without a login or an API key.** A small server reads YouTube, Hacker News, 4chan, Bluesky, Mastodon, Lemmy, news sites, Google Trends, Substack, DEV and Threads.
- **5 more come through your own browser.** X, Instagram, Facebook, Quora and Reddit need a login, so an optional [browser extension](#browser-extension) reads them with your accounts. The server never sees those logins.
- **There is nothing to sign up for.** Your topics, hidden sources, recent searches and seen stories are saved only in your browser.

## Screenshots

<table>
<tr>
<td width="50%" valign="top"><img src="docs/search.png" alt="Search results for “space telescope” from news sites, Substack, Hacker News and YouTube" /><br /><sub><b>Search everything</b>: one query, every platform.</sub></td>
<td width="50%" valign="top"><img src="docs/story.png" alt="A story open inside the site, with more stories under it and an Up next list beside it" /><br /><sub><b>Read in place</b>: the story, more stories under it, Up next beside it.</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/topics.png" alt="The topic picker with Tech, AI and Science &amp; space chosen" /><br /><sub><b>My topics</b>: a feed from the interests you pick.</sub></td>
<td width="50%" valign="top" align="center"><img src="docs/phone.png" alt="The feed on a phone, with a bottom bar for Home, Topics and Search" width="260" /><br /><sub><b>On a phone</b>: one column and a bottom bar.</sub></td>
</tr>
</table>

## Features

### One live feed

- **Every platform takes turns.** The feed shows one story per platform per round, so a busy platform cannot bury the rest.
- **Live updates.** New Hacker News stories arrive within seconds, and every other platform is read again every 1 to 30 minutes. A "↑ N new" button tells you what has arrived; the page never moves while you read.
- **Heat score.** Each story scores 0 to 100 from its engagement per hour and its growth since the last refresh. The fastest risers get a **Rising** badge and a shelf of their own.
- **Every interest, not just news.** 18 interests, from tech, science and money to food, anime and books, decide what each platform is read for. Refreshes take turns over them, so all of them stay current.
- **Endless scroll.** Platforms page back through their archives as you scroll.

### Search and sorting

- **Search everything at once.** One query asks every platform. The first results show in about 1.5 seconds while slow platforms finish, and the next page is prepared while you read.
- **Ask a question.** Question words are ignored and results must contain the topic's words. When nothing matches every keyword, generic words like "make" or "best" are dropped first.
- **Share a search.** The query is in the address (`?q=`), so a search can be bookmarked or sent to someone.
- **Suggestions.** Collected titles are suggested as you type, and an empty search box lists your recent searches.

Five orders work in the feed and in search:

| Order | What comes first |
|---|---|
| **Hot** | The stories being discussed fastest |
| **Rising** | The fastest-growing stories, then the newest (last 6 hours) |
| **Top today** | The most liked stories of the last 24 hours |
| **Most discussed** | The most comments and replies |
| **Latest** | The newest stories |

### Reading

- **Stories open inside the site** with their full text, the linked article, more stories under it and an Up next list beside it. Comments are shown for Hacker News, Bluesky, Mastodon, Lemmy, 4chan and YouTube.
- **Videos play in the page**: YouTube, and video files from 4chan, Mastodon, Lemmy, X, Instagram and Facebook. Resting the mouse on a card previews its video.
- **Every card shows what the platform has**: a video, the article's picture, or the post's own text.

### Yours, without an account

- **My topics** builds a feed from the interests you pick. Home stays the normal feed, and removing a topic tag also removes it from your saved topics.
- **Back, Forward and reload** keep your place: the sort order, the type filter, the search and the topics on screen.
- **All, Videos or Posts** filters by type. The sidebar shows how each platform is doing.
- **Hide** an author or a whole platform from a card's menu, and bring it back in Settings.
- **Fresh on every visit.** Each visit shuffles stories of similar heat, and Hot leaves out stories you have seen in the last 12 hours. The other orders always show everything.

## Quick start

**You need** Node.js 22.12 or newer, Python 3.13 with [uv](https://docs.astral.sh/uv/), and git. No keys or accounts are needed.

```bash
git clone https://github.com/Anandadevnath/Active_News.git
cd Active_News

# 1. Node dependencies (server + web workspaces)
npm install

# 2. yt-dlp, the server's fallback for YouTube
uv venv --python 3.13 .venv
uv pip install --python .venv -e .

# 3. Run
npm run dev
```

Open **http://localhost:3000**. The API runs on http://127.0.0.1:4000.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API and the site with hot reload |
| `npm run build` | Builds the site for production |
| `npm start` | Starts both without hot reload (build first) |
| `npm test` | Runs the server tests (Vitest) and the extension tests (`node --test`) |
| `npm run typecheck` | Type-checks the server and the site |
| `npm run lint -w web` | Lints the site |
| `npm run pack:extension` | Rebuilds the X request signer and packs `web/public/active-news-extension.zip`, the file the site's Download button serves |

## Platforms

```mermaid
flowchart LR
  subgraph S["Social"]
    YT[YouTube]
    BS[Bluesky]
    MA[Mastodon]
    TH[Threads]
  end
  subgraph F["Forums"]
    HN[Hacker News]
    CH[4chan]
    LE[Lemmy]
  end
  subgraph N["News and blogs"]
    NS[News sites]
    GT[Google Trends]
    SU[Substack]
    DV[DEV]
  end
  subgraph L["Your logins, by extension"]
    X[X]
    IG[Instagram]
    FB[Facebook]
    QU[Quora]
    RD[Reddit]
  end
  S --> FEED((One live feed))
  F --> FEED
  N --> FEED
  L -.-> FEED
```

| Platform | Read by | Refreshed | Login |
|---|---|---|---|
| YouTube | Server, or the extension | Every 3 min | None |
| Hacker News | Server | Live, and every minute | None |
| 4chan | Server | Every 3 min | None |
| Bluesky | Server | Every minute | None |
| Mastodon | Server | Every 2 min | None |
| Lemmy | Server | Every 2 min | None |
| News sites | Server | Every 5 min | None |
| Google Trends | Server | Every 10 min | None |
| Substack | Server | Every 15 min | None |
| DEV | Server | Every 2 min | None |
| Threads | Server | Every 5 min | None |
| X | Extension | While the page is open | Yours |
| Instagram | Extension | While the page is open | Yours |
| Facebook | Extension | While the page is open | Yours |
| Quora | Extension | While the page is open | Yours |
| Reddit | Extension | While the page is open | Yours |

For a private setup, the server can also read X and Instagram itself: see [Configuration](#configuration). Only 4chan's work-safe boards are read, and posts marked adult or sensitive are left out on Bluesky, Mastodon, Lemmy and X.

<details>
<summary><b>What is read from each platform</b></summary>

<br />

| Platform | Feed | Search |
|---|---|---|
| YouTube | The day's most watched and newest videos for every interest, four lists per refresh ([youtubei.js](https://github.com/LuanRT/YouTube.js), with yt-dlp as fallback). With the extension: your own home feed, in Hot | YouTube's own search. Latest reads today's uploads, then those of the week, month and year, up to about 100 videos each |
| Hacker News | Top, best and new stories and the newest Ask, Show and Job posts (the official API and its live stream), then every older story, newest first (Algolia) | Every title match across stories, jobs and polls, in older and older date windows |
| 4chan | Every live thread on every work-safe board, one request per second as 4chan asks | Live threads (subject, opening post and preview replies), then archived threads from desuarchive, b4k, palanq and warosu |
| Bluesky | The "What's Hot" feed, page after page, plus one interest's posts per refresh | The 100 best posts, or the newest first, page after page |
| Mastodon | Trending posts across the fediverse, then each interest's hashtags | The query's hashtags ("one piece" reads #onepiece, #one and #piece), keeping posts that contain its words |
| Lemmy | The Hot list of every community lemmy.world knows, plus the day's top posts | Lemmy's own search, by title |
| News sites | 42 outlet feeds (BBC, NYT, The Verge, IGN, Variety, Space.com and more) with direct links and pictures, then Google News, one week at a time going back | [Google News](https://news.google.com): the most relevant or today's articles, then one week at a time going back |
| Google Trends | Trending searches in the US with the news articles behind them, then those of 19 more countries | The trending lists of all 20 countries |
| Substack | The newest posts of 18 popular publications | Substack's own search, across every publication |
| DEV | The newest articles, today's top ones and the top of the last 30 days | DEV's own article search |
| Threads | The signed-out home page plus two interests at a time | One page of Threads' own search |
| X | Your "For you" timeline (Latest: "Following"), then the newest posts of 15 interest Lists | X's own search |
| Instagram | Your home feed with its suggested posts, without ads (Latest: "Following"); if it is empty, the accounts listed in [`instagram.js`](extension/instagram.js) | Instagram's post search |
| Facebook | Your home feed with its reels | Facebook's post search |
| Quora | Your home feed | Quora's answer search |
| Reddit | Your home feed (Latest: its newest posts) | Reddit's post search |

Search in Latest merges every platform's results from newest to oldest; only posts older than a year can come out of order on YouTube and Substack, which cannot sort by date. Top today and Rising ask each platform for today's or its newest posts on the topic. Facebook, Quora and Instagram offer no such search, so there every order sorts their best matches.

The interests and their news outlets are in [`interests.ts`](server/src/sources/interests.ts), the refresh times in [`index.ts`](server/src/sources/index.ts).

</details>

## How it works

A small Express server reads the public platforms on timers, scores every story and serves one merged feed. The site is a static Next.js page that asks that API from the browser. The extension reads the platforms that need a login, in the reader's browser, and hands their posts to the page.

```mermaid
flowchart LR
  PUB["<b>Public platforms, no login</b><br/>YouTube, Hacker News,<br/>4chan, Bluesky, Mastodon,<br/>Lemmy, news sites,<br/>Google Trends, DEV,<br/>Substack,<br/>Threads"]
  subgraph SRV["Server: Express 5"]
    ST["NewsStore<br/>pool, heat score, paging"]
    SE["Searcher<br/>live search, shared cache"]
  end
  subgraph BRW["Reader's browser"]
    WEB["Next.js site"]
    EXT["Extension"]
  end
  PRIV["<b>Read with your logins</b><br/>X, Instagram, Facebook,<br/>Quora, Reddit,<br/>YouTube home feed"]
  PUB --> ST
  PUB --> SE
  ST -- "/api/feed, /api/stream" --> WEB
  SE -- "/api/search" --> WEB
  WEB <-- "postMessage" --> EXT
  EXT --> PRIV
```

The key design rule: **one person's login never serves other people.** The extension uses each reader's session for that reader only. The server ignores login cookies unless its owner turns them on for private use.

| Folder | Stack | Role |
|---|---|---|
| [`server/`](server) | Express 5, TypeScript | Reads the platforms, keeps up to 20,000 stories per platform, scores heat, and serves the feed, search and live stream |
| [`web/`](web) | Next.js 16, React 19, Tailwind CSS 4 | The page: feed, filters, search, story view and video players |
| [`extension/`](extension) | Chrome Manifest V3, JavaScript | Reads the platforms that need a login, in the reader's browser |
| [`docs/`](docs), [`scripts/`](scripts) | | Notes on the sources and hosting; checks to run against a live API |

<details>
<summary><b>Whose login is used</b></summary>

<br />

```mermaid
flowchart TB
  V["A visitor opens the site"] --> Q{"Extension installed?"}
  Q -- "No" --> A["Server feed from public platforms<br/>X, Instagram, Facebook, Quora, Reddit not available"]
  Q -- "Yes" --> B["Same server feed, plus X, Instagram, Facebook,<br/>Quora, Reddit and the visitor's YouTube feed,<br/>read with the visitor's own logins"]
  O{"Server owner sets<br/>ALLOW_SERVER_SESSIONS=1?"} -- "No (default)" --> N["Server ignores every login cookie<br/>nobody browses through the owner's account"]
  O -- "Yes (private, single user)" --> Y["Server may use INSTAGRAM_* and X_*<br/>for the owner's own use"]
```

</details>

<details>
<summary><b>What happens on a search</b></summary>

<br />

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
  W->>E: X, Instagram, Facebook, Quora, Reddit, YouTube search
  E-->>W: results from the reader's own session
  W->>S: same query, full page
  S-->>W: merged, ranked results
  W-->>R: one list, best match first, endless scroll
```

</details>

<details>
<summary><b>How a story gets its place</b></summary>

<br />

```mermaid
flowchart LR
  F["Fetch on a timer<br/>(1 to 30 min per platform)"] --> N["Normalise to one story shape"]
  N --> POOL["Pool: up to 20,000 stories per platform"]
  POOL --> H["Heat score 0 to 100<br/>engagement per hour + growth"]
  H --> SORT["Sort: Hot, Rising, Top today, Most discussed, Latest"]
  SORT --> MIX["One story per platform per round"]
  MIX --> OUT["Feed page + live SSE updates"]
  POOL --> SNAP["Snapshot to disk or Postgres"]
```

The pool is saved to `server/.cache/pool.json` every 2 minutes, or to Postgres every 10 minutes when `DATABASE_URL` is set, so a restart serves the feed at once.

</details>

## API

Every endpoint is a `GET` that returns JSON, except the event stream. There is no authentication, and browsers may call the API only from `WEB_ORIGIN`.

| Endpoint | Returns |
|---|---|
| `/api/feed?platform=&sort=&kind=&offset=&limit=&seed=` | A page of the feed |
| `/api/search?q=&platform=&sort=&page=&fast=` | Search results, at most 120 requests a minute per client |
| `/api/suggest?q=&platform=` | Collected titles that match what is typed, at most 120 requests a minute per client |
| `/api/story?platform=&url=&discussion=` | One story's full text, linked article and comments, at most 40 requests a minute per client |
| `/api/status` | Each platform's story count, last update and error |
| `/api/stream` | Server-Sent Events: `status` and `new` |
| `/api/health` | `{ "ok": true }` |

| Parameter | Values |
|---|---|
| `q` | What to search for, 1 to 120 characters |
| `platform` | `all` (default), `youtube`, `hackernews`, `4chan`, `bluesky`, `mastodon`, `lemmy`, `news`, `trends`, `substack`, `devto` or `threads`; also `x` and `instagram` where the server reads them. `/api/story` needs one platform |
| `sort` | `hot` (default), `rising`, `top`, `discussed` or `latest` |
| `kind` | `video` or `post`; leave it out for both |
| `offset`, `limit` | Where a feed page starts (from 0) and how many stories it holds (1 to 60, default 30) |
| `page` | Page of search results, from 0 |
| `seed` | A whole number that fixes the shuffle, so that later pages continue the same order |
| `fast` | `1` answers within about 1.5 seconds with what the quick platforms found (`partial: true`, the slow ones in `pending`); ask again without it for the full page |
| `url`, `discussion` | The http(s) links of a story and, if it has one, of its discussion |

```bash
curl "http://127.0.0.1:4000/api/feed?platform=hackernews&sort=latest&limit=5"
curl "http://127.0.0.1:4000/api/search?q=supermoon"
```

## Configuration

Active News runs without any configuration. To change something, set environment variables. The server also reads `server/.env`, and the site `web/.env`; create them by hand, `.env` files are git-ignored.

> [!WARNING]
> **On a public server, set only `WEB_ORIGIN`, `NODE_OPTIONS` and, if you want one, `DATABASE_URL`.** The account variables (`INSTAGRAM_*`, `X_*`) put every visitor's reading on one of your own accounts, which X and Instagram lock or ban under that load. The server therefore ignores them unless `ALLOW_SERVER_SESSIONS=1`, and that flag is only for running the site for yourself on your own computer. `MONID_API_KEY` has a small allowance (free tier: 50 calls an hour, 200 a day) that many visitors use up quickly.

**Server**

| Variable | Default | Purpose |
|---|---|---|
| `PORT`, `HOST` | `4000`, `127.0.0.1` | Where the API listens |
| `WEB_ORIGIN` | `http://localhost:3000` | The site's address, allowed by CORS |
| `DATABASE_URL` | unset | Postgres connection string (Supabase **Session pooler**) that keeps the story pool across restarts; unset uses `server/.cache/pool.json` |
| `TRUST_PROXY` | unset | `1` reads the visitor's IP from `X-Forwarded-For` for the request limits, when the API sits behind one proxy. On by itself on Render |
| `YTDLP_BIN` | `.venv/bin/yt-dlp`, then `PATH` | The YouTube fallback program |

**Site** (read when the site is built)

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | The API's address |
| `NEXT_PUBLIC_EXTENSION_URL` | unset | A store listing to link for the extension, instead of the zip |

**X and Instagram on your own computer** (private use only)

| Variable | Default | Purpose |
|---|---|---|
| `ALLOW_SERVER_SESSIONS` | unset | `1` lets the server use the login cookies below |
| `X_AUTH_TOKEN`, `X_CT0` | unset | The `auth_token` and `ct0` cookies of a logged-in x.com session |
| `X_USER_AGENT` | Chrome on Linux | The `navigator.userAgent` of the browser that session was created in |
| `INSTAGRAM_SESSION_ID`, `INSTAGRAM_CSRF_TOKEN`, `INSTAGRAM_USER_ID` | unset | The cookies of a logged-in instagram.com session |
| `INSTAGRAM_USER_AGENT` | Chrome on Linux | The exact `navigator.userAgent` of that browser; Instagram may refuse another one |
| `INSTAGRAM_ACCOUNTS` | unset | Up to 6 accounts whose posts fill the Instagram feed, such as `nasa,natgeo` |
| `MONID_API_KEY` | unset | A [monid.ai](https://monid.ai) key that reads those accounts without your cookies (free: 50 calls an hour). Works without `ALLOW_SERVER_SESSIONS`. More keys go in `MONID_API_KEY_01`, `_02` and so on, used one after another |

<details>
<summary><b>How to get the cookie values</b></summary>

<br />

**Instagram:** sign in at instagram.com, open DevTools → Application → Cookies → `https://www.instagram.com`, and copy `sessionid`, `csrftoken` and `ds_user_id` (the last one goes in `INSTAGRAM_USER_ID`). Then run `navigator.userAgent` in the Console and paste the whole string into `INSTAGRAM_USER_AGENT`. The session ends when Instagram asks for a security check, the account signs in elsewhere, or the browser updates its user agent: sign in again and copy fresh values.

**X:** sign in at x.com (a spare account is safer), open DevTools → Application → Cookies → `https://x.com`, and copy `auth_token` into `X_AUTH_TOKEN` and `ct0` into `X_CT0`. You can also paste `navigator.userAgent` into `X_USER_AGENT`. The cookies stop working when you log out of that session: copy fresh ones then.

These cookies are as good as a password. Keep them out of commits, screenshots and chats.

</details>

## Browser extension

X, Instagram, Facebook, Quora and Reddit ban accounts that read for many people. The [`extension/`](extension) folder therefore holds a small extension for Chrome, Brave, Edge and other Chromium browsers that reads them in each reader's own browser, with that reader's own logins. It also adds your own YouTube home feed.

It is optional. Visitors on a computer see a popup that offers it and can skip it; every other platform works without it. The server's feed shows at once and the extension's posts join as they arrive, so it never slows the first screen.

> [!WARNING]
> The extension reads slowly and stops when a platform objects. This lowers the risk that a platform limits or bans your account, but cannot rule it out. A spare account is safer.

### Install

1. Click **Download extension** on the site and unzip `active-news-extension.zip`, or use the repository's `extension/` folder.
2. Open `chrome://extensions` (Brave: `brave://extensions`, Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder.
4. In the same browser, sign in to the platforms you want: x.com, instagram.com, facebook.com, quora.com, reddit.com, youtube.com.
5. Reload Active News.

If a platform shows an error, open the extension's **service worker** link on `chrome://extensions` to see why.

### How it protects your accounts

- **Read-only.** It never posts, likes or follows. The page can send only a platform, an order, a search and the platform's own paging token, never a URL.
- **Slow on purpose.** One request at a time per platform, at least 2 seconds apart, and only while the site is open.
- **It stops when told to.** After a refused login or a security check it leaves the platform alone for a while.
- **Your cookies stay yours.** No cookie value is stored or given to the page; each goes back only to its own site.
- **Safeguard**, on by default in Settings, adds hourly limits, longer pauses and longer reuse of answers.

<details>
<summary><b>Limits, pauses and saved answers</b></summary>

<br />

| | Always | With Safeguard |
|---|---|---|
| Requests an hour | No limit | X 100; Facebook, Quora, Reddit and YouTube 60 each; Instagram 30 |
| A feed's answers are reused for | 1 minute | 10 minutes |
| A search is reused for | 2 minutes | 30 minutes |
| After a refused login | 30 minutes' rest | 30 minutes, then 6 hours, then 24 hours; three quiet days start over |
| After a security check | 30 minutes' rest, 5 on Quora and Reddit | The same growing rests |
| After a rate limit (429) | One more try after 20 seconds, then 2 minutes' rest | 15 minutes' rest at once |
| While a platform rests | An error is shown | Its last saved posts are shown, until the browser closes |

- The hourly numbers are careful guesses, not limits the platforms publish.
- Logging in again ends the rest after a refused login, never the one after a security check.
- The extension notices when you log in, log out or switch accounts. Saved answers belong to the account that read them, so they are not shown after a switch.
- One exception carries no login: YouTube's lists do not say who posted a Short, so the extension asks for each Short's channel, age and length, all at once, as a signed-out visitor.
- Opening a post from X, Instagram, Facebook, Quora or Reddit does not send its link to the Active News server, unless the post links to an outside article.

</details>

<details>
<summary><b>Cookies and permissions</b></summary>

<br />

The extension reads these cookies to tell whether and as whom you are logged in, and to do what each site's own web app does:

| Site | Cookies |
|---|---|
| x.com | `auth_token`, `twid`, `ct0` |
| instagram.com | `sessionid`, `ds_user_id`, `csrftoken` |
| facebook.com | `xs`, `c_user` |
| quora.com | `m-b` |
| reddit.com | `reddit_session` |
| youtube.com | `LOGIN_INFO`, `SAPISID` |

Only a short hash is kept, to notice a change of account.

One session rule sets the `Origin` and `Referer` of the extension's own requests to x.com, instagram.com, facebook.com, quora.com and youtube.com. Another sets the `Referer` of the Facebook and Instagram videos that an Active News page plays, because their file servers refuse them without it. Neither touches your own browsing.

A content script connects the page and the extension with `window.postMessage`, same origin only. X requests are signed with [x-client-transaction-id](https://www.npmjs.com/package/x-client-transaction-id), bundled into `extension/vendor/x-signer.js` by `npm run build:extension`.

</details>

### Use it on your own domain

The extension works on `http://localhost:3000` and `https://active-news.vercel.app`. For another domain, add it to both `content_scripts.matches` and `host_permissions` in [`manifest.json`](extension/manifest.json), then run `npm run pack:extension` so the site serves the new zip.

**List only sites you control:** any page on an allowed site can ask the extension for your feeds. Remove `localhost:3000` if you do not run Active News on your computer.

## Deployment

The site runs on Vercel and the API on Render, with the story pool in Supabase Postgres if you want it to survive restarts.

1. **API on Render:** choose New → Blueprint and pick this repository; [`render.yaml`](render.yaml) sets everything up. Then set `WEB_ORIGIN` to the site's address, without a slash at the end, and optionally `DATABASE_URL`. Leave every account variable unset.
2. **Site on Vercel:** import the repository with `web` as the root directory, add `NEXT_PUBLIC_API_URL` with the Render address as a **Config** variable (it is public by design), and deploy. The site reads it at build time, so redeploy after changing it.
3. **Extension:** [add your site's domain](#use-it-on-your-own-domain), run `npm run pack:extension` and commit the zip.
4. **Keep it awake:** Render's free plan sleeps after 15 minutes without requests. Ping `/api/health` every 10 minutes, for example with UptimeRobot.

<details>
<summary><b>Render settings by hand, without the Blueprint</b></summary>

<br />

Choose New → Web Service with:

| Setting | Value |
|---|---|
| Language | Docker |
| Branch | `main` |
| Root Directory | empty |
| Dockerfile Path | `server/Dockerfile` |
| Docker Build Context Directory | `.` |
| Health Check Path | `/api/health` |
| Instance type | Free (512 MB) |
| Environment | `WEB_ORIGIN`, `NODE_OPTIONS` = `--max-old-space-size=384`, optionally `DATABASE_URL` |
| Ignored Paths (optional) | `web/**` and `extension/**`, so that changes to the site do not rebuild the API |

</details>

## Known limits

- **Automated reading is against some platforms' rules.** Quora does not allow it, Reddit does not without approval, and reading X with your session cookies goes against its terms. These accounts can be limited or banned.
- **Platforms change.** Instagram, X, Facebook, Quora and Reddit are read the way their own web apps do it, so a change on their side can break a platform until the code follows. Quora, for example, then shows `PersistedQueryNotFound`.
- **Phones** cannot install the extension, so they show no Facebook, Quora or Reddit, and X or Instagram only when the server's owner turned them on.
- **News search** uses Google News: its cards have no picture, and their links open through news.google.com. After Google's rate limit (429), news search rests for 2 minutes.
- **Mastodon** needs a login for full-text search, so search reads hashtags. A post about the topic without a matching hashtag is not found.
- **Bluesky** videos cannot play in the page without a player library, so their cards show a picture and open the post.
- **4chan** archives cover 42 of the 53 work-safe boards. The others, such as /tv/, /sp/ and /x/, are searched in live threads only. The archives are run by volunteers and sometimes answer slowly.
- **YouTube** results lean toward the region and language of the server's address.

<details>
<summary><b>Reading X and Instagram on your own server</b></summary>

<br />

Both use the private web API of a logged-in browser, with the cookies from [Configuration](#configuration). Both are read-only and send one request at a time.

- **X:** requests are 1.5 seconds apart. X allows each account 500 home and List reads but only 50 searches per 15 minutes, so the feed reads Lists and leaves the searches for the search box. X changes its query IDs often; the server reads the current ones from [TwitterInternalAPIDocument](https://github.com/fa0311/TwitterInternalAPIDocument). A 401 or 403 means the cookies expired. A 429 is X's rate limit, which lifts after about 15 minutes.
- **Instagram:** requests are 2.5 seconds apart. The feed reads the accounts in `INSTAGRAM_ACCOUNTS`, one per refresh, and their older posts as you scroll. Search finds the top accounts for the query and pages through their posts, so a hashtag post from any other account is not found. A redirect or 401 means the session expired; a 403 means a security check to clear in the browser.

</details>

## Contributing

1. Fork the repository and create a branch.
2. Make your change, and add tests for new logic in [`server/test/`](server/test) or beside the extension file it covers.
3. Run the checks that CI runs: `npm run typecheck`, `npm run lint -w web`, `npm run build` and `npm test`.
4. Open a pull request that says what changed and why.

After changing the extension, run `npm run pack:extension` and press its reload button on `chrome://extensions`.

[`AGENTS.md`](AGENTS.md) is the developer reference: code layout, conventions, test patterns and the quirks of each platform. [`docs/source-references.md`](docs/source-references.md) lists projects to read when a platform breaks.

## License

Active News is released under the [Apache License 2.0](LICENSE).
