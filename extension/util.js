// Helpers shared by the X, Instagram, Facebook, Quora and Reddit readers. Mirror the media helpers (server/src/media.ts)
// and scoreItems (server/src/heat.ts); keep them in sync.

const DESCRIPTION_MAX = 280;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'", "#39": "'", nbsp: " " };
const UNKNOWN_AGE_HOURS = 6;
const GRAVITY = 1.5;

export function clip(text, limit = DESCRIPTION_MAX) {
  const flat = (text ?? "").split(/\s+/).filter(Boolean).join(" ");
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).trimEnd()}…`;
}

// a number past Unicode's end would throw: such a reference stays as written
const char = (code, raw) => (code <= 0x10ffff ? String.fromCodePoint(code) : raw);

export function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => char(parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec) => ENTITIES[`#${dec}`] ?? char(Number(dec), m))
    .replace(/&(\w+);/g, (m, name) => ENTITIES[name] ?? m);
}

/** The first value stored under `key` anywhere in `o` that passes `ok`. */
export function find(o, key, ok = () => true, depth = 0) {
  if (!o || typeof o !== "object" || depth > 18) return undefined;
  if (!Array.isArray(o) && key in o && ok(o[key])) return o[key];
  for (const v of Array.isArray(o) ? o : Object.values(o)) {
    const hit = v && typeof v === "object" ? find(v, key, ok, depth + 1) : undefined;
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Any platform's parsed posts -> NewsItems: id, rank and heat (0-100 on this page). */
export function scoreRaw(items, now = Date.now()) {
  const raw = items.map((item, rank) => {
    const eng = (item.metrics.score ?? 0) + 2 * (item.metrics.comments ?? 0) + (item.metrics.views ?? 0) / 100;
    const t = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
    const age = Number.isNaN(t) ? UNKNOWN_AGE_HOURS : Math.max(0, (now - t) / 3_600_000);
    return { item, rank, heat: eng > 0 ? eng / (age + 2) ** GRAVITY : 1 / (rank + 1) };
  });
  const max = Math.max(...raw.map((r) => r.heat), Number.EPSILON);
  return raw.map(({ item, rank, heat }) => ({ ...item, id: `${item.platform}:${item.url}`, rank, heat: Math.round((100 * heat) / max), rising: false }));
}
