import { createApp } from "./app.js";
import { config } from "./config.js";
import { Searcher } from "./search.js";
import { snapshotStore } from "./snapshot-store.js";
import { enabledSources } from "./sources/index.js";
import { NewsStore } from "./store.js";

const sources = enabledSources();
const store = new NewsStore(sources);
store.on("status", (s) => {
  if (!s.refreshing) console.log(`[${s.platform}] ${s.error ? `FAILED: ${s.error}` : `${s.count} stories`}`);
});
store.on("new", ({ platform, added }) => console.log(`[${platform}] +${added} new`));

// Postgres less often: each save writes the whole gzipped pool (~4 MB)
const SNAPSHOT_EVERY_MS = (config.databaseUrl ? 10 : 2) * 60_000;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
// a stray rejection in one source must not take down the server and every other source with it
process.on("unhandledRejection", (err) => console.error(`[unhandled] ${message(err)}`));
const snapshots = snapshotStore(config.databaseUrl, config.snapshotFile);
console.log(`[snapshot] kept in ${config.databaseUrl ? "Postgres" : config.snapshotFile}`);
try {
  const saved = await snapshots.load();
  if (saved) store.restore(saved);
} catch (err) {
  console.error(`[snapshot] not restored: ${message(err)}`); // start empty rather than not at all
}
let saving: Promise<void> | null = null;
const saveSnapshot = (): Promise<void> =>
  (saving ??= snapshots
    .save(store.snapshot())
    .catch((err: unknown) => console.error(`[snapshot] not saved: ${message(err)}`))
    .finally(() => (saving = null)));
setInterval(() => void saveSnapshot(), SNAPSHOT_EVERY_MS).unref();

const server = createApp(store, new Searcher(store, sources), config.webOrigin, config.behindProxy).listen(config.port, config.host, () => {
  console.log(`Active News API on http://${config.host}:${config.port} (web origin ${config.webOrigin})`);
  store.start();
});

const shutdown = async () => {
  store.stop();
  server.close();
  server.closeAllConnections(); // SSE streams never end on their own
  await saveSnapshot();
  await snapshots.close().catch(() => undefined);
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
