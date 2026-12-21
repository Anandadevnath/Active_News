import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const VENV_BIN = path.join(ROOT, ".venv", "bin");
const ENV_FILE = path.join(ROOT, "server", ".env");

// Tests never read it, so they cannot call real APIs with your keys. Real env vars win over the file.
if (!process.env.VITEST && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** Prefer the project's Python venv tools; fall back to whatever is on PATH. */
function venvOr(name: string): string {
  const local = path.join(VENV_BIN, name);
  return existsSync(local) ? local : name;
}

function intEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Instagram/X login cookies are the server owner's own account: every visitor would browse through it. Ignored unless ALLOW_SERVER_SESSIONS=1 (private, single-user setups); readers use their own login via the extension. */
const ownSession = (value: string | undefined): string => (process.env.ALLOW_SERVER_SESSIONS === "1" ? (value ?? "") : "");

export const config = {
  host: process.env.HOST ?? "127.0.0.1",
  port: intEnv("PORT", 4000),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  behindProxy: process.env.RENDER === "true" || process.env.TRUST_PROXY === "1", // Render sets RENDER=true
  ytDlpBin: process.env.YTDLP_BIN ?? venvOr("yt-dlp"),
  snapshotFile: path.join(ROOT, "server", ".cache", "pool.json"), // stories kept across restarts (git-ignored)
  /** Optional: Postgres URL (Supabase pooler) for the snapshot; Render's disk is wiped on every restart. */
  databaseUrl: process.env.DATABASE_URL ?? "",
  /** Optional: a Reddit "script" app (reddit.com/prefs/apps) for the official API. */
  redditClientId: process.env.REDDIT_CLIENT_ID ?? "",
  redditClientSecret: process.env.REDDIT_CLIENT_SECRET ?? "",
  /** Optional: the reddit_session cookie of a (spare) logged-in account, for Reddit's own search. */
  redditSession: ownSession(process.env.REDDIT_SESSION),
  /** Optional: a monid.ai key, the last backup for Reddit search when both archives are down (free: 50 calls/hour). */
  // MONID_API_KEY, then MONID_API_KEY_01, _02, ... in number order; each may also hold comma-separated keys
  monidApiKey: Object.keys(process.env)
    .filter((name) => /^MONID_API_KEY(_\d+)?$/.test(name))
    .sort((a, b) => Number(a.split("_")[3] ?? -1) - Number(b.split("_")[3] ?? -1))
    .map((name) => process.env[name] ?? "")
    .filter(Boolean)
    .join(","),
  /** Optional: cookies from a logged-in instagram.com browser session (read-only). */
  instagramSessionId: ownSession(process.env.INSTAGRAM_SESSION_ID),
  instagramCsrfToken: ownSession(process.env.INSTAGRAM_CSRF_TOKEN),
  instagramUserId: ownSession(process.env.INSTAGRAM_USER_ID),
  /** The browser's exact navigator.userAgent: Instagram binds a session to it and answers "useragent mismatch" otherwise. */
  instagramUserAgent: process.env.INSTAGRAM_USER_AGENT ?? "",
  /** Accounts whose posts fill the feed, comma separated ("nasa,natgeo"). */
  instagramAccounts: process.env.INSTAGRAM_ACCOUNTS ?? "",
  /** Optional: auth_token and ct0 cookies from a logged-in x.com browser session (read-only). */
  xAuthToken: ownSession(process.env.X_AUTH_TOKEN),
  xCt0: ownSession(process.env.X_CT0),
  /** The logged-in browser's navigator.userAgent; a Chrome agent is sent otherwise. */
  xUserAgent: process.env.X_USER_AGENT ?? "",
} as const;
