import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, pool, q, tx } from '../db.js';
import { availability, kes } from '../ledger.js';
import { bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { SEATS, kesAmount, type Seat } from '../money.js';
import { notify, notifyGroup, sms } from '../notify.js';
import { closeIfDecided, onProposalDecided, tally } from '../proposals.js';
import { maskPhone, newToken, normalisePhone } from '../security.js';
import { MIN_MEMBERS_FOR_ELECTION, chairDeclined, electionView, latestElection } from './elections.js';

const SEAT_LABEL: Record<Seat, string> = { chairperson: 'Chairperson', treasurer: 'Treasurer', secretary: 'Secretary' };

/** BL-023: anyone who isn't an active member gets a 404, never the group's data. */
export async function requireMember(c: pg.PoolClient | pg.Pool, groupId: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) throw notFound('Group not found');
  const g = await maybe(
    c,
    `select g.* from groups g join group_members m on m.group_id = g.id and m.user_id = $2 and m.status = 'active' where g.id = $1`,
    [groupId, userId],
  );
  if (!g) throw notFound('Group not found');
  return g;
}

export async function seatOf(c: pg.PoolClient | pg.Pool, groupId: string, userId: string): Promise<Seat | null> {
  const r = await maybe(c, `select seat from official_seats where group_id = $1 and user_id = $2 and status = 'accepted'`, [groupId, userId]);
  return r?.seat ?? null;
}

export async function requireOfficial(c: pg.PoolClient | pg.Pool, groupId: string, userId: string): Promise<Seat> {
  const s = await seatOf(c, groupId, userId);
  if (!s) throw forbidden('Only the group officials can do this.');
  return s;
}

export async function allSeatsFilled(c: pg.PoolClient | pg.Pool, groupId: string): Promise<boolean> {
  const r = await one(c, `select count(*)::int as n from official_seats where group_id = $1 and status = 'accepted'`, [groupId]);
  return r.n === 3;
}

export async function groupSummary(c: pg.PoolClient | pg.Pool, groupId: string, userId: string) {
  const g = await requireMember(c, groupId, userId);
  const bal = await availability(c as pg.PoolClient, g.wallet_account_id);
  const members = await q(
    c,
    `select u.id, u.full_name, u.phone, m.joined_at, s.seat, s.status as seat_status
       from group_members m join users u on u.id = m.user_id
       left join official_seats s on s.group_id = m.group_id and s.user_id = m.user_id
      where m.group_id = $1 and m.status = 'active' order by m.joined_at`,
    [groupId],
  );
  const seats = await q(
    c,
    `select s.seat, s.status, s.user_id, u.full_name, s.nominated_at, s.accepted_at
       from official_seats s left join users u on u.id = s.user_id where s.group_id = $1
      order by array_position(array['chairperson','treasurer','secretary'], s.seat)`,
    [groupId],
  );
  const pots = await q(
    c,
    `select p.id, p.name, p.target_amount, p.deadline, a.balance from group_pots p join accounts a on a.id = p.account_id where p.group_id = $1 order by p.created_at`,
    [groupId],
  );
  const pending = await one(
    c,
    `select (select count(*)::int from outflow_requests where group_id = $1 and status = 'pending') as requests,
            (select count(*)::int from proposals where group_id = $1 and status = 'open') as proposals`,
    [groupId],
  );
  const rules = await maybe(c, `select annual_rate_bps, method, max_term_months, penalty_monthly_bps from group_loan_rules where group_id = $1`, [groupId]);
  const loansOut = await one(
    c,
    `select coalesce(sum(i.principal_due - i.principal_paid),0)::bigint as outstanding
       from loans l join loan_installments i on i.loan_id = l.id where l.group_id = $1 and l.status = 'active'`,
    [groupId],
  );
  return {
    group: {
      id: g.id, name: g.name, purpose: g.purpose, status: g.status, contribution_amount: g.contribution_amount,
      contribution_frequency: g.contribution_frequency, per_txn_limit: g.per_txn_limit, created_at: g.created_at, activated_at: g.activated_at,
      created_by: g.created_by, due_day: g.due_day,
      account_number: g.account_number, // members only: this view is behind requireMember
    },
    wallet: { ...bal, loans_outstanding: loansOut.outstanding },
    members: members.map((m) => ({ ...m, founder: m.id === g.created_by, phone: m.id === userId ? m.phone : maskPhone(m.phone) })),
    seats,
    pots,
    pending,
    loanRules: rules,
    mySeat: await seatOf(c, groupId, userId),
    allSeatsFilled: seats.every((s) => s.status === 'accepted'),
    formation: await formation(c, g, seats, members.length, userId),
  };
}

/**
 * Where a forming group is (create-group.md stepper):
 * inviting → electing_chair → choosing_officials → active.
 */
async function formation(c: pg.PoolClient | pg.Pool, g: any, seats: any[], memberCount: number, userId: string) {
  const chair = seats.find((s) => s.seat === 'chairperson');
  const election = await latestElection(c, g.id);
  let stage: 'inviting' | 'electing_chair' | 'choosing_officials' | 'active';
  if (g.status === 'active') stage = 'active';
  else if (chair?.status === 'accepted') stage = 'choosing_officials';
  else if (chair?.status === 'nominated' || election?.status === 'open') stage = 'electing_chair';
  else stage = 'inviting';
  const founderDays = Number((await maybe(c, `select value from platform_settings where key = 'chair_election_founder_days'`))?.value ?? 7);
  const oldEnough = (await one(c, `select app_now() - $1::timestamptz >= make_interval(days => $2) as ok`, [g.created_at, founderDays])).ok;
  return {
    stage,
    founderId: g.created_by,
    minMembersForElection: MIN_MEMBERS_FOR_ELECTION,
    membersNeeded: Math.max(0, MIN_MEMBERS_FOR_ELECTION - memberCount),
    canStartElection: stage === 'inviting' && chair?.status === 'vacant' && memberCount >= MIN_MEMBERS_FOR_ELECTION && (g.created_by === userId || oldEnough),
    chairElection: election && (election.status === 'open' || stage !== 'active') ? await electionView(c, election, userId) : null,
  };
}

/** Scheduler step: Treasurer/Secretary (and elected Chair) offers left unanswered expire. */
export async function expireNominations(): Promise<number> {
  const hours = Number((await one(pool, `select value from platform_settings where key = 'official_nomination_hours'`)).value);
  const due = await q(
    pool,
    `select s.group_id, s.seat, s.user_id from official_seats s join groups g on g.id = s.group_id
      where s.status = 'nominated' and s.nominated_at < app_now() - make_interval(hours => $1) and g.status = 'pending_officials'`,
    [hours],
  );
  for (const d of due) {
    await tx(null, async (c) => {
      const seat = await maybe(c, `select * from official_seats where group_id = $1 and seat = $2 and user_id = $3 and status = 'nominated' for update`, [d.group_id, d.seat, d.user_id]);
      if (!seat) return;
      await vacateDeclined(c, d.group_id, d.seat, d.user_id, 'No reply in time');
    });
  }
  return due.length;
}

/** A nominee declined or let the offer lapse: free the seat and tell whoever needs to act next. */
async function vacateDeclined(c: pg.PoolClient, groupId: string, seat: Seat, userId: string, reason: string | null) {
  const g = await one(c, `select name from groups where id = $1`, [groupId]);
  const who = (await one(c, `select full_name from users where id = $1`, [userId])).full_name;
  await q(
    c,
    `update official_seats set user_id = null, status = 'vacant', nominated_at = null, nominated_by = null,
            last_declined_by = $3, last_declined_at = app_now(), last_decline_reason = $4
      where group_id = $1 and seat = $2`,
    [groupId, seat, userId, reason],
  );
  if (seat === 'chairperson') {
    const next = await chairDeclined(c, groupId, userId);
    if (!next) await notifyGroup(c, groupId, { kind: 'election', title: 'Chair seat still open', body: `${who} declined the Chairperson seat of ${g.name}. Start a new chair election from the group screen.`, link: `/groups/${groupId}` });
    return;
  }
  const chair = await maybe(c, `select user_id from official_seats where group_id = $1 and seat = 'chairperson' and status = 'accepted'`, [groupId]);
  if (chair) {
    await notify(c, [chair.user_id], { kind: 'nomination', title: 'Nomination declined', body: `${who} declined the ${SEAT_LABEL[seat]} seat${reason ? `: "${reason}"` : ''}. Nominate someone else.`, link: `/groups/${groupId}` });
  }
}

async function inviteTtlDays(c: pg.PoolClient | pg.Pool): Promise<number> {
  return Number((await one(c, `select value from platform_settings where key = 'invite_ttl_days'`)).value);
}

export default async function groupRoutes(app: FastifyInstance) {
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  // BL-020: new groups start in Pending Officials status.
  app.post('/api/groups', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({
        name: z.string().trim().min(3, 'Group name must be at least 3 characters').max(80),
        purpose: z.string().trim().min(3, 'Say what the group is for').max(300),
        contributionAmount: kesAmount(10, 1_000_000),
        contributionFrequency: z.enum(['weekly', 'monthly']),
        // Day of the month (monthly) or ISO weekday 1 = Monday ... 7 = Sunday (weekly).
        dueDay: z.number().int().min(1).max(31).optional(),
      }),
      req.body,
    );
    if (body.dueDay && body.contributionFrequency === 'weekly' && body.dueDay > 7) throw bad('VALIDATION', 'For weekly groups the due day is a weekday from 1 (Monday) to 7 (Sunday).');
    // The creator is the founder: a member with no seat. Members elect the Chair (create-group.md).
    const id = await tx(u.id, async (c) => {
      const g = await one(
        c,
        `insert into groups (name, purpose, contribution_amount, contribution_frequency, created_by, due_day) values ($1,$2,$3,$4,$5,$6) returning id`,
        [body.name, body.purpose, body.contributionAmount, body.contributionFrequency, u.id, body.dueDay ?? null],
      );
      const acct = await one(c, `insert into accounts (kind, name, owner_group_id) values ('group_wallet', $1, $2) returning id`, [`${body.name} wallet`, g.id]);
      await q(c, `update groups set wallet_account_id = $2 where id = $1`, [g.id, acct.id]);
      await q(c, `insert into group_members (group_id, user_id) values ($1,$2)`, [g.id, u.id]);
      for (const s of SEATS) await q(c, `insert into official_seats (group_id, seat) values ($1,$2)`, [g.id, s]);
      await q(
        c,
        `insert into group_loan_rules (group_id, annual_rate_bps, method, max_term_months, penalty_monthly_bps, updated_by) values ($1, 1200, 'reducing', 12, 200, $2)`,
        [g.id, u.id],
      );
      return g.id;
    });
    return { id };
  });

  app.get('/api/groups', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groups = await q(
      pool,
      `select g.id, g.name, g.purpose, g.status, g.account_number, a.balance, s.seat as my_seat,
              (select count(*)::int from group_members m2 where m2.group_id = g.id and m2.status = 'active') as member_count,
              (select count(*)::int from outflow_requests r where r.group_id = g.id and r.status = 'pending'
                  and not exists (select 1 from approvals ap where ap.request_id = r.id and ap.user_id = $1)) as awaiting_me
         from group_members m join groups g on g.id = m.group_id join accounts a on a.id = g.wallet_account_id
         left join official_seats s on s.group_id = g.id and s.user_id = $1 and s.status = 'accepted'
        where m.user_id = $1 and m.status = 'active' order by g.created_at`,
      [u.id],
    );
    // BL-022: phone invitations are matched to the number, so they survive registration.
    const invitations = await q(
      pool,
      `select i.id, i.expires_at, g.name as group_name, inv.full_name as invited_by
         from invitations i join groups g on g.id = i.group_id join users inv on inv.id = i.invited_by
        where i.kind = 'phone' and i.phone = $1 and i.status = 'pending' and i.expires_at > app_now()
          and not exists (select 1 from group_members m where m.group_id = i.group_id and m.user_id = $2 and m.status = 'active')
        order by i.created_at desc`,
      [u.phone, u.id],
    );
    return { groups: groups.map((g) => ({ ...g, awaiting_me: g.my_seat ? g.awaiting_me : 0 })), invitations };
  });

  app.get('/api/groups/:id', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    return groupSummary(pool, (req.params as any).id, u.id);
  });

  // ---------- Invitations (BL-021, BL-022, BL-023) ----------
  app.post('/api/groups/:id/invitations', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ phone: z.string().optional() }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      if (g.status === 'active' && !(await seatOf(c, groupId, u.id))) throw forbidden('Once the group is active, only officials can invite new members.');
      const ttl = await inviteTtlDays(c);
      let phone: string | null = null;
      if (body.phone) {
        phone = normalisePhone(body.phone);
        if (!phone) throw bad('VALIDATION', 'Enter a Kenyan mobile number, e.g. 0712 345 678');
        const already = await maybe(c, `select 1 from group_members m join users u on u.id = m.user_id where m.group_id = $1 and u.phone = $2 and m.status = 'active'`, [groupId, phone]);
        if (already) throw conflict('ALREADY_MEMBER', 'That person is already a member.');
        await q(c, `update invitations set status = 'revoked' where group_id = $1 and phone = $2 and status = 'pending'`, [groupId, phone]);
      }
      const token = newToken().slice(0, 16);
      const inv = await one(
        c,
        `insert into invitations (group_id, invited_by, kind, phone, token, expires_at)
         values ($1,$2,$3,$4,$5, app_now() + make_interval(days => $6)) returning id, token, expires_at, kind`,
        [groupId, u.id, phone ? 'phone' : 'link', phone, token, ttl],
      );
      if (phone) {
        const invitee = await maybe(c, `select id from users where phone = $1`, [phone]);
        await sms(c, phone, `${u.full_name} invited you to join "${g.name}" on WalletPro. Open the app to accept, or sign up with this number. Expires in ${ttl} days.`, invitee?.id ?? null);
        if (invitee) await notify(c, [invitee.id], { kind: 'invitation', title: `Invitation to ${g.name}`, body: `${u.full_name} invited you to join.`, link: '/groups' });
      }
      return { invitation: inv };
    });
  });

  app.get('/api/groups/:id/invitations', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    await requireMember(pool, groupId, u.id);
    const items = await q(
      pool,
      `select i.id, i.kind, i.phone, i.token, i.created_at, i.expires_at, u.full_name as invited_by,
              case when i.status = 'pending' and i.expires_at <= app_now() then 'expired' else i.status end as status
         from invitations i join users u on u.id = i.invited_by where i.group_id = $1 order by i.created_at desc`,
      [groupId],
    );
    return { items };
  });

  app.post('/api/invitations/:id/revoke', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    return tx(u.id, async (c) => {
      const inv = await maybe(c, `select * from invitations where id = $1 for update`, [(req.params as any).id]);
      if (!inv) throw notFound('Invitation not found');
      await requireMember(c, inv.group_id, u.id);
      if (inv.invited_by !== u.id && !(await seatOf(c, inv.group_id, u.id))) throw forbidden('Only the person who sent it or an official can revoke an invitation.');
      if (inv.status !== 'pending') throw conflict('NOT_PENDING', 'This invitation is no longer pending.');
      await q(c, `update invitations set status = 'revoked', responded_at = app_now(), responded_by = $2 where id = $1`, [inv.id, u.id]);
      return { ok: true };
    });
  });

  /** Find a usable invitation for this user, by id (phone invites) or token (share links). */
  async function findInvitation(c: pg.PoolClient, u: { id: string; phone: string }, ref: { invitationId?: string; token?: string }) {
    const inv = ref.token
      ? await maybe(c, `select i.*, i.expires_at <= app_now() as expired from invitations i where token = $1 for update`, [ref.token])
      : await maybe(c, `select i.*, i.expires_at <= app_now() as expired from invitations i where id = $1 for update`, [ref.invitationId]);
    if (!inv) throw notFound('Invitation not found');
    if (inv.kind === 'phone' && inv.phone !== u.phone) throw notFound('Invitation not found');
    if (inv.status === 'revoked') throw conflict('INVITE_REVOKED', 'This invitation was revoked.');
    if (inv.kind === 'phone' && inv.status !== 'pending') throw conflict('INVITE_USED', 'This invitation has already been answered.');
    if (inv.expired) throw conflict('INVITE_EXPIRED', 'This invitation has expired. Ask the group for a new one.');
    return inv;
  }

  // Limited preview so an invitee knows what they're joining. No member, balance or history data.
  app.get('/api/invitations/preview', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const ref = parse(z.object({ token: z.string().optional(), invitationId: z.string().uuid().optional() }), req.query);
    return tx(u.id, async (c) => {
      const inv = await findInvitation(c, u, ref);
      const g = await one(c, `select g.name, g.purpose, g.contribution_amount, g.contribution_frequency, u.full_name as invited_by from groups g, users u where g.id = $1 and u.id = $2`, [inv.group_id, inv.invited_by]);
      return { invitation: { id: inv.id, expires_at: inv.expires_at }, group: g };
    });
  });

  app.post('/api/invitations/respond', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ token: z.string().optional(), invitationId: z.string().uuid().optional(), accept: z.boolean() }), req.body);
    return tx(u.id, async (c) => {
      const inv = await findInvitation(c, u, body);
      const existing = await maybe(c, `select status from group_members where group_id = $1 and user_id = $2`, [inv.group_id, u.id]);
      if (existing?.status === 'active') throw conflict('ALREADY_MEMBER', 'You are already a member of this group.');
      if (existing?.status === 'removed') throw forbidden('You were removed from this group by a member vote.');
      if (!body.accept) {
        if (inv.kind === 'phone') await q(c, `update invitations set status = 'declined', responded_by = $2, responded_at = app_now() where id = $1`, [inv.id, u.id]);
        return { ok: true };
      }
      if (existing) {
        await q(c, `update group_members set status = 'active', joined_at = app_now(), left_at = null where group_id = $1 and user_id = $2`, [inv.group_id, u.id]);
      } else {
        await q(c, `insert into group_members (group_id, user_id) values ($1,$2)`, [inv.group_id, u.id]);
      }
      if (inv.kind === 'phone') await q(c, `update invitations set status = 'accepted', responded_by = $2, responded_at = app_now() where id = $1`, [inv.id, u.id]);
      await notifyGroup(c, inv.group_id, { kind: 'member_joined', title: 'New member', body: `${u.full_name} joined the group.`, link: `/groups/${inv.group_id}` }, u.id);
      return { groupId: inv.group_id };
    });
  });

  // ---------- Officials (BL-024) ----------
  app.post('/api/groups/:id/officials/nominate', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ seat: z.enum(SEATS), userId: z.string().uuid() }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      if (g.status !== 'pending_officials') throw conflict('USE_PROPOSAL', 'This group is active. Replace officials with a member vote.');
      if (body.seat === 'chairperson') throw conflict('CHAIR_IS_ELECTED', 'Members elect the Chairperson. Start a chair election instead.');
      if ((await seatOf(c, groupId, u.id)) !== 'chairperson') throw forbidden('Only the Chairperson can nominate the Treasurer and Secretary.');
      const nominee = await maybe(c, `select u.full_name from group_members m join users u on u.id = m.user_id where m.group_id = $1 and m.user_id = $2 and m.status = 'active'`, [groupId, body.userId]);
      if (!nominee) throw bad('NOT_MEMBER', 'Officials must be members of the group.');
      const seat = await one(c, `select * from official_seats where group_id = $1 and seat = $2 for update`, [groupId, body.seat]);
      if (seat.status === 'accepted') throw conflict('SEAT_TAKEN', `${SEAT_LABEL[body.seat]} has already accepted.`);
      const other = await maybe(c, `select seat from official_seats where group_id = $1 and user_id = $2 and seat <> $3`, [groupId, body.userId, body.seat]);
      if (other) throw conflict('ONE_SEAT_EACH', `${nominee.full_name} already holds or is nominated for ${SEAT_LABEL[other.seat as Seat]}.`);
      await q(c, `update official_seats set user_id = $3, status = 'nominated', nominated_at = app_now(), nominated_by = $4, accepted_at = null where group_id = $1 and seat = $2`, [groupId, body.seat, body.userId, u.id]);
      const duty = body.seat === 'treasurer' ? 'The Treasurer approves every payout with the Chair and Secretary.' : 'The Secretary approves every payout with the Chair and Treasurer.';
      await notify(c, [body.userId], { kind: 'nomination', title: `Nominated as ${SEAT_LABEL[body.seat]}`, body: `${u.full_name} (Chairperson) nominated you as ${SEAT_LABEL[body.seat]} of ${g.name}. ${duty} Open the group to accept or decline.`, link: `/groups/${groupId}` });
      return { ok: true };
    });
  });

  app.post('/api/groups/:id/officials/respond', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ seat: z.enum(SEATS), accept: z.boolean(), reason: z.string().trim().max(200).optional() }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      const seat = await one(c, `select * from official_seats where group_id = $1 and seat = $2 for update`, [groupId, body.seat]);
      if (seat.user_id !== u.id || seat.status !== 'nominated') throw conflict('NOT_NOMINATED', 'You do not have a pending nomination for this seat.');
      if (!body.accept) {
        await vacateDeclined(c, groupId, body.seat, u.id, body.reason || null);
        return { status: g.status };
      }
      await q(c, `update official_seats set status = 'accepted', accepted_at = app_now() where group_id = $1 and seat = $2`, [groupId, body.seat]);
      let status = g.status;
      if (g.status === 'pending_officials' && (await allSeatsFilled(c, groupId))) {
        // The group becomes Active only when all three seats are accepted.
        await q(c, `update groups set status = 'active', activated_at = app_now() where id = $1`, [groupId]);
        status = 'active';
        await notifyGroup(c, groupId, { kind: 'group_active', title: `${g.name} is active`, body: 'All three officials have accepted. Contributions and payouts are now open.', link: `/groups/${groupId}` });
      }
      return { status };
    });
  });

  // The Chair withdraws a Treasurer or Secretary nomination that hasn't been answered.
  app.post('/api/groups/:id/officials/withdraw', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ seat: z.enum(['treasurer', 'secretary']) }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      if ((await seatOf(c, groupId, u.id)) !== 'chairperson') throw forbidden('Only the Chairperson can withdraw a nomination.');
      const seat = await one(c, `select * from official_seats where group_id = $1 and seat = $2 for update`, [groupId, body.seat]);
      if (seat.status !== 'nominated') throw conflict('NOT_NOMINATED', 'There is no pending nomination for this seat.');
      await q(c, `update official_seats set user_id = null, status = 'vacant', nominated_at = null, nominated_by = null where group_id = $1 and seat = $2`, [groupId, body.seat]);
      await notify(c, [seat.user_id], { kind: 'nomination', title: 'Nomination withdrawn', body: `The Chairperson withdrew your nomination as ${SEAT_LABEL[body.seat as Seat]} of ${g.name}.`, link: `/groups/${groupId}` });
      return { ok: true };
    });
  });

  // ---------- Leave (BL-025) ----------
  app.post('/api/groups/:id/leave', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      const seat = await maybe(c, `select seat from official_seats where group_id = $1 and user_id = $2`, [groupId, u.id]);
      await q(c, `update group_members set status = 'left', left_at = app_now() where group_id = $1 and user_id = $2`, [groupId, u.id]);
      if (seat) {
        // A vacated seat blocks outflows until the group fills it by vote.
        await q(c, `update official_seats set user_id = null, status = 'vacant', nominated_at = null, accepted_at = null where group_id = $1 and seat = $2`, [groupId, seat.seat]);
      }
      // Personal savings live in the member's own account; any unpaid loan stays on record and due.
      const unpaid = await one(c, `select count(*)::int as n from loans where group_id = $1 and borrower_id = $2 and status = 'active'`, [groupId, u.id]);
      await notifyGroup(c, groupId, {
        kind: 'member_left',
        title: 'A member left',
        body: `${u.full_name} left ${g.name}.${seat ? ` The ${SEAT_LABEL[seat.seat as Seat]} seat is now vacant, so payouts are paused until it is filled.` : ''}${unpaid.n ? ' Their unpaid loan remains on record.' : ''}`,
        link: `/groups/${groupId}`,
      });
      return { ok: true, vacatedSeat: seat?.seat ?? null, unpaidLoans: unpaid.n };
    });
  });

  // ---------- Governance (BL-026) ----------
  app.post('/api/groups/:id/proposals', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('remove_member'), subjectUserId: z.string().uuid() }),
        z.object({ kind: z.literal('replace_official'), seat: z.enum(SEATS), replacementUserId: z.string().uuid() }),
      ]),
      req.body,
    );
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      const ttl = Number((await one(c, `select value from platform_settings where key = 'vote_ttl_hours'`)).value);
      let subject: string | null = null;
      let text = '';
      if (body.kind === 'remove_member') {
        if (body.subjectUserId === u.id) throw bad('SELF', 'Use "Leave group" to leave.');
        const m = await maybe(c, `select u.full_name from group_members m join users u on u.id = m.user_id where m.group_id = $1 and m.user_id = $2 and m.status = 'active'`, [groupId, body.subjectUserId]);
        if (!m) throw bad('NOT_MEMBER', 'That person is not an active member.');
        subject = body.subjectUserId;
        text = `Remove ${m.full_name} from the group`;
      } else {
        if (g.status === 'pending_officials') throw conflict('GROUP_FORMING', 'This group is still choosing its officials. Use the chair election and nominations instead.');
        const m = await maybe(c, `select u.full_name from group_members m join users u on u.id = m.user_id where m.group_id = $1 and m.user_id = $2 and m.status = 'active'`, [groupId, body.replacementUserId]);
        if (!m) throw bad('NOT_MEMBER', 'The replacement must be an active member.');
        const holds = await maybe(c, `select seat from official_seats where group_id = $1 and user_id = $2 and seat <> $3`, [groupId, body.replacementUserId, body.seat]);
        if (holds) throw conflict('ONE_SEAT_EACH', `${m.full_name} already holds another seat.`);
        const cur = await one(c, `select user_id from official_seats where group_id = $1 and seat = $2`, [groupId, body.seat]);
        subject = cur.user_id;
        text = `Make ${m.full_name} the ${SEAT_LABEL[body.seat]}`;
      }
      const dup = await maybe(c, `select id from proposals where group_id = $1 and status = 'open' and kind = $2 and coalesce(subject_user_id::text,'') = coalesce($3::text,'') and coalesce(seat,'') = coalesce($4,'')`, [groupId, body.kind, subject, (body as any).seat ?? null]);
      if (dup) throw conflict('OPEN_PROPOSAL', 'There is already an open vote on this.');
      const p = await one(
        c,
        `insert into proposals (group_id, kind, subject_user_id, seat, replacement_user_id, created_by, closes_at)
         values ($1,$2,$3,$4,$5,$6, app_now() + make_interval(hours => $7)) returning id`,
        [groupId, body.kind, subject, (body as any).seat ?? null, (body as any).replacementUserId ?? null, u.id, ttl],
      );
      await notifyGroup(c, groupId, { kind: 'proposal', title: 'New vote', body: `${text}. Voting closes in ${ttl} hours.`, link: `/groups/${groupId}/votes` });
      void g;
      return { id: p.id };
    });
  });

  app.get('/api/groups/:id/proposals', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    await requireMember(pool, groupId, u.id);
    const rows = await q(
      pool,
      `select p.*, s.full_name as subject_name, r.full_name as replacement_name, c.full_name as created_by_name,
              (select in_favour from votes v where v.proposal_id = p.id and v.user_id = $2) as my_vote,
              l.principal as loan_principal, l.term_months as loan_term, l.purpose as loan_purpose, b.full_name as borrower_name
         from proposals p
         left join users s on s.id = p.subject_user_id left join users r on r.id = p.replacement_user_id
         join users c on c.id = p.created_by
         left join loans l on l.id = p.loan_id left join users b on b.id = l.borrower_id
        where p.group_id = $1 order by p.created_at desc limit 50`,
      [groupId, u.id],
    );
    const items = [];
    for (const p of rows) {
      if (p.kind === 'elect_chair') items.push({ ...p, my_vote: undefined, tally: null, election: await electionView(pool, p, u.id) });
      else items.push({ ...p, tally: p.status === 'open' ? await tally(pool, p, false) : p.result });
    }
    return { items };
  });

  app.post('/api/proposals/:id/vote', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ inFavour: z.boolean() }), req.body);
    return tx(u.id, async (c) => {
      const p = await maybe(c, `select *, closes_at <= app_now() as closed from proposals where id = $1`, [(req.params as any).id]);
      if (!p) throw notFound('Vote not found');
      await requireMember(c, p.group_id, u.id);
      if (p.kind === 'elect_chair') throw conflict('USE_BALLOT', 'Vote for a candidate on the chair election ballot.');
      if (p.status !== 'open' || p.closed) throw conflict('VOTE_CLOSED', 'This vote has closed.');
      if (p.kind !== 'replace_official' && p.subject_user_id === u.id) throw forbidden('You cannot vote on a proposal about yourself.');
      const l = p.loan_id ? await one(c, `select borrower_id from loans where id = $1`, [p.loan_id]) : null;
      if (l && l.borrower_id === u.id) throw forbidden('You cannot vote on your own loan.');
      await q(c, `insert into votes (proposal_id, user_id, in_favour) values ($1,$2,$3)`, [p.id, u.id, body.inFavour]).catch((e) => {
        if (e.code === '23505') throw conflict('ALREADY_VOTED', 'You have already voted.');
        throw e;
      });
      const t = await closeIfDecided(c, p.id);
      const after = await one(c, `select status from proposals where id = $1`, [p.id]);
      return { status: after.status, tally: t };
    });
  });
}

// Effects of governance votes.
onProposalDecided('remove_member', async (c, p, passed) => {
  const name = (await one(c, `select full_name from users where id = $1`, [p.subject_user_id])).full_name;
  if (passed) {
    await q(c, `update group_members set status = 'removed', left_at = app_now() where group_id = $1 and user_id = $2`, [p.group_id, p.subject_user_id]);
    const seat = await maybe(c, `select seat from official_seats where group_id = $1 and user_id = $2`, [p.group_id, p.subject_user_id]);
    if (seat) await q(c, `update official_seats set user_id = null, status = 'vacant', nominated_at = null, accepted_at = null where group_id = $1 and seat = $2`, [p.group_id, seat.seat]);
    await notify(c, [p.subject_user_id], { kind: 'proposal', title: 'Removed from group', body: 'Members voted to remove you from the group. Your personal savings are not affected.' });
  }
  await notifyGroup(c, p.group_id, { kind: 'proposal', title: passed ? 'Vote passed' : 'Vote failed', body: passed ? `${name} was removed from the group.` : `The vote to remove ${name} did not pass.`, link: `/groups/${p.group_id}/votes` });
});

onProposalDecided('replace_official', async (c, p, passed) => {
  const name = (await one(c, `select full_name from users where id = $1`, [p.replacement_user_id])).full_name;
  if (passed) {
    await q(c, `update official_seats set user_id = $3, status = 'nominated', nominated_at = app_now(), accepted_at = null where group_id = $1 and seat = $2`, [p.group_id, p.seat, p.replacement_user_id]);
    await notify(c, [p.replacement_user_id], { kind: 'nomination', title: `Voted in as ${SEAT_LABEL[p.seat as Seat]}`, body: 'Members voted for you. Open the group to accept the seat.', link: `/groups/${p.group_id}` });
  }
  await notifyGroup(c, p.group_id, { kind: 'proposal', title: passed ? 'Vote passed' : 'Vote failed', body: passed ? `${name} was voted in as ${SEAT_LABEL[p.seat as Seat]} and needs to accept.` : `The vote to make ${name} ${SEAT_LABEL[p.seat as Seat]} did not pass.`, link: `/groups/${p.group_id}/votes` });
});

export { kes };
