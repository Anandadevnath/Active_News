import assert from "node:assert/strict";
import { test } from "node:test";

import { SignedOut, account, ask, cached, guard, keepFor, newestOr, noteLogin, pause, sessions, setSafeguard } from "./guard.js";
import { instagramFeed } from "./instagram-net.js";

function memoryStore() {
  const data = {};
  return {
    get: async (k) => structuredClone(k === null ? data : k in data ? { [k]: data[k] } : {}),
    set: async (o) => Object.assign(data, structuredClone(o)),
    remove: async (keys) => keys.forEach((k) => delete data[k]),
  };
}

/** The parts of Chrome guard.js uses; `cookies` (name -> value) can change during the test. */
function fakeChrome(t, cookies = {}) {
  globalThis.chrome = { cookies: { get: async ({ name }) => (cookies[name] ? { value: cookies[name] } : null) }, storage: { session: memoryStore(), local: memoryStore() } };
  t.after(() => (delete globalThis.chrome, setSafeguard(false)));
  return globalThis.chrome.storage;
}

/** Answers with these statuses in turn, then the last one again. */
function platform(...statuses) {
  const asked = { times: 0 };
  asked.send = async () => {
    const status = statuses[Math.min(asked.times, statuses.length - 1)];
    asked.times += 1;
    return { status, ok: status < 400 };
  };
  return asked;
}

test("X and Instagram have no request cap, only a pause after the platform refuses", async () => {
  const store = memoryStore();
  for (let i = 0; i < 200; i += 1) {
    await guard("instagram", i, store);
    await guard("x", i, store);
  }
});

test("a pause stops every request until it ends, and survives in the store", async () => {
  const store = memoryStore();
  await pause("x", 60_000, "X refused the login", { now: 0, store });
  await assert.rejects(guard("x", 30_000, store), /paused for 1 min/);
  await guard("x", 60_001, store);
});

test("cached reuses an answer until it is too old, and force reads it again", async () => {
  const store = memoryStore();
  let calls = 0;
  const compute = async () => ++calls;
  assert.equal(await cached("k", 60_000, compute, false, store), 1);
  assert.equal(await cached("k", 60_000, compute, false, store), 1);
  assert.equal(await cached("k", 60_000, compute, true, store), 2);
});

const HOUR = 60 * 60_000;

test("Safeguard: an hourly budget per platform, freed as the hour passes; none when off", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  setSafeguard(true);
  for (let i = 0; i < 30; i += 1) await guard("instagram", i, store, safe);
  await assert.rejects(guard("instagram", 30, store, safe), /Instagram: Safeguard's hourly limit is reached; more in 60 min/);
  await guard("x", 30, store, safe); // each platform has its own
  await guard("instagram", HOUR, store, safe);
  setSafeguard(false);
  await guard("instagram", 31, store);
});

test("Safeguard: each refusal pauses for longer, forgotten after three quiet days; off keeps the plain pause", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  setSafeguard(true);
  let now = 0;
  for (const hours of [0.5, 6, 24, 24]) {
    await pause("quora", 5 * 60_000, "a check", { now, store, safeStore: safe });
    await assert.rejects(guard("quora", now + hours * HOUR - 1, store, safe), /Quora is paused/);
    now += hours * HOUR;
    await guard("quora", now, store, safe);
  }
  now += 73 * HOUR;
  await pause("quora", 5 * 60_000, "a check", { now, store, safeStore: safe });
  await guard("quora", now + HOUR / 2, store, safe);
  setSafeguard(false);
  await guard("quora", now + 5 * 60_000, store); // only the platform's own 5 minutes
});

const fine = () => null;

test("a passing error is asked again once; one that stays is reported", async (t) => {
  fakeChrome(t);
  const passing = platform(503, 200);
  assert.equal((await ask("x", passing.send, fine, 1)).status, 200);
  const broken = platform(503);
  await assert.rejects(ask("x", broken.send, fine, 1), /^Error: X answered 503$/);
  assert.deepEqual([passing.times, broken.times], [2, 2]);
  await assert.rejects(ask("youtube", platform(503, 200).send, fine, 0), /YouTube answered 503/); // 0: never asked twice
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(ask("instagram", offline, fine, 1), /Instagram could not be reached: check your connection/);
});

test("a rate limit that stays rests the platform: 2 minutes, or 15 at the first sign with Safeguard on", async (t) => {
  fakeChrome(t);
  const off = platform(429);
  await assert.rejects(ask("reddit", off.send, fine, 1), /Reddit asked to slow down: paused for 2 min/);
  await assert.rejects(ask("reddit", off.send, fine, 1), /Reddit is paused for 2 min/);
  assert.equal(off.times, 2);
  setSafeguard(true);
  const on = platform(200);
  await assert.rejects(ask("instagram", on.send, () => "slow", 1), /Instagram asked to slow down: paused for 15 min/); // told in the answer's text
  await assert.rejects(ask("instagram", on.send, fine, 1), /Instagram is paused for 15 min/);
  assert.equal(on.times, 1);
});

test("a security check pauses whoever is logged in; a refused login only until the next login", async (t) => {
  const cookies = { auth_token: "a", twid: "u=1", reddit_session: "r1" };
  fakeChrome(t, cookies);
  for (const safeguard of [false, true]) {
    setSafeguard(safeguard);
    const x = platform(403, 200);
    await assert.rejects(ask("x", x.send, ({ status }) => (status === 403 ? "refused" : null)), /X refused this browser's login: open x.com/);
    await assert.rejects(ask("x", x.send, fine), /X is paused for 30 min to keep your account safe: X refused the login/);
    cookies.auth_token += "+"; // logged in again
    assert.equal((await ask("x", x.send, fine)).status, 200);
  }
  setSafeguard(false);
  await assert.rejects(ask("reddit", platform(403).send, () => "check"), /Reddit showed a security check: open reddit.com and clear it/);
  cookies.reddit_session = "r2";
  await assert.rejects(ask("reddit", platform(200).send, fine), /Reddit is paused for 5 min/);
});

test("Safeguard: saved posts stand in while a platform rests, but other errors still show", async (t) => {
  t.after(() => setSafeguard(false));
  const [store, safe] = [memoryStore(), memoryStore()];
  await cached("home", 0, async () => "saved", false, store);
  const resting = () => cached("home", 0, () => guard("x", 0, store, safe), false, store);
  setSafeguard(true);
  await pause("x", 60_000, "refused", { now: 0, store, safeStore: safe });
  assert.equal(await resting(), "saved");
  await assert.rejects(cached("new topic", 0, () => guard("x", 0, store, safe), false, store), /X is paused/);
  await assert.rejects(cached("home", 0, async () => { throw new Error("Log in to x.com"); }, false, store), /Log in/);
  setSafeguard(false);
  await assert.rejects(resting(), /X is paused/);
  assert.equal(keepFor(1, 10), 1);
});

test("a full store drops old answers instead of failing a good read", async () => {
  const data = { "cache:old": { at: 1 }, "cache:new": { at: 2 } };
  let full = true;
  const store = {
    get: async (k) => (k === null ? { ...data } : k in data ? { [k]: data[k] } : {}),
    set: async (o) => {
      if (full) throw new Error("QUOTA_BYTES quota exceeded");
      Object.assign(data, o);
    },
    remove: async (keys) => ((full = false), keys.forEach((k) => delete data[k])),
  };
  assert.equal(await cached("k", 60_000, async () => 7, false, store), 7);
  assert.deepEqual(Object.keys(data), ["cache:new", "cache:k"]);
});

test("Safeguard turned on while a call waits does not break it", async (t) => {
  t.after(() => setSafeguard(false));
  const store = memoryStore();
  const call = guard("x", 0, store, null);
  setSafeguard(true);
  await call;
});

test("two calls for the same answer share one read", async () => {
  const store = memoryStore();
  let calls = 0;
  const slow = async () => (await new Promise((r) => setTimeout(r, 5)), ++calls);
  assert.deepEqual(await Promise.all([cached("k", 60_000, slow, false, store), cached("k", 60_000, slow, true, store)]), [1, 1]);
  await assert.rejects(Promise.all([1, 2].map(() => cached("bad", 60_000, async () => { throw new Error("no"); }, false, store))), /no/);
  assert.equal(await cached("bad", 60_000, async () => "ok", false, store), "ok"); // a failure is not kept
});

test("saved answers belong to an account, told by a hash and never by the cookie: another account drops them, a renewed cookie does not", async (t) => {
  const cookies = { xs: "secret-1", c_user: "100" };
  const { session } = fakeChrome(t, cookies);
  const first = await account("facebook");
  assert.match(first, /^[0-9a-f]{16}$/);
  await cached(`fb:home:${first}`, 60_000, async () => "posts");
  await cached("fb:sid:topic", 60_000, async () => "id");
  cookies.xs = "secret-2"; // Facebook renews its login cookie now and then
  assert.equal(await account("facebook"), first);
  assert.equal(await cached(`fb:home:${first}`, 60_000, async () => "read again"), "posts");
  Object.assign(cookies, { xs: "secret-3", c_user: "200" });
  assert.notEqual(await account("facebook"), first);
  assert.deepEqual(Object.keys(await session.get(null)).filter((k) => k.startsWith("cache:")), ["cache:fb:sid:topic"]);
  delete cookies.xs;
  assert.equal(await account("facebook"), null);
  assert.equal(/secret|"100"|"200"/.test(JSON.stringify(await session.get(null))), false);
});

test("the page is told which logins work, when one changes and what rests, without a request", async (t) => {
  const cookies = { auth_token: "a", twid: "u=1", reddit_session: "r" };
  fakeChrome(t, cookies);
  let now = await sessions();
  assert.deepEqual([now.x.signedIn, now.instagram.signedIn, now.reddit.signedIn, now.quora.signedIn], [true, false, null, null]); // Reddit's and Quora's pages decide
  await noteLogin("reddit", true);
  await noteLogin("x", false); // the platform turned the login away
  const { x } = (now = await sessions());
  assert.deepEqual([now.reddit.signedIn, x.signedIn, x.resting], [true, false, null]);
  assert.equal((await sessions()).x.since, x.since);
  await new Promise((r) => setTimeout(r, 2));
  cookies.auth_token = "b"; // the same account, logged in again
  await pause("x", 60_000, "a check");
  now = await sessions();
  assert.equal(now.x.signedIn, true);
  assert.ok(now.x.since > x.since);
  assert.match(now.x.resting, /X is paused for 1 min to keep your account safe: a check/);
});

test("newest first: the platform's own page, else the usual one, without asking again and again", async (t) => {
  const { session } = fakeChrome(t);
  const usual = async () => ({ items: ["usual"] });
  assert.deepEqual(await newestOr("a", async () => ({ items: ["new"] }), usual, false), { items: ["new"] });
  let asked = 0;
  const empty = async () => ({ items: [], asked: ++asked });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await newestOr("b", empty, usual, false), { items: ["usual"] });
  assert.equal(asked, 1);
  assert.deepEqual(await newestOr("c", async () => { throw new Error("X answered 400"); }, usual, false), { items: ["usual"] });
  await assert.rejects(newestOr("d", async () => { throw new SignedOut("x"); }, usual, false), /^Error: Log in to x\.com in this browser to see X posts here$/);
  await pause("x", 60_000, "a check", { store: session });
  assert.deepEqual(await newestOr("e", () => guard("x"), usual, false), { items: ["usual"] }); // resting: the usual feed's saved page may still do
});

test("Instagram: the start page's own posts show without a second request, and a page read once is not asked for again", async (t) => {
  fakeChrome(t, { sessionid: "s", ds_user_id: "1", csrftoken: "c" });
  const feed = (code, cursor) => ({ data: { xdt_api__v1__feed__timeline__connection: { edges: [{ node: { media: { code, user: { username: "nasa" } } } }], page_info: { has_next_page: true, end_cursor: cursor } } } });
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    asked.push(body ? JSON.parse(new URLSearchParams(body).get("variables")).after : "start page");
    if (body) return { ok: true, status: 200, url, json: async () => feed("b", "P1") };
    return { ok: true, status: 200, url, text: async () => `"DTSGInitialData",[],{"token":"d"} "LSD",[],{"token":"l"} "IG_USER_EIMU":"1"<script type="application/json">${JSON.stringify(feed("a", "never tried"))}</script>` };
  });
  for (let reload = 0; reload < 2; reload += 1) {
    const first = await instagramFeed({ after: null });
    const second = await instagramFeed({ after: first.after });
    assert.deepEqual([first, second].map((p) => [p.items[0].url.at(-2), p.after]), [["a", "h:top"], ["b", "h:P1"]]);
  }
  assert.deepEqual(asked, ["start page", null]); // the feed from its top, as without the start page's posts
});
