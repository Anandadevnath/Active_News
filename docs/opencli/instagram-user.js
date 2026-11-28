import { ArgumentError, CommandExecutionError, EmptyResultError } from '@jackwener/opencli/errors';
import { cli, Strategy } from '@jackwener/opencli/registry';

const MAX_LIMIT = 50;

function requireLimit(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw new ArgumentError(`instagram user --limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  return n;
}

function requireUsername(value) {
  const u = String(value ?? '').trim().replace(/^@/, '');
  if (!u || !/^[A-Za-z0-9._]{1,30}$/.test(u)) {
    throw new ArgumentError('instagram user requires a valid username');
  }
  return u;
}

// Instagram's private api/v1 endpoints answer 404 to page-context fetches even with a valid
// session (the app itself now uses per-build signed GraphQL), so this command reads the profile
// page as the app serves it: hook fetch/XHR, scroll the post grid to fire the pagination
// requests, and harvest the responses — full items (caption, counts, taken_at, video_versions),
// scoped to the requested account by filtering on user.username. Verified 2026-11-29.
function buildHookScript() {
  return `(() => {
    window.__igHooked = false;
    window.__igCap = [];
    const cap = function (u, t) {
      try {
        if (!t || t.length < 200 || t.indexOf("video_versions") < 0) return;
        if (window.__igCap.length < 14) window.__igCap.push(String(t).slice(0, 1500000));
      } catch (e) {}
    };
    const of = window.fetch;
    window.fetch = function () {
      return of.apply(this, arguments).then(function (r) {
        try { const c = r.clone(); c.text().then(function (t) { cap(c.url, t); }).catch(function () {}); } catch (e) {}
        return r;
      });
    };
    const oo = XMLHttpRequest.prototype.open;
    const os = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function () { this.__igUrl = arguments[1]; return oo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener("load", function () { try { cap(this.__igUrl, this.responseText); } catch (e) {} });
      return os.apply(this, arguments);
    };
    window.__igHooked = true;
    return "hooked";
  })()`;
}

function buildScrollScript() {
  return `(async () => {
    // scroll until pagination responses stop arriving — heavy profiles fire later than light ones
    let last = -1;
    let stable = 0;
    for (let i = 0; i < 22; i += 1) {
      window.scrollBy(0, 1800);
      await new Promise((r) => setTimeout(r, 700));
      const n = (window.__igCap || []).length;
      if (n >= 2 && n === last) { stable += 1; if (stable >= 2) break; } else stable = 0;
      last = n;
    }
    await new Promise((r) => setTimeout(r, 900));
    return (window.__igCap || []).length;
  })()`;
}

function buildHarvestScript(username, limit) {
  return `(async () => {
    const media = new Map();
    const walk = (root) => {
      const stack = [root];
      const seen = new Set();
      while (stack.length) {
        const n = stack.pop();
        if (!n || typeof n !== "object" || seen.has(n)) continue;
        seen.add(n);
        if (typeof n.code === "string" && n.code && typeof n.media_type === "number") {
          if (!media.has(n.code)) media.set(n.code, n);
          continue;
        }
        for (const v of Object.values(n)) if (v && typeof v === "object") stack.push(v);
      }
    };
    for (const s of window.__igCap || []) {
      try { walk(JSON.parse(s)); } catch (e) {}
      await new Promise((r) => setTimeout(r, 0));
    }
    const wanted = ${JSON.stringify(username)}.toLowerCase();
    const rows = [];
    for (const p of media.values()) {
      if (!p.user || String(p.user.username || "").toLowerCase() !== wanted) continue;
      const vv = (p.video_versions || []).find((v) => v && v.url);
      const img = ((p.image_versions2 || {}).candidates || []).find((c) => c && c.url);
      rows.push({
        index: rows.length + 1,
        // Active News (this repo's server) consumes url/cover/video/views/taken:
        // the post permalink, the best still, the progressive mp4 when it is a video,
        // play/view count, and an ISO timestamp.
        url: p.code ? "https://www.instagram.com/p/" + p.code + "/" : "",
        caption: String((p.caption && typeof p.caption === "object" ? p.caption.text : p.caption) || "").replace(/\\n/g, " ").substring(0, 300),
        cover: img ? img.url : (p.display_url || ""),
        video: vv ? vv.url : "",
        likes: p.like_count ?? 0,
        comments: p.comment_count ?? 0,
        views: p.play_count ?? p.view_count ?? 0,
        type: p.media_type === 1 ? "photo" : p.media_type === 2 ? "video" : "carousel",
        taken: p.taken_at ? new Date(p.taken_at * 1000).toISOString() : "",
        date: p.taken_at ? new Date(p.taken_at * 1000).toLocaleDateString() : "",
      });
      if (rows.length >= ${JSON.stringify(limit)}) break;
    }
    return rows;
  })()`;
}

function buildGridScript() {
  return `document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length`;
}

async function readUser(page, kwargs) {
  const username = requireUsername(kwargs.username);
  const limit = requireLimit(kwargs.limit ?? 12);
  const profileUrl = `https://www.instagram.com/${encodeURIComponent(username)}/`;

  let rows = [];
  // two tries: the SPA sometimes hangs on its splash screen (no grid ever renders),
  // which a fresh navigation fixes
  for (let attempt = 0; attempt < 2 && rows.length === 0; attempt += 1) {
    try {
      await page.goto(profileUrl, { settleMs: 3000 });
      let grid = Number(await page.evaluate(buildGridScript()));
      for (let i = 0; i < 8 && !grid; i += 1) {
        await page.evaluate(`(async () => { await new Promise((r) => setTimeout(r, 900)); return document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length; })()`);
        grid = Number(await page.evaluate(buildGridScript()));
      }
      if (!grid) continue;
      await page.evaluate(buildHookScript());
      await page.evaluate(buildScrollScript());
      rows = await page.evaluate(buildHarvestScript(username, limit));
      if (rows.length === 0) {
        // late pagination: give the captures a moment, then harvest again
        await page.evaluate(`(async () => { await new Promise((r) => setTimeout(r, 2500)); return (window.__igCap || []).length; })()`);
        rows = await page.evaluate(buildHarvestScript(username, limit));
      }
    } catch (err) {
      if (attempt === 1) {
        throw new CommandExecutionError(
          `Failed to read instagram posts: ${err instanceof Error ? err.message : err}`,
          'Instagram may not have rendered or the profile markup may have changed.',
        );
      }
    }
  }

  if (!Array.isArray(rows)) {
    throw new CommandExecutionError('instagram user returned a malformed payload');
  }
  if (rows.length === 0) {
    throw new EmptyResultError('instagram user', `No posts were visible for "${username}".`);
  }
  return rows;
}

const command = {
  site: 'instagram',
  name: 'user',
  access: 'read',
  description: 'Get recent posts from an Instagram user',
  domain: 'www.instagram.com',
  strategy: Strategy.COOKIE,
  browser: true,
  navigateBefore: false,
  args: [
    { name: 'username', required: true, positional: true, help: 'Instagram username' },
    { name: 'limit', type: 'int', default: 12, help: 'Number of posts' },
  ],
  columns: ['index', 'url', 'caption', 'cover', 'video', 'likes', 'comments', 'views', 'type', 'taken'],
  func: readUser,
};

cli(command);

export const __test__ = {
  buildHookScript,
  buildScrollScript,
  buildHarvestScript,
  command,
  readUser,
  requireLimit,
  requireUsername,
};
