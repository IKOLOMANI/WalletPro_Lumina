import type pg from 'pg';
import { maybe, one, q } from './db.js';

export type Tally = { eligible: number; yes: number; no: number; cast: number; quorumMet: boolean; passed: boolean; decided: boolean };

type Effect = (c: pg.PoolClient, proposal: any, passed: boolean) => Promise<void>;
const effects: Record<string, Effect> = {};

/** Modules register what happens when a proposal of their kind closes. */
export function onProposalDecided(kind: string, fn: Effect) {
  effects[kind] = fn;
}

/** Members who may vote: active members, minus the subject of a removal or the borrower. */
export async function eligibleVoters(c: pg.PoolClient | pg.Pool, p: any): Promise<string[]> {
  const rows = await q(c, `select user_id from group_members where group_id = $1 and status = 'active'`, [p.group_id]);
  const excluded = p.kind === 'replace_official' ? null : p.subject_user_id;
  return rows.map((r) => r.user_id).filter((id) => id !== excluded);
}

/**
 * BL-026 / BL-062: votes need 50% quorum of eligible members and a simple majority of votes cast.
 * A proposal closes early once the outcome can no longer change, otherwise at closes_at.
 */
export async function tally(c: pg.PoolClient | pg.Pool, p: any, atDeadline: boolean): Promise<Tally> {
  const voters = await eligibleVoters(c, p);
  const votes = await q(c, `select user_id, in_favour from votes where proposal_id = $1`, [p.id]);
  const counted = votes.filter((v) => voters.includes(v.user_id));
  const yes = counted.filter((v) => v.in_favour).length;
  const no = counted.length - yes;
  const eligible = voters.length;
  const cast = counted.length;
  const quorumNeeded = Math.ceil((eligible * p.quorum_bps) / 10000);
  const quorumMet = cast >= quorumNeeded;
  const remaining = eligible - cast;
  // Early decision: yes already a majority of everyone eligible, or yes can't overtake no.
  const certainPass = quorumMet && yes > no + remaining;
  const certainFail = yes + remaining <= no || (remaining === 0 && !(quorumMet && yes > no));
  const decided = atDeadline || certainPass || certainFail;
  const passed = decided && quorumMet && yes > no;
  return { eligible, yes, no, cast, quorumMet, passed, decided };
}

export async function closeIfDecided(c: pg.PoolClient, proposalId: string, atDeadline = false): Promise<Tally | null> {
  const p = await maybe(c, `select * from proposals where id = $1 for update`, [proposalId]);
  if (!p || p.status !== 'open') return null;
  const t = await tally(c, p, atDeadline);
  if (!t.decided) return t;
  await q(c, `update proposals set status = $2, decided_at = app_now(), result = $3 where id = $1`, [p.id, t.passed ? 'passed' : 'failed', t]);
  const fresh = await one(c, `select * from proposals where id = $1`, [p.id]);
  await effects[p.kind]?.(c, fresh, t.passed);
  return t;
}
