import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

export type Db = PostgresJsDatabase<typeof schema>;

let _client: postgres.Sql | undefined;
let _db: Db | undefined;

export function getDb(url = process.env.DATABASE_URL): Db {
  if (_db) return _db;
  if (!url) throw new Error('DATABASE_URL is required');

  const max = Number(process.env.DATABASE_POOL_MAX ?? 20);
  const idleTimeoutMs = Number(process.env.DATABASE_POOL_IDLE_MS ?? 10_000);

  _client = postgres(url, {
    max,
    idle_timeout: Math.floor(idleTimeoutMs / 1000),
    // Postgres-js opens a new connection for each statement when in
    // transaction mode; that defeats the pool. We use 'session' mode.
    prepare: false,
  });
  _db = drizzle(_client, { schema });
  return _db;
}

export async function closeDb(): Promise<void> {
  if (_client) await _client.end({ timeout: 5 });
  _client = undefined;
  _db = undefined;
}

export { schema };
export * from './schema.js';
