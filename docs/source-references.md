# Source references

Open-source projects to read when a platform source breaks, returns thin content, or gets blocked.
Read their code for the technique (endpoints, headers, paging, parsing); do not copy AGPL or GPL code into this repo.

Checked 2026-11-27: every repo below was active (pushed in 2026) and not archived, unless marked.

## Cross-platform

| Repo | Look at | Use for |
|---|---|---|
| [DIYgod/RSSHub](https://github.com/DIYgod/RSSHub) (AGPL-3.0) | `lib/routes/<platform>/` — has `4chan`, `bsky`, `google`, `hackernews`, `instagram`, `threads`, `tiktok`, `twitter`, `youtube` | How each platform is read without official keys; current endpoints when ours stop working |
| [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach) | Its browser and OpenCLI binding | What `server/src/sources/browser.ts` drives; starting the shared browser when it has closed |
| [mozilla/readability](https://github.com/mozilla/readability), [extractus/article-extractor](https://github.com/extractus/article-extractor) | Article text and lead-image extraction | `server/src/sources/article.ts` when previews lack text or image |

## Per platform

| Platform | Our code | Known problem | Repos to read |
|---|---|---|---|
| Reddit | `reddit.ts`, `reddit-api.ts`, `reddit-text.ts`, `arctic.ts` | HTTP 403 on many networks; Arctic Shift scores are stale snapshots; PullPush lags ~6 weeks | [redlib-org/redlib](https://github.com/redlib-org/redlib) (AGPL-3.0; how it gets an OAuth token and avoids blocks), [praw-dev/praw](https://github.com/praw-dev/praw) (official API, rate limits), [ArthurHeitmann/arctic_shift](https://github.com/ArthurHeitmann/arctic_shift) (archive API params), [JosephLai241/URS](https://github.com/JosephLai241/URS) |
| YouTube | `youtube.ts` | No date sort in search; results lean to the IP's region and language | [LuanRT/YouTube.js](https://github.com/LuanRT/YouTube.js) (our client; search filters, continuation), [iv-org/invidious](https://github.com/iv-org/invidious) (AGPL-3.0; region and language params, search filters), [TeamNewPipe/NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor) (GPL-3.0; InnerTube parsing), [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) (our fallback) |
| Hacker News | `hackernews.ts` | Algolia stops at 1,000 hits per query | [HackerNews/API](https://github.com/HackerNews/API) (official Firebase API), [algolia/hn-search](https://github.com/algolia/hn-search) (archived 2023; still shows the Algolia query shapes), RSSHub `lib/routes/hackernews` |
| 4chan | `fourchan.ts` | Archives cover 42 of 53 work-safe boards (warosu is HTML-only and rate-limits bursts); 1 request per second rule | [4chan/4chan-API](https://github.com/4chan/4chan-API) (official JSON API and rate rules), [FoolCode/FoolFuuka](https://github.com/FoolCode/FoolFuuka) (archived; source of the archive search API that desuarchive, b4k and palanq run), [FoolCode/FoolFuuka#search](https://github.com/FoolCode/FoolFuuka/wiki) (`+word` AND syntax, `results=thread` grouping), warosu.org (Fuuka HTML search), RSSHub `lib/routes/4chan` |
| Instagram | `instagram.ts` | No anonymous API: needs session cookies from a logged-in browser; REST endpoints now answer login walls, so it uses the web GraphQL query; search resolves the query's top accounts via the mobile top-search endpoint and pages their posts | [lucasapolinarioo/instafast-plus](https://github.com/lucasapolinarioo/instafast-plus) (MIT; a logged-in WebView), [instaloader/instaloader](https://github.com/instaloader/instaloader) (MIT; the current `PolarisProfilePostsTabContentQuery_connection` Relay query and `api/graphql` tokens), [subzeroid/instagrapi](https://github.com/subzeroid/instagrapi) (private mobile API shapes) |
| News sites | `news.ts`, `article.ts` | Google News RSS has no image; links go through news.google.com; HTTP 429 on bursts | [SSujitX/google-news-url-decoder](https://github.com/SSujitX/google-news-url-decoder) (turns news.google.com links into publisher URLs, so `article.ts` can then fetch the image), RSSHub `lib/routes/google` |

## Platforms not covered yet

| Platform | Repos |
|---|---|
| Threads | RSSHub `lib/routes/threads` |

## Do not use

- [zedeus/nitter](https://github.com/zedeus/nitter) — archived.
- [JustAnotherArchivist/snscrape](https://github.com/JustAnotherArchivist/snscrape) — no updates since 2023; its X module no longer works.
- [pushshift/api](https://github.com/pushshift/api) — Pushshift is closed to the public; use Arctic Shift or PullPush.
- [kevinzg/facebook-scraper](https://github.com/kevinzg/facebook-scraper), [kotartemiy/pygooglenews](https://github.com/kotartemiy/pygooglenews) — no updates since 2024.
