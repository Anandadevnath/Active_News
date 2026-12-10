import { config } from "../config.js";

const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
const API_BASE = "https://oauth.reddit.com";
const TIMEOUT_MS = 20_000;
const EXPIRY_MARGIN_MS = 60_000;
// Reddit's API rules ask for a unique, descriptive User-Agent.
const USER_AGENT = "linux:active-news:0.1 (personal news reader)";

let token: { value: string; expiresAt: number } | null = null;

export function hasRedditApi(): boolean {
  return Boolean(config.redditClientId && config.redditClientSecret);
}

/** A logged-in reddit.com session (the reddit_session cookie): Reddit's own search where it blocks anonymous readers. */
export const hasRedditCookie = (): boolean => Boolean(config.redditSession);

/** GET a reddit.com JSON path such as `/search.json?q=...` as the logged-in user. */
export async function redditCookieGet<T>(pathAndQuery: string): Promise<T> {
  const resp = await fetch(`https://www.reddit.com${pathAndQuery}`, {
    headers: {
      Cookie: `reddit_session=${config.redditSession}`,
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "manual", // an expired session redirects to the login page
  });
  if (resp.status >= 300 && resp.status < 400) throw new Error("Reddit login expired (REDDIT_SESSION): sign in again and copy a fresh cookie");
  if (!resp.ok) throw new Error(`Reddit (logged in) HTTP ${resp.status}`);
  return (await resp.json()) as T;
}

/** App-only OAuth (client credentials): read-only access to public listings, no user login. */
async function accessToken(now = Date.now()): Promise<string> {
  if (token && token.expiresAt > now) return token.value;
  const basic = Buffer.from(`${config.redditClientId}:${config.redditClientSecret}`).toString("base64");
  const resp = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`Reddit token HTTP ${resp.status}${resp.status === 401 ? " (check REDDIT_CLIENT_ID/SECRET)" : ""}`);
  const data = (await resp.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!data.access_token) throw new Error(`Reddit token: ${data.error ?? "no access_token"}`);
  token = { value: data.access_token, expiresAt: now + (data.expires_in ?? 3600) * 1000 - EXPIRY_MARGIN_MS };
  return token.value;
}

/** GET an official API path such as `/r/news/hot?limit=50`. */
export async function redditApiGet<T>(pathAndQuery: string): Promise<T> {
  const resp = await fetch(`${API_BASE}${pathAndQuery}`, {
    headers: { Authorization: `Bearer ${await accessToken()}`, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (resp.status === 401) token = null; // expired early: next call fetches a new token
  if (!resp.ok) throw new Error(`Reddit API HTTP ${resp.status}`);
  return (await resp.json()) as T;
}
