/**
 * Chair elections (owner request, 12 Dec; docs/design/screens/create-group.md, stage 2).
 *
 * A chair election is a proposal of kind `elect_chair` that runs in two phases:
 *   nominating: members stand or nominate others; nominees appear once they accept.
 *   voting:     one secret ballot per member (changeable until it closes, by default).
 * When voting closes (deadline, or everyone has voted) the candidate with the most votes wins if
 * quorum was met. A tie goes to one runoff between the tied candidates; a second tie fails the
 * election. A single candidate faces a yes/no vote. The winner must accept the seat; if they
 * decline, the runner-up is offered it. Rules marked "TBC by owner" are platform settings.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, pool, q, tx } from '../db.js';
import { bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { notify, notifyGroup } from '../notify.js';
import { requireMember } from './groups.js';

export const MIN_MEMBERS_FOR_ELECTION = 3;

async function setting<T = number>(c: pg.PoolClient | pg.Pool, key: string, fallback: T): Promise<T> {
  const r = await maybe(c, `select value from platform_settings where key = $1`, [key]);
  return (r?.value ?? fallback) as T;
}

async function activeMemberIds(c: pg.PoolClient | pg.Pool, groupId: string): Promise<string[]> {
  return (await q(c, `select user_id from group_members where group_id = $1 and status = 'active'`, [groupId])).map((r) => r.user_id);
}

const name = async (c: pg.PoolClient | pg.Pool, id: string) => (await one(c, `select full_name from users where id = $1`, [id])).full_name as string;

/** The group's most recent chair election, if any. */
export async function latestElection(c: pg.PoolClient | pg.Pool, groupId: string) {
  return maybe(c, `select * from proposals where group_id = $1 and kind = 'elect_chair' order by created_at desc limit 1`, [groupId]);
}

/** Counts for the current round. Never says who voted for whom. */
async function roundCounts(c: pg.PoolClient | pg.Pool, p: any) {
  const eligible = (await activeMemberIds(c, p.group_id)).length;
  const rows = await q(c, `select candidate_id, count(*)::int as n from election_ballots where proposal_id = $1 and round = $2 group by candidate_id`, [p.id, p.round]);
  const votes: Record<string, number> = {};
  let no = 0;
  for (const r of rows) {
    if (r.candidate_id) votes[r.candidate_id] = r.n;
    else no = r.n;
  }
  const cast = rows.reduce((s, r) => s + r.n, 0);
  const quorumNeeded = Math.ceil((eligible * p.quorum_bps) / 10000);
  return { eligible, cast, quorumNeeded, quorumMet: cast >= quorumNeeded, votes, no };
}

/** What a member sees: candidates as they accept, counts, turnout and their own vote. */
export async function electionView(c: pg.PoolClient | pg.Pool, p: any, userId: string) {
  const cands = await q(
    c,
    `select ec.user_id as id, u.full_name, ec.status, ec.nominated_by, nb.full_name as nominated_by_name, ec.user_id = ec.nominated_by as standing
       from election_candidates ec join users u on u.id = ec.user_id join users nb on nb.id = ec.nominated_by
      where ec.proposal_id = $1 order by ec.created_at`,
    [p.id],
  );
  const counts = await roundCounts(c, p);
  const mine = await maybe(c, `select candidate_id from election_ballots where proposal_id = $1 and round = $2 and voter_id = $3`, [p.id, p.round, userId]);
  const myNomination = cands.find((x) => x.id === userId && x.status === 'nominated');
  const closed = p.status !== 'open';
  return {
    proposalId: p.id,
    status: p.status, // open | passed | failed
    phase: p.phase, // nominating | voting (while open)
    round: p.round,
    nominationsCloseAt: p.nominations_close_at,
    closesAt: p.phase === 'voting' ? p.closes_at : null,
    candidates: cands
      .filter((x) => x.status === 'accepted')
      .map((x) => ({ id: x.id, full_name: x.full_name, standing: x.standing, nominated_by_name: x.standing ? null : x.nominated_by_name, votes: closed ? counts.votes[x.id] ?? 0 : null })),
    // Secret ballot: while the election is open only turnout is shown. Counts (and the No count of
    // a yes/no vote) would reveal how people voted in a small group; they appear once it closes.
    tally: { eligible: counts.eligible, cast: counts.cast, quorumNeeded: counts.quorumNeeded, no: closed ? counts.no : null },
    myVote: mine ? (mine.candidate_id ?? 'no') : null,
    myPendingNomination: myNomination ? { nominatedBy: myNomination.nominated_by_name } : null,
    result: p.result ?? null,
  };
}

/** Move an election on if its time has come. Call with the proposal row locked. */
export async function advanceElection(c: pg.PoolClient, proposalId: string): Promise<void> {
  const p = await maybe(c, `select *, nominations_close_at <= app_now() as nominations_due, closes_at <= app_now() as voting_due from proposals where id = $1 for update`, [proposalId]);
  if (!p || p.kind !== 'elect_chair' || p.status !== 'open') return;
  const g = await one(c, `select name from groups where id = $1`, [p.group_id]);
  const link = `/groups/${p.group_id}/votes`;

  if (p.phase === 'nominating') {
    if (!p.nominations_due) return;
    const accepted = await one(c, `select count(*)::int as n from election_candidates where proposal_id = $1 and status = 'accepted'`, [p.id]);
    if (accepted.n === 0) {
      // No one is standing: the window reopens and members are told.
      const hours = await setting(c, 'chair_nomination_hours', 24);
      await q(c, `update proposals set nominations_close_at = app_now() + make_interval(hours => $2) where id = $1`, [p.id, hours]);
      await notifyGroup(c, p.group_id, { kind: 'election', title: 'No one is standing for Chair yet', body: `Nominations for Chairperson of ${g.name} are open for another ${hours} hours. Stand or nominate someone.`, link });
      return;
    }
    const ttl = await setting(c, 'vote_ttl_hours', 72);
    await q(c, `update proposals set phase = 'voting', closes_at = app_now() + make_interval(hours => $2) where id = $1`, [p.id, ttl]);
    // Unanswered nominations lapse when voting opens.
    await q(c, `update election_candidates set status = 'declined', responded_at = app_now() where proposal_id = $1 and status = 'nominated'`, [p.id]);
    await notifyGroup(c, p.group_id, { kind: 'election', title: 'Vote for your Chairperson', body: `Voting for Chairperson of ${g.name} is open for ${ttl} hours.`, link });
    return;
  }

  // Voting: decide at the deadline, or as soon as everyone has voted.
  const counts = await roundCounts(c, p);
  if (!p.voting_due && counts.cast < counts.eligible) return;
  const cands = (await q(c, `select user_id from election_candidates where proposal_id = $1 and status = 'accepted'`, [p.id])).map((r) => r.user_id);
  const fail = async (reason: string, body: string) => {
    await q(c, `update proposals set status = 'failed', decided_at = app_now(), result = $2 where id = $1`, [p.id, { reason, ...counts }]);
    await notifyGroup(c, p.group_id, { kind: 'election', title: 'Chair election ended without a Chair', body, link });
  };
  if (!counts.quorumMet) {
    return fail('no_quorum', `Not enough members voted (${counts.cast} of ${counts.eligible}; ${counts.quorumNeeded} needed). Start a new election from the group screen.`);
  }

  let winner: string | null = null;
  const ranking = cands.map((id) => ({ id, votes: counts.votes[id] ?? 0 })).sort((a, b) => b.votes - a.votes);
  if (cands.length === 1) {
    // A single candidate still faces a yes/no vote.
    if (ranking[0].votes > counts.no) winner = ranking[0].id;
    else return fail('rejected', `Members voted against ${await name(c, cands[0])} as Chairperson. Start a new election to try again.`);
  } else {
    const top = ranking.filter((r) => r.votes === ranking[0].votes);
    if (top.length > 1) {
      if (p.round > 1) return fail('tie', 'The runoff was tied too. Start a new election from the group screen.');
      const hours = await setting(c, 'chair_election_runoff_hours', 24);
      const tied = top.map((t) => t.id);
      await q(c, `update election_candidates set status = 'eliminated' where proposal_id = $1 and status = 'accepted' and not (user_id = any($2::uuid[]))`, [p.id, tied]);
      await q(c, `update proposals set round = round + 1, closes_at = app_now() + make_interval(hours => $2) where id = $1`, [p.id, hours]);
      const names = [];
      for (const id of tied) names.push(await name(c, id));
      await notifyGroup(c, p.group_id, { kind: 'election', title: 'Chair election: runoff', body: `It's a tie between ${names.join(' and ')}. Vote again in the next ${hours} hours.`, link });
      return;
    }
    winner = ranking[0].id;
  }

  const result = { winner, ranking, offered: [winner], ...counts };
  await q(c, `update proposals set status = 'passed', decided_at = app_now(), result = $2 where id = $1`, [p.id, result]);
  await q(c, `update official_seats set user_id = $2, status = 'nominated', nominated_at = app_now(), nominated_by = null, accepted_at = null where group_id = $1 and seat = 'chairperson'`, [p.group_id, winner]);
  const winnerName = await name(c, winner!);
  const votes = ranking.find((r) => r.id === winner)!.votes;
  await notifyGroup(c, p.group_id, { kind: 'election', title: 'Chairperson elected', body: `${winnerName} was elected Chairperson of ${g.name} (${votes} of ${counts.cast} votes).`, link: `/groups/${p.group_id}` }, winner!);
  await notify(c, [winner!], { kind: 'nomination', title: 'You were elected Chairperson', body: `Members elected you Chairperson of ${g.name}. Open the group to accept the seat.`, link: `/groups/${p.group_id}` });
}

/**
 * The elected chair declined (or let the offer lapse): offer the seat to the runner-up, or reopen.
 * Called from the officials code with the seat row already vacated.
 */
export async function chairDeclined(c: pg.PoolClient, groupId: string, declinedBy: string): Promise<string | null> {
  const p = await maybe(c, `select * from proposals where group_id = $1 and kind = 'elect_chair' and status = 'passed' order by decided_at desc limit 1 for update`, [groupId]);
  const offered: string[] = p?.result?.offered ?? [];
  if (!p || !offered.includes(declinedBy)) return null;
  const members = await activeMemberIds(c, groupId);
  const next = (p.result.ranking as { id: string; votes: number }[]).find((r) => r.votes > 0 && !offered.includes(r.id) && members.includes(r.id));
  if (!next) return null;
  await q(c, `update proposals set result = jsonb_set(result, '{offered}', $2::jsonb) where id = $1`, [p.id, JSON.stringify([...offered, next.id])]);
  await q(c, `update official_seats set user_id = $2, status = 'nominated', nominated_at = app_now(), nominated_by = null, accepted_at = null where group_id = $1 and seat = 'chairperson'`, [groupId, next.id]);
  const g = await one(c, `select name from groups where id = $1`, [groupId]);
  await notify(c, [next.id], { kind: 'nomination', title: 'Offered the Chairperson seat', body: `The elected Chair declined. As runner-up you are offered Chairperson of ${g.name}. Open the group to accept or decline.`, link: `/groups/${groupId}` });
  return next.id;
}

/** Scheduler step: move on elections whose nomination window or voting deadline has passed. */
export async function advanceElections(): Promise<number> {
  const due = await q(
    pool,
    `select id from proposals where kind = 'elect_chair' and status = 'open'
        and ((phase = 'nominating' and nominations_close_at <= app_now()) or (phase = 'voting' and closes_at <= app_now()))`,
  );
  for (const { id } of due) await tx(null, (c) => advanceElection(c, id));
  return due.length;
}

async function openElection(c: pg.PoolClient, id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Election not found');
  const p = await maybe(c, `select * from proposals where id = $1 and kind = 'elect_chair'`, [id]);
  if (!p) throw notFound('Election not found');
  await requireMember(c, p.group_id, userId);
  await advanceElection(c, p.id);
  return one(c, `select * from proposals where id = $1 for update`, [p.id]);
}

export default async function electionRoutes(app: FastifyInstance) {
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  // Start: the founder, or any member once the group is older than chair_election_founder_days.
  app.post('/api/groups/:id/elections/chair', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      await c.query(`select pg_advisory_xact_lock(hashtext($1))`, [`election:${groupId}`]);
      if (g.status !== 'pending_officials') throw conflict('GROUP_ACTIVE', 'This group already has its officials. Replace the Chair with a member vote.');
      const seat = await one(c, `select status from official_seats where group_id = $1 and seat = 'chairperson'`, [groupId]);
      if (seat.status !== 'vacant') throw conflict('CHAIR_FILLED', 'The Chairperson seat is already filled or waiting for acceptance.');
      const open = await maybe(c, `select id from proposals where group_id = $1 and kind = 'elect_chair' and status = 'open'`, [groupId]);
      if (open) throw conflict('OPEN_PROPOSAL', 'A chair election is already running.');
      const members = (await activeMemberIds(c, groupId)).length;
      if (members < MIN_MEMBERS_FOR_ELECTION) {
        const more = MIN_MEMBERS_FOR_ELECTION - members;
        throw conflict('NEED_MEMBERS', `Invite at least ${more} more ${more === 1 ? 'person' : 'people'} to start electing a Chair.`);
      }
      const founderDays = await setting(c, 'chair_election_founder_days', 7);
      const old = await one(c, `select app_now() - created_at >= make_interval(days => $2) as ok from groups where id = $1`, [groupId, founderDays]);
      if (g.created_by !== u.id && !old.ok) throw forbidden(`The founder starts the chair election. Any member can start it once the group is ${founderDays} days old.`);
      const hours = await setting(c, 'chair_nomination_hours', 24);
      const p = await one(
        c,
        `insert into proposals (group_id, kind, seat, created_by, phase, nominations_close_at, closes_at)
         values ($1, 'elect_chair', 'chairperson', $2, 'nominating', app_now() + make_interval(hours => $3), app_now() + make_interval(hours => $3))
         returning *`,
        [groupId, u.id, hours],
      );
      await notifyGroup(c, groupId, { kind: 'election', title: 'Chair election started', body: `Nominations for Chairperson of ${g.name} are open for ${hours} hours. Stand, or nominate a member.`, link: `/groups/${groupId}/votes` }, u.id);
      return { election: await electionView(c, p, u.id) };
    });
  });

  app.get('/api/groups/:id/elections/chair', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      const p = await latestElection(c, groupId);
      if (!p) return { election: null };
      await advanceElection(c, p.id);
      return { election: await electionView(c, await one(c, `select * from proposals where id = $1`, [p.id]), u.id) };
    });
  });

  // Stand (yourself) or nominate another member. Nominees must accept to be on the ballot.
  app.post('/api/elections/:id/candidates', { config: kyc }, async (req) => {
    const u = me(req);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    return tx(u.id, async (c) => {
      const p = await openElection(c, (req.params as any).id, u.id);
      if (p.status !== 'open' || p.phase !== 'nominating') throw conflict('NOMINATIONS_CLOSED', 'Nominations for this election have closed.');
      const member = await maybe(c, `select 1 from group_members where group_id = $1 and user_id = $2 and status = 'active'`, [p.group_id, userId]);
      if (!member) throw bad('NOT_MEMBER', 'Candidates must be members of the group.');
      const existing = await maybe(c, `select status from election_candidates where proposal_id = $1 and user_id = $2`, [p.id, userId]);
      const self = userId === u.id;
      if (existing && existing.status !== 'declined') throw conflict('ALREADY_NOMINATED', self ? 'You are already on the list.' : 'That member has already been nominated.');
      await q(
        c,
        `insert into election_candidates (proposal_id, user_id, nominated_by, status, responded_at) values ($1,$2,$3,$4, case when $4 = 'accepted' then app_now() end)
         on conflict (proposal_id, user_id) do update set nominated_by = $3, status = $4, created_at = app_now(), responded_at = excluded.responded_at`,
        [p.id, userId, u.id, self ? 'accepted' : 'nominated'],
      );
      if (!self) {
        const g = await one(c, `select name from groups where id = $1`, [p.group_id]);
        await notify(c, [userId], { kind: 'election', title: 'Nominated for Chairperson', body: `${u.full_name} nominated you for Chairperson of ${g.name}. Accept to appear on the ballot.`, link: `/groups/${p.group_id}/votes` });
      }
      return { election: await electionView(c, p, u.id) };
    });
  });

  app.post('/api/elections/:id/candidates/respond', { config: kyc }, async (req) => {
    const u = me(req);
    const { accept } = parse(z.object({ accept: z.boolean() }), req.body);
    return tx(u.id, async (c) => {
      const p = await openElection(c, (req.params as any).id, u.id);
      if (p.status !== 'open' || p.phase !== 'nominating') throw conflict('NOMINATIONS_CLOSED', 'Nominations for this election have closed.');
      const row = await maybe(c, `select status, nominated_by from election_candidates where proposal_id = $1 and user_id = $2 for update`, [p.id, u.id]);
      if (!row || row.status !== 'nominated') throw conflict('NOT_NOMINATED', 'You do not have a pending nomination in this election.');
      await q(c, `update election_candidates set status = $3, responded_at = app_now() where proposal_id = $1 and user_id = $2`, [p.id, u.id, accept ? 'accepted' : 'declined']);
      await notify(c, [row.nominated_by], { kind: 'election', title: accept ? 'Nomination accepted' : 'Nomination declined', body: `${u.full_name} ${accept ? 'accepted the nomination and is on the ballot' : 'declined the nomination'} for Chairperson.`, link: `/groups/${p.group_id}/votes` });
      return { election: await electionView(c, p, u.id) };
    });
  });

  // One secret ballot per member per round; `candidateId: null` means "No" (single candidate only).
  app.post('/api/elections/:id/vote', { config: kyc }, async (req) => {
    const u = me(req);
    const { candidateId } = parse(z.object({ candidateId: z.string().uuid().nullable() }), req.body);
    return tx(u.id, async (c) => {
      const p = await openElection(c, (req.params as any).id, u.id);
      if (p.status !== 'open') throw conflict('VOTE_CLOSED', 'This election has closed.');
      if (p.phase !== 'voting') throw conflict('NOT_VOTING_YET', 'Voting opens when nominations close.');
      const cands = (await q(c, `select user_id from election_candidates where proposal_id = $1 and status = 'accepted'`, [p.id])).map((r) => r.user_id);
      if (candidateId === null ? cands.length !== 1 : !cands.includes(candidateId)) throw bad('NOT_A_CANDIDATE', 'Choose one of the candidates on the ballot.');
      const existing = await maybe(c, `select 1 from election_ballots where proposal_id = $1 and round = $2 and voter_id = $3`, [p.id, p.round, u.id]);
      if (existing && !(await setting(c, 'chair_election_change_vote', true))) throw conflict('ALREADY_VOTED', 'You have already voted.');
      await q(
        c,
        `insert into election_ballots (proposal_id, round, voter_id, candidate_id) values ($1,$2,$3,$4)
         on conflict (proposal_id, round, voter_id) do update set candidate_id = excluded.candidate_id, updated_at = app_now()`,
        [p.id, p.round, u.id, candidateId],
      );
      await advanceElection(c, p.id);
      return { election: await electionView(c, await one(c, `select * from proposals where id = $1`, [p.id]), u.id) };
    });
  });
}

