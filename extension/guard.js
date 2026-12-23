// Account safety for the platforms read with the reader's own login: one request at a time per platform, spaced, and a
// pause after the platform refuses the login. Kept in chrome.storage.session, so a restarted service worker cannot burst
// past it. The reader's Safeguard switch adds an hourly budget, longer reuse of answers, growing pauses, a rest after a
// rate limit, and saved posts in place of an error; those are kept in chrome.storage.local, so they outlive the browser.

const HOUR_MS = 60 * 60_000;
// perHour: requests an hour with Safeguard on (our own careful guess, not the platforms' numbers); without it there is no cap
const LIMITS = {
  x: { label: "X", perHour: 100 },
  facebook: { label: "Facebook", perHour: 60 },
  quora: { label: "Quora", perHour: 60 },
  reddit: { label: "Reddit", perHour: 60 },
  instagram: { label: "Instagram", perHour: 30 },
  youtube: { label: "YouTube", perHour: 60 },
};
const PAUSES_MS = [HOUR_MS / 2, 6 * HOUR_MS, 24 * HOUR_MS]; // Safeguard: each new refusal pauses for longer
const FORGET_REFUSALS_MS = 72 * HOUR_MS;
const RATE_LIMIT_REST_MS = 15 * 60_000;
export const SAFE_FEED_MS = 10 * 60_000;
export const SAFE_SEARCH_MS = 30 * 60_000;

let safeguard = false;
/** The reader's Safeguard switch; the page sends it with every request. */
export const setSafeguard = (on) => (safeguard = on);
export const safeguardOn = () => safeguard;
/** How long an answer is reused: `ms`, or longer with Safeguard on. */
export const keepFor = (ms, safeMs) => (safeguard ? Math.max(ms, safeMs) : ms);

/** No request was sent: the platform is paused or its budget is used, so a saved answer may stand in. */
class Resting extends Error {}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs tasks one at a time, each starting at least gapMs after the previous one started. */
export function spacedQueue(gapMs) {
  let queue = Promise.resolve();
  let lastAt = 0;
  return (task) => {
    const run = queue.then(async () => {
      const wait = lastAt + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
      return task();
    });
    queue = run.catch(() => {});
    return run;
  };
}

function howLong(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes > 90 ? `${Math.ceil(minutes / 60)} h` : `${minutes} min`;
}

const safeKey = (platform) => `safeguard:${platform}`;
const safeState = async (platform, store) => ({ times: [], refusals: [], pausedUntil: 0, reason: "", ...(await store.get(safeKey(platform)))[safeKey(platform)] });

/** Throws while the platform is paused or, with Safeguard on, its hourly budget is used. Call before every request. */
export async function guard(platform, now = Date.now(), store = chrome.storage.session, safeStore = safeguard ? chrome.storage.local : null) {
  const { label, perHour } = LIMITS[platform];
  const rest = ({ pausedUntil, reason }) => {
    if (now < pausedUntil) throw new Resting(`${label} is paused for ${howLong(pausedUntil - now)} to keep your account safe: ${reason}`);
  };
  const key = `guard:${platform}`;
  rest((await store.get(key))[key] ?? { pausedUntil: 0 });
  if (!safeguard || !safeStore) return; // no store: the switch was turned on while this call waited
  const s = await safeState(platform, safeStore);
  rest(s);
  const times = s.times.filter((t) => now - t < HOUR_MS);
  if (times.length >= perHour) throw new Resting(`${label}: Safeguard's hourly limit is reached; more in ${howLong(times[0] + HOUR_MS - now)}`);
  await safeStore.set({ [safeKey(platform)]: { ...s, times: [...times, now] } });
}

/** Stops all requests to the platform for ms; with Safeguard on, for longer after each refusal. */
export async function pause(platform, ms, reason, now = Date.now(), store = chrome.storage.session, safeStore = safeguard ? chrome.storage.local : null) {
  const key = `guard:${platform}`;
  const g = (await store.get(key))[key] ?? { pausedUntil: 0 };
  await store.set({ [key]: { pausedUntil: Math.max(g.pausedUntil, now + ms), reason } });
  if (!safeguard || !safeStore) return;
  const s = await safeState(platform, safeStore);
  const refusals = [...s.refusals.filter((t) => now - t < FORGET_REFUSALS_MS), now];
  const until = now + PAUSES_MS[Math.min(refusals.length, PAUSES_MS.length) - 1];
  await safeStore.set({ [safeKey(platform)]: { ...s, refusals, pausedUntil: Math.max(s.pausedUntil, until), reason } });
}

/** With Safeguard on, a rate limit (429) rests the platform instead of being asked again; otherwise does nothing. */
export async function restIfLimited(platform, status, now = Date.now(), safeStore = safeguard ? chrome.storage.local : null) {
  if (!safeguard || status !== 429) return;
  const reason = `${LIMITS[platform].label} asked to slow down`;
  const s = await safeState(platform, safeStore);
  await safeStore.set({ [safeKey(platform)]: { ...s, pausedUntil: Math.max(s.pausedUntil, now + RATE_LIMIT_REST_MS), reason } });
  throw new Resting(`${reason}: paused for ${howLong(RATE_LIMIT_REST_MS)}`);
}

/** An answer kept maxAgeMs under key, so a re-render or a restarted worker costs no request; `force` reads it anew. */
export async function cached(key, maxAgeMs, compute, force = false, store = chrome.storage.session) {
  const name = `cache:${key}`;
  const hit = (await store.get(name))[name];
  if (!force && hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  let value;
  try {
    value = await compute();
  } catch (err) {
    if (safeguard && hit && err instanceof Resting) return hit.value; // the last saved posts instead of an error
    throw err;
  }
  await keep(store, name, value);
  return value;
}

/** Saves an answer; a full store drops its older half, and an answer that still does not fit is just not kept. */
async function keep(store, name, value) {
  const entry = { [name]: { at: Date.now(), value } };
  try {
    await store.set(entry);
  } catch {
    const old = Object.entries(await store.get(null)).filter(([k]) => k.startsWith("cache:")).sort(([, a], [, b]) => a.at - b.at);
    await store.remove(old.slice(0, Math.ceil(old.length / 2)).map(([k]) => k));
    await store.set(entry).catch(() => {});
  }
}

/** Drops saved answers whose key starts with prefix: after a refusal or a logout, the next call reads anew. */
export async function forget(prefix, store = chrome.storage.session) {
  await store.remove(Object.keys(await store.get(null)).filter((k) => k.startsWith(`cache:${prefix}`)));
}

/** The reader's cookie value on a site, or null; read only to send it back to that same site, as its web app does. */
export async function cookie(url, name) {
  return (await chrome.cookies.get({ url, name }))?.value ?? null;
}

/** A short hash of a session cookie, so one account's saved posts are never shown to another; null when signed out. */
export async function accountTag(url, name) {
  const value = await cookie(url, name);
  if (!value) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash, 0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}
