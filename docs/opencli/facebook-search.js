import { ArgumentError, AuthRequiredError, CommandExecutionError, EmptyResultError } from '@jackwener/opencli/errors';
import { cli, Strategy } from '@jackwener/opencli/registry';

const SEARCH_URL = 'https://www.facebook.com/search';

function requireLimit(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 50) {
    throw new ArgumentError(`facebook search --limit must be an integer between 1 and 50`);
  }
  return n;
}

function requireQuery(value) {
  const q = String(value ?? '').trim();
  if (!q) throw new ArgumentError('facebook search requires a non-empty query');
  return q;
}

function unwrapBrowserResult(value) {
  if (value && typeof value === 'object' && 'data' in value) return value.data;
  return value;
}

// facebook.com/search/videos renders each result as a [role="article"] card inside
// [role="feed"]. Every video card carries (verified on 2026-11-28):
//   - a video permalink anchor (…/videos/ID/, /watch/?v=ID, /reel/ID/) whose text is
//     the duration badge ("54:41"),
//   - a second anchor with the SAME href whose text is the real title,
//   - a page anchor (/PageName, /profile.php?id=…) whose text is the page name,
//   - a text tail after the page name: "87 views · Was live", "Nov 3 · 11K views",
//     "9 hours ago · 2.2K views", "Verified accountJan 22, 2025 · 6.8M views".
// The extraction polls for articles (the SPA renders a moment after navigation),
// scrolls the feed to load up to `limit` cards, and emits one row per video with the
// page anchor parsed out — the old anchor-based pass also emitted the page anchors as
// their own rows (half the results were noise) and kept the duration badge as title.
// FB seeds scrambled hidden-char decoy links back to /search/top; the video-path test
// drops them by construction. See #2090.
function buildSearchExtractScript(limit, waitMs) {
  return `(async () => {
    const limit = ${limit};
    const waitMs = ${waitMs};

    function clean(value) {
      return String(value || '')
        .replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2060\\ufeff]/g, '')
        .replace(/\\s+/g, ' ')
        .trim();
    }

    // FB anti-scrape obfuscation: long spaceless digit tokens and spaced
    // single-char strings ("a b c d e"). Real titles never look like this.
    function isObfuscated(text) {
      if (!text) return true;
      if (/^\\d{8,}$/.test(text)) return true;
      if (/^(?:\\S ){4,}\\S$/.test(text) && text.replace(/\\s/g, '').length <= 12) return true;
      return false;
    }

    function isDuration(text) {
      return /^\\d{1,2}:\\d{2}(?::\\d{2})?$/.test(text);
    }

    // Video permalinks only: /watch/?v=…, /watch?…, …/videos/…/, /reel/… .
    // Decoy links (hidden chars back to /search/…) and page/profile/group anchors
    // never match these paths, so they cannot leak in as rows.
    function isVideoPath(pathname) {
      const p = pathname.toLowerCase();
      return p === '/watch' || p.indexOf('/watch') === 0 || p.indexOf('/reel') === 0 || p.indexOf('/videos/') >= 0;
    }

    function isAuthPage() {
      const path = window.location && window.location.pathname ? window.location.pathname : '';
      const body = clean(document.body && document.body.textContent);
      return /^\\/(login|checkpoint)(\\/|$|\\.php)/.test(path)
        || /^(Log in to Facebook|Facebook登录|登录 Facebook)/i.test(body)
        || /You must log in to continue/i.test(body);
    }

    // Query-identity destinations collapse into one row when tracking params are
    // dropped; keep only the params that identify the video.
    function entityKey(u) {
      const p = u.pathname.toLowerCase();
      let identityParams = [];
      if (p === '/watch' || p.indexOf('/watch/') === 0) identityParams = ['v'];
      const ids = identityParams
        .filter((k) => u.searchParams.has(k))
        .map((k) => k + '=' + u.searchParams.get(k));
      return ids.length ? (u.origin + u.pathname + '?' + ids.join('&')) : (u.origin + u.pathname);
    }

    // The card's last scontent image is its media frame (avatars render first);
    // signed CDN URLs, so readers must treat them as expiring previews.
    function cardImage(root) {
      const imgs = Array.from(root.querySelectorAll('img[src]'));
      for (let i = imgs.length - 1; i >= 0; i -= 1) {
        const src = imgs[i].getAttribute('src') || '';
        if (/^https:\\/\\/[^\\s]*scontent[^\\s]*$/i.test(src)) return src;
      }
      return '';
    }

    function harvest() {
      const feed = document.querySelector('[role="feed"]')
        || document.querySelector('[role="main"]')
        || document.body;
      const articles = Array.from(feed.querySelectorAll('[role="article"]'));
      const seen = new Set();
      const rows = [];
      for (const article of articles) {
        const anchors = Array.from(article.querySelectorAll('a[href]')).flatMap((a) => {
          const href = a.href || a.getAttribute('href') || '';
          let u;
          try { u = new URL(href, 'https://www.facebook.com'); } catch (e) { return []; }
          if (!/(^|\\.)facebook\\.com$/i.test(u.hostname)) return [];
          if (/^lm?\\.facebook\\.com$/i.test(u.hostname)) return []; // outbound redirect shims
          return [{ u, t: clean(a.textContent) }];
        });
        const video = anchors.find((x) => isVideoPath(x.u.pathname));
        if (!video) continue;
        const key = entityKey(video.u);
        if (seen.has(key)) continue;

        const texts = anchors
          .filter((x) => entityKey(x.u) === key && x.t && !isObfuscated(x.t))
          .map((x) => x.t);
        let title = '';
        for (const t of texts) if (!isDuration(t) && t.length > title.length) title = t;

        let page = '';
        for (const x of anchors) {
          if (isVideoPath(x.u.pathname)) continue;
          const p = x.u.pathname.toLowerCase();
          if (p.indexOf('/search') === 0) continue;
          if (/^\\/(login|checkpoint|help|policies|privacy|settings|bookmarks|messages|notifications|marketplace|gaming|friends|requests|saved|me)\\b/.test(p)) continue;
          if (x.t && !isObfuscated(x.t)) { page = x.t; break; }
        }

        const text = clean(article.textContent).substring(0, 260);
        let meta = '';
        if (page) {
          const at = text.lastIndexOf(page);
          if (at >= 0) meta = text.substring(at + page.length).substring(0, 120);
        }

        if (!title && isObfuscated(text)) continue;
        seen.add(key);
        rows.push({ index: rows.length + 1, title: title.substring(0, 120), text, url: key, image: cardImage(article), page: page.substring(0, 80), meta });
        if (rows.length >= limit) break;
      }
      return { rows, articleCount: articles.length };
    }

    // Poll until the SPA has rendered, then scroll the feed so it loads up to
    // "limit" cards. Give up growing once results stop increasing for a while,
    // so a 10-result topic does not burn the whole budget.
    const deadline = Date.now() + waitMs;
    let best = { rows: [], articleCount: 0 };
    let lastGrew = Date.now();
    for (;;) {
      if (isAuthPage()) return { status: 'auth', rows: [], diagnostics: {} };
      const got = harvest();
      if (got.rows.length > best.rows.length) {
        best = got;
        lastGrew = Date.now();
      }
      if (best.rows.length >= limit || Date.now() >= deadline) break;
      if (best.rows.length >= 3 && Date.now() - lastGrew > 2500) break;
      window.scrollBy(0, 1200);
      await new Promise((r) => setTimeout(r, 600));
    }

    const rows = best.rows;
    return {
      status: rows.length ? 'ok' : 'no_rows',
      rows,
      diagnostics: {
        feedFound: !!document.querySelector('[role="feed"]'),
        articleCount: best.articleCount,
      },
    };
  })()`;
}

async function readTab(page, tab, query, limit, waitMs) {
  await page.goto(`${SEARCH_URL}/${tab}?q=${encodeURIComponent(query)}`, { settleMs: 2000 });
  return unwrapBrowserResult(await page.evaluate(buildSearchExtractScript(limit, waitMs)));
}

async function searchFacebook(page, kwargs) {
  const query = requireQuery(kwargs.query);
  const limit = requireLimit(kwargs.limit ?? 10);

  // Videos tab first: it returns real video permalinks, while Top ranks
  // Pages/Groups. Rare queries that render no videos fall back to Posts, then Top.
  let payload;
  try {
    payload = await readTab(page, 'videos', query, limit, 9000);
    for (const tab of ['posts', 'top']) {
      if ((payload?.rows?.length ?? 0) >= 1) break;
      payload = await readTab(page, tab, query, limit, 6000);
    }
  } catch (err) {
    throw new CommandExecutionError(
      `Failed to read facebook search results: ${err instanceof Error ? err.message : err}`,
      'Facebook may not have rendered or the search markup may have changed.',
    );
  }

  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.rows)) {
    throw new CommandExecutionError('facebook search returned malformed extraction payload');
  }
  if (payload.status === 'auth') {
    throw new AuthRequiredError('www.facebook.com', 'Open Chrome and log in to Facebook before retrying.');
  }
  if (payload.rows.length > 0) return payload.rows;

  const d = payload.diagnostics || {};
  if (d.articleCount) {
    throw new CommandExecutionError(
      'facebook search page rendered but no video results could be extracted',
      `Diagnostics: feed=${!!d.feedFound}, articles=${d.articleCount || 0}.`,
    );
  }
  throw new EmptyResultError('facebook search', `No Facebook results were visible for "${query}".`);
}

const command = {
  site: 'facebook',
  name: 'search',
  access: 'read',
  description: 'Search Facebook for videos',
  domain: 'www.facebook.com',
  strategy: Strategy.COOKIE,
  browser: true,
  navigateBefore: false,
  args: [
    { name: 'query', required: true, positional: true, help: 'Search query' },
    { name: 'limit', type: 'int', default: 10, help: 'Number of results' },
  ],
  columns: ['index', 'title', 'text', 'url', 'image', 'page', 'meta'],
  func: searchFacebook,
};

cli(command);

export const __test__ = {
  buildSearchExtractScript,
  command,
  searchFacebook,
  requireLimit,
  requireQuery,
};
