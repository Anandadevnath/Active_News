// Account safety for the platforms read with the reader's own login: one request at a time per platform, spaced, and a
// pause after the platform refuses the login. Kept in chrome.storage.session, so a restarted service worker cannot burst
// past it. The reader's Safeguard switch adds an hourly budget, longer reuse of answers, growing pauses, a longer rest after a
// rate limit, and saved posts in place of an error; those are kept in chrome.storage.local, so they outlive the browser.

const HOUR_MS = 60 * 60_000;
// perHour: requests an hour with Safeguard on (our own careful guess, not the platforms' numbers); without it there is no cap
// session: the site's login cookie. id: the cookie that names the account, as a login cookie can change while the account stays.
// unsure: the cookie only tells one login from another; the site's pages say whether the reader is logged in
// checkMs: the pause after a security check; short where opening the site once clears it
const PLATFORMS = {
  x: { label: "X", perHour: 100, url: "https://x.com", session: "auth_token", id: "twid" },
  facebook: { label: "Facebook", perHour: 60, url: "https://www.facebook.com", session: "xs", id: "c_user" },
  quora: { label: "Quora", perHour: 60, url: "https://www.quora.com", session: "m-b", unsure: true, checkMs: 5 * 60_000 },
  reddit: { label: "Reddit", perHour: 60, url: "https://www.reddit.com", session: "reddit_session", unsure: true, checkMs: 5 * 60_000 },
  instagram: { label: "Instagram", perHour: 30, url: "https://www.instagram.com", session: "sessionid", id: "ds_user_id" },
  youtube: { label: "YouTube", perHour: 60, url: "https://www.youtube.com", session: "LOGIN_INFO" },
  threads: { label: "Threads", perHour: 30, url: "https://www.threads.com", session: "sessionid", id: "ds_user_id" },
  twitch: { label: "Twitch", perHour: 60, url: "https://www.twitch.tv", session: "auth-token", id: "login" },
};
const siteOf = (platform) => new URL(PLATFORMS[platform].url).hostname.replace("www.", "");
const REFUSED_MS = HOUR_MS / 2;
const PAUSES_MS = [HOUR_MS / 2, 6 * HOUR_MS, 24 * HOUR_MS]; // Safeguard: each new refusal pauses for longer
const FORGET_REFUSALS_MS = 72 * HOUR_MS;
const RATE_LIMIT_REST_MS = 2 * 60_000;
const SAFE_RATE_LIMIT_REST_MS = 15 * 60_000;
const TIMEOUT_MS = 25_000; // Chrome ends a worker whose fetch takes longer than 30 s
const RETRY_MS = 20_000; // a passing error is asked again once, while the reader just sees loading
export const FEED_MS = 60_000; // a feed's first page: a reload within a minute reuses it, anything later is read anew
export const SAFE_FEED_MS = 10 * 60_000;
export const SAFE_SEARCH_MS = 30 * 60_000;

let safeguard = false;
/** The reader's Safeguard switch; the page sends it with every request. */
export const setSafeguard = (on) => (safeguard = on);
export const safeguardOn = () => safeguard;
/** How long an answer is reused: `ms`, or longer with Safeguard on. */
export const keepFor = (ms, safeMs) => (safeguard ? Math.max(ms, safeMs) : ms);

/** No request was sent: the platform is paused or its budget is used, so a saved answer may stand in. */
export class Resting extends Error {}

/** Nobody is logged in to the platform in this browser. The page links "Log in to <site>" to the site's login. */
export class SignedOut extends Error {
  constructor(platform) {
    super(`Log in to ${siteOf(platform)} in this browser to see ${PLATFORMS[platform].label} posts here`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/** Why the platform must not be asked now, in words for the reader; null when it may be. */
async function resting(platform, now, store, safeStore) {
  const { label, perHour } = PLATFORMS[platform];
  const key = `guard:${platform}`;
  const safe = safeStore ? await safeState(platform, safeStore) : null;
  for (const p of [(await store.get(key))[key], safe]) {
    if (!p || now >= p.pausedUntil) continue;
    if (p.login && p.login !== (await sessionTag(platform))) continue; // the login that was refused is gone
    return `${label} is paused for ${howLong(p.pausedUntil - now)} to keep your account safe: ${p.reason}`;
  }
  const times = (safe?.times ?? []).filter((t) => now - t < HOUR_MS);
  return times.length >= perHour ? `${label}: Safeguard's hourly limit is reached; more in ${howLong(times[0] + HOUR_MS - now)}` : null;
}

/** Throws while the platform is paused or, with Safeguard on, its hourly budget is used. Call before every request. */
export async function guard(platform, now = Date.now(), store = chrome.storage.session, safeStore = safeguard ? chrome.storage.local : null) {
  const budget = safeguard ? safeStore : null; // no store: the switch was turned on while this call waited
  const why = await resting(platform, now, store, budget);
  if (why) throw new Resting(why);
  if (!budget) return;
  const s = await safeState(platform, budget);
  await budget.set({ [safeKey(platform)]: { ...s, times: [...s.times.filter((t) => now - t < HOUR_MS), now] } });
}

/** Stops all requests to the platform for ms; with Safeguard on, for longer after each refusal. `login`: the refused login's tag, so a new login ends the pause. */
export async function pause(platform, ms, reason, { login = null, now = Date.now(), store = chrome.storage.session, safeStore = safeguard ? chrome.storage.local : null } = {}) {
  const key = `guard:${platform}`;
  const g = (await store.get(key))[key] ?? { pausedUntil: 0 };
  await store.set({ [key]: { pausedUntil: Math.max(g.pausedUntil, now + ms), reason, login } });
  if (!safeguard || !safeStore) return;
  const s = await safeState(platform, safeStore);
  const refusals = [...s.refusals.filter((t) => now - t < FORGET_REFUSALS_MS), now];
  const until = now + PAUSES_MS[Math.min(refusals.length, PAUSES_MS.length) - 1];
  await safeStore.set({ [safeKey(platform)]: { ...s, refusals, pausedUntil: Math.max(s.pausedUntil, until), reason, login } });
}

/** After a rate limit the platform rests instead of being asked again. Always throws. */
async function slowDown(platform) {
  const reason = `${PLATFORMS[platform].label} asked to slow down`;
  const ms = safeguard ? SAFE_RATE_LIMIT_REST_MS : RATE_LIMIT_REST_MS;
  const [store, key] = safeguard ? [chrome.storage.local, safeKey(platform)] : [chrome.storage.session, `guard:${platform}`];
  const s = safeguard ? await safeState(platform, store) : {};
  await store.set({ [key]: { ...s, pausedUntil: Math.max(s.pausedUntil ?? 0, Date.now() + ms), reason, login: null } });
  throw new Resting(`${reason}: paused for ${howLong(ms)}`);
}

/**
 * One request under the rules every platform shares. `verdict(res)` reads the platform's own signs: "out" (nobody is logged in),
 * "check" (a security check), "refused" (the login was turned down) or "slow" (a rate limit without a 429); else null.
 */
export async function ask(platform, send, verdict, retryMs = RETRY_MS) {
  const { label, checkMs = REFUSED_MS } = PLATFORMS[platform];
  for (let attempt = 0; ; attempt += 1) {
    await guard(platform);
    let res;
    try {
      res = await send(AbortSignal.timeout(TIMEOUT_MS));
    } catch (err) {
      // "Failed to fetch" and "signal timed out" tell a reader nothing
      throw err?.name === "TimeoutError" || /fetch/i.test(err?.message) ? new Error(`${label} could not be reached: check your connection and try again`) : err;
    }
    const said = await verdict(res);
    if (said === "out") throw new SignedOut(platform);
    if (said === "check") {
      await pause(platform, checkMs, `${label} showed a security check`); // stop asking a flagged account
      throw new Error(`${label} showed a security check: open ${siteOf(platform)} and clear it`);
    }
    if (said === "refused") {
      await pause(platform, REFUSED_MS, `${label} refused the login`, { login: await sessionTag(platform) });
      throw new Error(`${label} refused this browser's login: open ${siteOf(platform)} and check you are logged in`);
    }
    const limited = res.status === 429 || said === "slow";
    const again = attempt === 0 && retryMs > 0 && (res.status >= 500 || (limited && !safeguard));
    if (limited && !again) await slowDown(platform);
    if (again) {
      await sleep(retryMs);
      continue;
    }
    if (!res.ok) throw new Error(`${label} answered ${res.status}`);
    return res;
  }
}

const reading = new Map(); // answers being read right now: a second call waits for the first instead of asking again

/** An answer kept maxAgeMs under key, so a re-render or a restarted worker costs no request; `force` reads it anew. */
export async function cached(key, maxAgeMs, compute, force = false, store = chrome.storage.session) {
  const name = `cache:${key}`;
  const hit = (await store.get(name))[name];
  if (!force && hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  if (!reading.has(name)) {
    const read = async () => {
      const value = await compute();
      await keep(store, name, value);
      return value;
    };
    reading.set(name, read().finally(() => reading.delete(name)));
  }
  try {
    return await reading.get(name);
  } catch (err) {
    if (safeguard && hit && err instanceof Resting) return hit.value; // the last saved posts instead of an error
    throw err;
  }
}

/**
 * A platform's own newest-first page, saved under key; `usual()` when it has none: the page is empty, it fails for a reason of its
 * own (saved too, so it is not asked again and again), or the platform rests and none was saved.
 */
export async function newestOr(key, read, usual, fresh) {
  const newest = async () => {
    try {
      const page = await read();
      return page.items.length > 0 ? page : null;
    } catch (err) {
      if (err instanceof SignedOut || err instanceof Resting) throw err;
      console.warn(`[extension] no newest-first page, showing the usual feed: ${err.message}`);
      return null;
    }
  };
  const page = await cached(key, keepFor(FEED_MS, SAFE_FEED_MS), newest, fresh).catch((err) => {
    if (err instanceof Resting) return null;
    throw err;
  });
  return page ?? usual();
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

/** Drops the saved answers whose key holds `part`: an account's tag, or one kind of answer. */
export async function forget(part, store = chrome.storage.session) {
  await store.remove(Object.keys(await store.get(null)).filter((k) => k.startsWith("cache:") && k.includes(part)));
}

/** The reader's cookie value on a site, or null; read only to send it back to that same site, as its web app does. */
export async function cookie(url, name) {
  return (await chrome.cookies.get({ url, name }))?.value ?? null;
}

/** A short hash, so the notes below never hold a cookie. */
async function shortHash(value) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash, 0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The login cookie's hash; null without one. */
async function sessionTag(platform) {
  const value = await cookie(PLATFORMS[platform].url, PLATFORMS[platform].session);
  return value ? shortHash(value) : null;
}

const inTurn = spacedQueue(0); // the notes on logins are read and written one call at a time
const loginKey = (platform) => `login:${platform}`;

/** The current login: its cookie's tag, the account's tag, since when, and what the platform last said about it. A new account drops the last one's saved answers. */
async function readLogin(platform) {
  const { url, id } = PLATFORMS[platform];
  const tag = await sessionTag(platform);
  const name = tag && id ? await cookie(url, id) : null;
  const who = name ? await shortHash(name) : tag;
  const old = (await chrome.storage.session.get(loginKey(platform)))[loginKey(platform)];
  const renewed = old?.last?.ok === false && old.last.tag !== tag; // logged in again after the platform turned the last login away
  if (old && old.who === who && !renewed) return { ...old, tag };
  if (old?.who && old.who !== who) await forget(old.who);
  const login = { who, since: Date.now(), last: null };
  await chrome.storage.session.set({ [loginKey(platform)]: login });
  return { ...login, tag };
}

/** Whose saved answers these are: a short hash of the reader's account; null when no login cookie is there. */
export const account = (platform) => inTurn(async () => (await readLogin(platform)).who);

/** account(), for the platforms whose cookie says for sure whether somebody is logged in. */
export async function signedIn(platform) {
  const who = await account(platform);
  if (!who) throw new SignedOut(platform);
  return who;
}

/** Notes whether the platform took this login; when it did not, the account's saved posts go too. */
export const noteLogin = (platform, ok) =>
  inTurn(async () => {
    const { tag, who, since, last } = await readLogin(platform);
    if (!ok) await forget(who ?? `cache:${platform}:`);
    if (last?.tag !== tag || last.ok !== ok) await chrome.storage.session.set({ [loginKey(platform)]: { who, since, last: { tag, ok } } });
  });

/** Every login as the page shows it, from the cookies and these notes: nothing is sent to any platform. signedIn null = not known yet. */
export async function sessions() {
  const entries = await Promise.all(
    Object.keys(PLATFORMS).map(async (platform) => {
      const { tag, since, last } = await inTurn(() => readLogin(platform));
      const byCookie = PLATFORMS[platform].unsure ? null : tag !== null;
      return [platform, { signedIn: last?.tag === tag ? last.ok : byCookie, since, resting: await resting(platform, Date.now(), chrome.storage.session, safeguard ? chrome.storage.local : null) }];
    }),
  );
  return Object.fromEntries(entries);
}
