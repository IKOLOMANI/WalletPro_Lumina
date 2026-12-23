import './env.js';
import type { FastifyInstance } from 'fastify';
import { one, pool, q } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { buildServer } from '../src/server.js';
import { encryptPii, hashNationalId, hashPin } from '../src/security.js';
import { simulateCustomer, completePayout } from '../src/mpesa.js';
import { SEATS } from '../src/money.js';

export { pool, q, one, simulateCustomer, completePayout };

let app: FastifyInstance;

export async function setup(): Promise<FastifyInstance> {
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(() => {});
  app = await buildServer();
  return app;
}

export async function teardown() {
  await app?.close();
}

let counter = 0;
export type TestUser = { id: string; phone: string; name: string; cookie: string };

/** Create a verified user directly and sign in through the real login endpoint. */
export async function user(opts: { name?: string; roles?: string[]; kyc?: string } = {}): Promise<TestUser> {
  counter++;
  const phone = `+2547${String(10000000 + counter).slice(-8)}`;
  const name = opts.name ?? `User ${counter}`;
  const nid = String(20000000 + counter);
  const u = await one(
    pool,
    `insert into users (phone, full_name, national_id_hash, national_id_enc, national_id_last4, date_of_birth, pin_hash, kyc_status, roles)
     values ($1,$2,$3,$4,$5,'1990-01-01',$6,$7,$8) returning id`,
    [phone, name, hashNationalId(nid), encryptPii(nid), nid.slice(-4), await hashPin('2580'), opts.kyc ?? 'verified', opts.roles ?? []],
  );
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { phone, pin: '2580' } });
  if (res.statusCode !== 200) throw new Error(`login failed ${res.body}`);
  const cookie = String(res.headers['set-cookie']).split(';')[0];
  return { id: u.id, phone, name, cookie };
}

export async function call(u: TestUser | null, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers: u ? { cookie: u.cookie } : {} });
  let body: any = res.body;
  try {
    body = JSON.parse(res.body);
  } catch {}
  return { status: res.statusCode, body, headers: res.headers };
}

export async function ok(u: TestUser | null, method: string, url: string, payload?: unknown) {
  const r = await call(u, method, url, payload);
  if (r.status >= 300) throw new Error(`${method} ${url} -> ${r.status}: ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function advance(hours: number) {
  await q(pool, `update demo_clock set offset_seconds = offset_seconds + $1`, [hours * 3600]);
  await q(pool, `update sessions set last_seen_at = app_now()`);
}

/**
 * An active group with three officials and N extra members. Members join through the real
 * invitation endpoints; the officials are seated directly, as after a finished chair election and
 * nominations (that flow has its own tests in governance.test.ts).
 */
export async function activeGroup(extraMembers = 1) {
  const [chair, treasurer, secretary] = [await user({ name: 'Chair' }), await user({ name: 'Treasurer' }), await user({ name: 'Secretary' })];
  const members: TestUser[] = [];
  for (let i = 0; i < extraMembers; i++) members.push(await user());
  const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Test Chama', purpose: 'Testing', contributionAmount: 1000, contributionFrequency: 'monthly' });
  for (const m of [treasurer, secretary, ...members]) {
    const inv = await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: m.phone });
    await ok(m, 'POST', '/api/invitations/respond', { invitationId: inv.invitation.id, accept: true });
  }
  const seatHolders = [chair, treasurer, secretary];
  for (let i = 0; i < 3; i++) {
    await q(pool, `update official_seats set user_id = $3, status = 'accepted', nominated_at = app_now(), accepted_at = app_now() where group_id = $1 and seat = $2`, [id, SEATS[i], seatHolders[i].id]);
  }
  await q(pool, `update groups set status = 'active', activated_at = app_now() where id = $1`, [id]);
  return { id, chair, treasurer, secretary, members, officials: seatHolders };
}

export async function contribute(u: TestUser, groupId: string, amount: number) {
  const r = await ok(u, 'POST', `/api/groups/${groupId}/contributions`, { amount });
  await simulateCustomer(r.checkout.checkout_request_id, 'success');
  return r.checkout.checkout_request_id as string;
}

export async function walletBalance(groupId: string): Promise<number> {
  return (await one(pool, `select a.balance from groups g join accounts a on a.id = g.wallet_account_id where g.id = $1`, [groupId])).balance;
}
