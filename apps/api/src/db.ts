import pg from 'pg';
import { config } from './config.js';

// bigint columns (cents) come back as JS numbers. KES amounts stay well below 2^53 cents.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
// date -> plain 'YYYY-MM-DD' string, no timezone shifts
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  ssl: /sslmode=require|render\.com/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
});

export type Db = pg.PoolClient | pg.Pool;

export async function q<T extends pg.QueryResultRow = any>(db: Db, text: string, params: unknown[] = []): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(db: Db, text: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(db, text, params);
  if (rows.length === 0) throw new Error(`Expected one row: ${text.slice(0, 80)}`);
  return rows[0];
}

export async function maybe<T extends pg.QueryResultRow = any>(db: Db, text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await q<T>(db, text, params);
  return rows[0];
}

const commitHooks = new WeakMap<pg.PoolClient, Array<() => void>>();

/**
 * Run fn once the current transaction has committed (never if it rolls back). Used to call
 * partners only after the ledger change they depend on is durable. Outside tx() it runs on
 * the next tick.
 */
export function afterCommit(c: Db, fn: () => void): void {
  const hooks = commitHooks.get(c as pg.PoolClient);
  if (hooks) hooks.push(fn);
  else setImmediate(fn);
}

/** Run fn in a transaction. actorId is recorded on every audit row written inside it. */
export async function tx<T>(actorId: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const hooks: Array<() => void> = [];
  try {
    await client.query('begin');
    commitHooks.set(client, hooks);
    if (actorId) await client.query(`select set_config('app.actor_id', $1, true)`, [actorId]);
    const out = await fn(client);
    await client.query('commit');
    commitHooks.delete(client);
    for (const h of hooks) setImmediate(h);
    return out;
  } catch (e) {
    commitHooks.delete(client);
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function now(db: Db): Promise<Date> {
  return (await one<{ t: Date }>(db, 'select app_now() as t')).t;
}

/** Today's date in Nairobi on the (possibly fast-forwarded) app clock. */
export async function today(db: Db): Promise<string> {
  return (await one<{ d: string }>(db, `select (app_now() at time zone 'Africa/Nairobi')::date::text as d`)).d;
}
