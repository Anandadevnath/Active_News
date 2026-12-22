// Account safety for the platforms read with the reader's own login (X, Instagram): one request at a time per
// platform, spaced; a cap per time window; and a pause after the platform refuses or limits the login. Kept in
// chrome.storage.session, so a restarted service worker cannot burst past them; cleared when the browser closes.

// perWindow per windowMs, and at most burst per burstMs, so even a fast scroll never reads in a burst
const LIMITS = {
  x: { label: "X" }, // no request cap: only the 2 s spacing
  facebook: { label: "Facebook" }, // no request cap: only the 2 s spacing
  quora: { label: "Quora" }, // no request cap: only the 2 s spacing
  reddit: { label: "Reddit" }, // no request cap: only the 2 s spacing
  instagram: { label: "Instagram" }, // no request cap: only the 3 s spacing and the pause after Instagram itself refuses the login
};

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

const minutes = (ms) => Math.max(1, Math.ceil(ms / 60_000));

/** Throws while the platform is paused or its window's share is used; otherwise records one request. */
export async function guard(platform, now = Date.now(), store = chrome.storage.session) {
  const { label, perWindow, windowMs, burst, burstMs } = LIMITS[platform];
  const key = `guard:${platform}`;
  const g = (await store.get(key))[key] ?? { times: [], pausedUntil: 0, reason: "" };
  if (now < g.pausedUntil) throw new Error(`${label} is paused for ${minutes(g.pausedUntil - now)} min to keep your account safe: ${g.reason}`);
  if (perWindow === undefined) return;
  const times = g.times.filter((t) => now - t < windowMs);
  if (times.length >= perWindow) throw new Error(`${label}: this browser read its safe share for now; more in ${minutes(times[0] + windowMs - now)} min`);
  const recent = times.filter((t) => now - t < burstMs);
  if (recent.length >= burst) throw new Error(`${label}: reading slowly to keep your account safe; more in ${minutes(recent[0] + burstMs - now)} min`);
  await store.set({ [key]: { ...g, times: [...times, now] } });
}

/** Stops all requests to the platform for ms. */
export async function pause(platform, ms, reason, now = Date.now(), store = chrome.storage.session) {
  const key = `guard:${platform}`;
  const g = (await store.get(key))[key] ?? { times: [], pausedUntil: 0, reason: "" };
  await store.set({ [key]: { ...g, pausedUntil: Math.max(g.pausedUntil, now + ms), reason } });
}

/** An answer kept maxAgeMs under key, so a re-render or a restarted worker costs no request; `force` reads it anew. */
export async function cached(key, maxAgeMs, compute, force = false, store = chrome.storage.session) {
  const name = `cache:${key}`;
  const hit = force ? null : (await store.get(name))[name];
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  const value = await compute();
  await store.set({ [name]: { at: Date.now(), value } });
  return value;
}

/** The reader's cookie value on a site, or null; read only to send it back to that same site, as its web app does. */
export async function cookie(url, name) {
  return (await chrome.cookies.get({ url, name }))?.value ?? null;
}
