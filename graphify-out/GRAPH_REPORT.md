# Graph Report - Active_News  (2026-12-08)

## Corpus Check
- 85 files · ~50,756 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 6, .ico 1)

## Summary
- 867 nodes · 1996 edges · 43 communities (36 shown, 7 thin omitted)
- Extraction: 93% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 129 edges (avg confidence: 0.84)
- Token cost: 112,831 input · 0 output

## Community Hubs (Navigation)
- Express API App
- Feed UI Components
- Reddit Arctic Archive
- Instagram Source
- Web Dependencies and Layout
- YouTube Source
- Server Dependencies
- 4chan Source
- Source Registry and Search
- Hacker News Source
- Geist Design System
- Server Config and Entry
- Source Test Mocks
- HTML Parsing Helpers
- Web TypeScript Config
- Mastodon Source
- UI Screenshot Elements
- News RSS Source
- Render Deploy Config
- Root Package Scripts
- Media and Video Helpers
- SSRF-Safe HTTP
- Server TypeScript Config
- Article Meta Extraction
- Outlet Feed Parsing
- Instagram and 4chan References
- Monorepo Architecture Docs
- HN, YouTube and SSE Docs
- Platform Types and Conventions
- README API Overview
- Pool, Heat and Snapshot
- Source Reference Rules
- Reddit Archive References
- App Icon Design
- Logo Design
- Fediverse Tests
- 4chan Search Tests
- Scrapling MCP
- Vitest Test Suite
- Deprecated Scrapers
- PostCSS Config
- Python Tools Package
- Contributing Workflow

## God Nodes (most connected - your core abstractions)
1. `RawItem` - 29 edges
2. `NewsStore` - 28 edges
3. `fetchJson()` - 27 edges
4. `clip()` - 26 edges
5. `Feed()` - 26 edges
6. `Platform` - 25 edges
7. `keywords()` - 22 edges
8. `filterByQuery()` - 22 edges
9. `Sort` - 22 edges
10. `vitest` - 19 edges

## Surprising Connections (you probably didn't know these)
- `DIYgod/RSSHub Reference` --semantically_similar_to--> `Eight Sources, One Feed`  [INFERRED] [semantically similar]
  docs/source-references.md → README.md
- `next/font Geist loading` --semantically_similar_to--> `Geist Sans / Geist Mono Typography`  [INFERRED] [semantically similar]
  web/README.md → DESIGN.md
- `Panniantong/Agent-Reach Reference` --references--> `server Workspace (Express 5 API)`  [EXTRACTED]
  docs/source-references.md → AGENTS.md
- `Known Limits of Each Platform Source` --conceptually_related_to--> `warosu.org Fuuka HTML Search`  [INFERRED]
  README.md → docs/source-references.md
- `mozilla/readability and article-extractor Reference` --references--> `server Workspace (Express 5 API)`  [EXTRACTED]
  docs/source-references.md → AGENTS.md

## Import Cycles
- 2-file cycle: `server/src/sources/arctic.ts -> server/src/sources/reddit.ts -> server/src/sources/arctic.ts`

## Hyperedges (group relationships)
- **Source Ingestion Pipeline** — agents_source_registry_sources, agents_http_helper, agents_spaced_queue, agents_newsstore, agents_pool_snapshot_cache [EXTRACTED 1.00]
- **API and Frontend Split** — readme_two_part_monorepo, agents_monorepo_two_workspaces, agents_server_workspace, agents_web_workspace, readme_api_endpoints [EXTRACTED 1.00]
- **Source Repair Reference Library** — docs_source_references_rsshub, docs_source_references_license_rule, docs_source_references_redlib, docs_source_references_youtubejs, docs_source_references_instaloader [INFERRED 0.85]
- **Platforms aggregated into one feed** — docs_screenshot_youtube, docs_screenshot_reddit, docs_screenshot_hacker_news, docs_screenshot_4chan, docs_screenshot_x_twitter, docs_screenshot_quora, docs_screenshot_being_discussed_feed [INFERRED 0.85]
- **Button shape signals surface (pill vs 6px square)** — design_button_primary, design_button_primary_sm, design_button_category_pill, design_radius_scale [EXTRACTED 1.00]
- **Geist design token system** — design_ink_canvas_palette, design_geist_typography, design_spacing_scale, design_radius_scale, design_elevation_hairline [EXTRACTED 1.00]

## Communities (43 total, 7 thin omitted)

### Community 0 - "Express API App"
Cohesion: 0.05
Nodes (64): BadRequest, createApp(), parseFilter(), parseInt(), parseQuery(), parseSort(), rateLimit(), SEARCH_RATE (+56 more)

### Community 1 - "Feed UI Components"
Cohesion: 0.05
Nodes (92): react, Home(), Feed(), clearSearch(), closeDrawer(), goHome(), guide(), onDraftChange() (+84 more)

### Community 2 - "Reddit Arctic Archive"
Cohesion: 0.06
Nodes (55): ARCTIC_CURSOR, arcticGet(), arcticRefresh(), ArcticResponse, arcticSearchPage(), arcticStep(), classifySubreddits(), cutAt() (+47 more)

### Community 3 - "Instagram Source"
Cohesion: 0.06
Nodes (49): browserHeaders(), captionOf(), codeOf(), collectCookies(), cookieHeader(), decodeCursor(), deviceCookies, encodeCursor() (+41 more)

### Community 4 - "Web Dependencies and Layout"
Cohesion: 0.06
Nodes (39): eslint, eslint-config-next, next, postcss, react-dom, tailwindcss, @tailwindcss/postcss, @types/react (+31 more)

### Community 5 - "YouTube Source"
Cohesion: 0.08
Nodes (31): execFileAsync, runCli(), ANY_TIME, digits(), dropRepeats(), feedPager, fetchYouTube(), HOT (+23 more)

### Community 6 - "Server Dependencies"
Cohesion: 0.09
Nodes (28): cors, express, tsx, @types/cors, @types/express, youtubei.js, dependencies, cors@^2.8.6 (+20 more)

### Community 7 - "4chan Source"
Cohesion: 0.12
Nodes (25): archivePage(), ARCHIVES, catalogFor(), catalogs, chanGet(), chanQueue, FALLBACK_BOARDS, fetchFourchan() (+17 more)

### Community 8 - "Source Registry and Search"
Cohesion: 0.16
Nodes (20): dropOrder(), filterByQuery(), foldAccents(), keywords(), searchBluesky(), searchHackerNews(), enabledSources(), SOURCES (+12 more)

### Community 9 - "Hacker News Source"
Cohesion: 0.14
Nodes (23): pullpushTitle(), AlgoliaHit, AlgoliaPage, algoliaPage(), allIds(), enriched, fetchHackerNews(), freshIds() (+15 more)

### Community 10 - "Geist Design System"
Cohesion: 0.09
Nodes (22): Develop/Preview/Ship Gradient Trio, button-category-pill, button-primary (black pill), button-primary-sm (6px square), Hairline-First Elevation, feature-card (hairline card), Geist Design System, Geist Sans / Geist Mono Typography (+14 more)

### Community 11 - "Server Config and Entry"
Cohesion: 0.12
Nodes (12): config, ENV_FILE, ROOT, VENV_BIN, saveSnapshot(), server, shutdown(), sources (+4 more)

### Community 12 - "Source Test Mocks"
Cohesion: 0.11
Nodes (9): vitest, fetchText(), { fetchJson, fetchText }, { fetchJson, fetchText }, { fetchJson, fetchText }, post, { fetchJson, fetchText }, { fetchJson, fetchText } (+1 more)

### Community 13 - "HTML Parsing Helpers"
Cohesion: 0.17
Nodes (19): clip(), decodeEntities(), epochIso(), stripHtml(), youtubeThumb(), extOf(), media(), parseArchivePost() (+11 more)

### Community 14 - "Web TypeScript Config"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 15 - "Mastodon Source"
Cohesion: 0.20
Nodes (16): ADULT_TAGS, fetchMastodon(), https(), isAdult(), MastoMedia, MastoStatus, nextInterest, parseMastoStatus() (+8 more)

### Community 16 - "UI Screenshot Elements"
Cohesion: 0.15
Nodes (15): 4chan, Active News Web UI Screenshot, 'Being Discussed' Card Grid, Engagement / Heat Bar, Hacker News, Header Bar (logo, search, live status), LIVE Indicator (updated Ns ago), Platform Filter Chips (+7 more)

### Community 17 - "News RSS Source"
Cohesion: 0.26
Nodes (13): cache, day(), fetchNews(), getFeed(), nextTopic, parseNewsRss(), queue, RATE_LIMITED (+5 more)

### Community 18 - "Render Deploy Config"
Cohesion: 0.14
Nodes (13): key, sync, value, services, autoDeploy, dockerContext, dockerfilePath, envVars (+5 more)

### Community 19 - "Root Package Scripts"
Cohesion: 0.17
Nodes (12): devDependencies, concurrently@^9.2.1, name, private, scripts, build, dev, start (+4 more)

### Community 20 - "Media and Video Helpers"
Cohesion: 0.24
Nodes (10): DESCRIPTION_MAX, ENTITIES, findNumber(), findVideoFile(), isVideoFile(), videoFor(), YOUTUBE_HOSTS, youtubeId() (+2 more)

### Community 21 - "SSRF-Safe HTTP"
Cohesion: 0.26
Nodes (6): assertPublicHttps(), fetchPublicText(), isPrivateIp(), PRIVATE_RANGES, readCapped(), mockLookup

### Community 22 - "Server TypeScript Config"
Cohesion: 0.17
Nodes (11): compilerOptions, esModuleInterop, module, moduleResolution, noEmit, noUncheckedIndexedAccess, skipLibCheck, strict (+3 more)

### Community 23 - "Article Meta Extraction"
Cohesion: 0.25
Nodes (10): cheerio, cheerio@^1.2.0, BLOCKED_HOSTS, DESCRIPTION_SELECTORS, firstContent(), IMAGE_SELECTORS, parseMetaDescription(), parseMetaImage() (+2 more)

### Community 24 - "Outlet Feed Parsing"
Cohesion: 0.29
Nodes (9): DATE_SELECTORS, firstText(), HTML_SELECTORS, httpsUrl(), imageOf(), linkOf(), parseOutletFeed(), readOutlets() (+1 more)

### Community 25 - "Instagram and 4chan References"
Cohesion: 0.20
Nodes (10): server/src/config.ts Environment Config, Instagram Private Web GraphQL Source, QueryPager Cursor-Paged Search, spaced() Rate-Limit Queue, 4chan/4chan-API Reference, FoolCode/FoolFuuka Archive Search API, lucasapolinarioo/instafast-plus Reference, subzeroid/instagrapi Reference (+2 more)

### Community 26 - "Monorepo Architecture Docs"
Cohesion: 0.22
Nodes (8): Deploy: Render API + Vercel Frontend, Monorepo with Two Workspaces, server Workspace (Express 5 API), web Workspace (Next.js 16 Frontend), SSujitX/google-news-url-decoder Reference, mozilla/readability and article-extractor Reference, Endless Scroll Paging, Two-Part Monorepo (server + web)

### Community 27 - "HN, YouTube and SSE Docs"
Cohesion: 0.25
Nodes (8): Hacker News Live SSE Stream, sources/http.ts Network and CLI Helper, YouTube youtubei.js Innertube with yt-dlp Fallback, algolia/hn-search Reference, HackerNews/API Reference, LuanRT/YouTube.js Reference, yt-dlp/yt-dlp Reference, Live Updates via Server-Sent Events

### Community 28 - "Platform Types and Conventions"
Cohesion: 0.29
Nodes (7): Adding a Platform Checklist, newSeed Feed Shuffle Seed, Hand-Synced Types (server/src/types.ts <-> web/lib/types.ts), INTERESTS Definition, PLATFORMS Record<Platform, ...> Types, SOURCES SourceDef Registry, 18 Interests Driving Platform Reads

### Community 29 - "README API Overview"
Cohesion: 0.32
Nodes (8): createApp HTTP API, Searcher, Active News Project README, REST and SSE API Endpoints, Environment Configuration, Instagram Session Cookie Setup, Known Limits of Each Platform Source, Live Cross-Platform Search

### Community 30 - "Pool, Heat and Snapshot"
Cohesion: 0.25
Nodes (7): Heat Scoring, LatestMerge Latest-Sort Merge, NewsStore, Pool Snapshot Cache (server/.cache/pool.json), 0-100 Heat Score with Rising Badge, Hot or Latest Sorting, Pool Persisted to server/.cache/pool.json

### Community 31 - "Source Reference Rules"
Cohesion: 0.29
Nodes (6): Active News Agent Instructions, Panniantong/Agent-Reach Reference, iv-org/invidious Reference, TeamNewPipe/NewPipeExtractor Reference, DIYgod/RSSHub Reference, Eight Sources, One Feed

### Community 32 - "Reddit Archive References"
Cohesion: 0.33
Nodes (6): Arctic Shift and PullPush Reddit Archive Fallback, ArthurHeitmann/arctic_shift Reference, praw-dev/praw Reference, pushshift/api (closed, do not use), redlib-org/redlib Reference, JosephLai241/URS Reference

### Community 33 - "App Icon Design"
Cohesion: 0.40
Nodes (6): Broadcast Wave Arcs, Dark Rounded Tile Background, Live Broadcast / Real-time News Concept, Active News App Icon (Live Signal Mark), Orange-to-Red Gradient (#ff9a3c to #ff453a), Signal Core Dot

### Community 34 - "Logo Design"
Cohesion: 0.67
Nodes (4): Active News Logo, Live Signal Mark, Orange-Red Live Gradient, Active News Wordmark

### Community 36 - "4chan Search Tests"
Cohesion: 0.67
Nodes (3): catalog(), { fetchJson, fetchText }, mockSources()

## Ambiguous Edges - Review These
- `Platform Filter Chips` → `Quora`  [AMBIGUOUS]
  docs/screenshot.png · relation: references

## Knowledge Gaps
- **41 isolated node(s):** `.venv/bin/scrapling`, `active-news-tools`, `QueryPager Cursor-Paged Search`, `newSeed Feed Shuffle Seed`, `Vitest Server Test Suite` (+36 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 274 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Source Test Mocks` to `Express API App`, `Reddit Arctic Archive`, `Fediverse Tests`, `4chan Search Tests`, `Instagram Source`, `Server Dependencies`, `Server Config and Entry`, `HTML Parsing Helpers`, `Media and Video Helpers`, `SSRF-Safe HTTP`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Are the 9 inferred relationships involving `fetchJson()` (e.g. with `arctic.test.ts` and `bluesky.test.ts`) actually correct?**
  _`fetchJson()` has 9 INFERRED edges - model-reasoned connections that need verification._
- **What connects `.venv/bin/scrapling`, `active-news-tools`, `QueryPager Cursor-Paged Search` to the rest of the system?**
  _41 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Express API App` be split into smaller, more focused modules?**
  _Cohesion score 0.05172413793103448 - nodes in this community are weakly interconnected._
- **Why does `RawItem` connect `Reddit Arctic Archive` to `Express API App`, `Instagram Source`, `YouTube Source`, `4chan Source`, `Source Registry and Search`, `Hacker News Source`, `HTML Parsing Helpers`, `Mastodon Source`, `News RSS Source`, `Media and Video Helpers`, `Article Meta Extraction`, `Outlet Feed Parsing`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Should `Feed UI Components` be split into smaller, more focused modules?**
  _Cohesion score 0.052907452907452905 - nodes in this community are weakly interconnected._

### Low-confidence Hints
_AMBIGUOUS edges — the extractor was unsure. Verify before acting on these._

- **What is the exact relationship between `Platform Filter Chips` and `Quora`?**
  _Edge tagged AMBIGUOUS (relation: references) - confidence is low._