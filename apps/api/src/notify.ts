import type pg from 'pg';
import { q } from './db.js';
import { outboxRoute } from './messaging.js';

export type Note = { kind: string; title: string; body: string; link?: string; dedupeKey?: string };

/**
 * BL-035: in-app notification plus SMS (and email where we have one). SMS and email go to
 * message_outbox; the outbox sender (messaging.ts) delivers them when a provider is configured.
 */
export async function notify(c: pg.PoolClient, userIds: string[], n: Note): Promise<void> {
  for (const userId of [...new Set(userIds)]) {
    const key = n.dedupeKey ? `${n.dedupeKey}:${userId}` : null;
    const inserted = await q(
      c,
      `insert into notifications (user_id, kind, title, body, link, dedupe_key)
       values ($1,$2,$3,$4,$5,$6) on conflict (dedupe_key) do nothing returning id`,
      [userId, n.kind, n.title, n.body, n.link ?? null, key],
    );
    if (inserted.length === 0) continue;
    const s = outboxRoute('sms');
    const e = outboxRoute('email');
    await q(
      c,
      `insert into message_outbox (user_id, channel, recipient, body, status, provider)
       select id, 'sms', phone, $2, $3, $4 from users where id = $1
       union all
       select id, 'email', email, $2, $5, $6 from users where id = $1 and email is not null`,
      [userId, `WalletPro: ${n.title}. ${n.body}`, s.status, s.provider, e.status, e.provider],
    );
  }
}

export async function groupMemberIds(c: pg.PoolClient, groupId: string): Promise<string[]> {
  return (await q(c, `select user_id from group_members where group_id = $1 and status = 'active'`, [groupId])).map((r) => r.user_id);
}

export async function officialIds(c: pg.PoolClient, groupId: string): Promise<string[]> {
  return (await q(c, `select user_id from official_seats where group_id = $1 and status = 'accepted'`, [groupId])).map((r) => r.user_id);
}

export async function notifyGroup(c: pg.PoolClient, groupId: string, n: Note, except?: string): Promise<void> {
  const ids = (await groupMemberIds(c, groupId)).filter((id) => id !== except);
  await notify(c, ids, n);
}

/**
 * Send an SMS that isn't tied to an account yet (OTP, invitations to unregistered numbers).
 * ttlMinutes stops a late send: an OTP that could not go out in time is marked expired instead.
 */
export async function sms(c: pg.PoolClient | pg.Pool, phone: string, body: string, userId: string | null = null, opts: { ttlMinutes?: number } = {}) {
  const r = outboxRoute('sms');
  await q(
    c,
    `insert into message_outbox (user_id, channel, recipient, body, status, provider, expires_at)
     values ($1,'sms',$2,$3,$4,$5, case when $6::int is null then null else app_now() + make_interval(mins => $6::int) end)`,
    [userId, phone, body, r.status, r.provider, opts.ttlMinutes ?? null],
  );
}
