import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import postgres from "postgres";

import type { Snapshot } from "./store.js";

/** Where the story pool survives restarts: a file in development, Postgres in production (Render's disk is wiped). */
export interface SnapshotStore {
  /** The last saved snapshot, or null before the first save. */
  load(): Promise<Partial<Snapshot> | null>;
  save(snapshot: Snapshot): Promise<void>;
  close(): Promise<void>;
}

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** Gzipped JSON: ~12 MB of stories shrinks to a few MB. Async, so compressing runs off the event loop. */
export const encodeSnapshot = (snapshot: Snapshot): Promise<Buffer> => gzipAsync(JSON.stringify(snapshot));
export const decodeSnapshot = async (data: Uint8Array): Promise<Partial<Snapshot>> => JSON.parse((await gunzipAsync(data)).toString("utf8"));

/** Plain JSON on disk (`server/.cache/pool.json`), written to a temp file and renamed, so a crash never leaves half a file. */
export class FileSnapshotStore implements SnapshotStore {
  constructor(private readonly file: string) {}

  async load(): Promise<Partial<Snapshot> | null> {
    try {
      return JSON.parse(await readFile(this.file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async save(snapshot: Snapshot): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(`${this.file}.tmp`, JSON.stringify(snapshot));
    await rename(`${this.file}.tmp`, this.file);
  }

  async close(): Promise<void> {}
}

const KEEP = 2; // the newest snapshot plus one in case the newest is damaged
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * One row per save in a table of gzipped snapshots, the newest KEEP kept. Works through Supabase's shared pooler in
 * either mode: prepared statements are off (transaction mode does not support them) and at most one connection is open.
 */
export class PostgresSnapshotStore implements SnapshotStore {
  private readonly sql: postgres.Sql;
  private ready: Promise<unknown> | null = null;

  constructor(url: string, private readonly table = "news_snapshots") {
    if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error(`bad snapshot table name: ${table}`);
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    this.sql = postgres(url, {
      max: 1,
      prepare: false,
      idle_timeout: 20, // free the pooler connection between saves
      connect_timeout: 10,
      ssl: LOCAL_HOSTS.has(host) ? false : "require",
      onnotice: () => {}, // "relation already exists, skipping"
    });
  }

  private setup(): Promise<unknown> {
    this.ready ??= this.sql`create table if not exists ${this.sql(this.table)} (
      id bigint generated always as identity primary key,
      created_at timestamptz not null default now(),
      data bytea not null
    )`.catch((err: unknown) => {
      this.ready = null; // try again next time
      throw err;
    });
    return this.ready;
  }

  async load(): Promise<Partial<Snapshot> | null> {
    await this.setup();
    const rows = await this.sql<{ data: Buffer }[]>`select data from ${this.sql(this.table)} order by id desc limit 1`;
    return rows[0] ? decodeSnapshot(rows[0].data) : null;
  }

  async save(snapshot: Snapshot): Promise<void> {
    await this.setup();
    const data = await encodeSnapshot(snapshot);
    const table = this.sql(this.table);
    await this.sql.begin((sql) => [
      sql`insert into ${table} (data) values (${data}::bytea)`,
      sql`delete from ${table} where id not in (select id from ${table} order by id desc limit ${KEEP})`,
    ]);
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }

  /** Rows held (tests). */
  async count(): Promise<number> {
    await this.setup();
    const [row] = await this.sql<{ n: number }[]>`select count(*)::int as n from ${this.sql(this.table)}`;
    return row?.n ?? 0;
  }

  /** Drops the table (tests only, on their own table name). */
  async dropForTests(): Promise<void> {
    await this.sql`drop table if exists ${this.sql(this.table)}`;
    this.ready = null;
  }
}

/** Postgres when DATABASE_URL is set (production), the local file otherwise. */
export function snapshotStore(databaseUrl: string, file: string): SnapshotStore {
  return databaseUrl ? new PostgresSnapshotStore(databaseUrl) : new FileSnapshotStore(file);
}
