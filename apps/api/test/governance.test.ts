import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, call, ok, one, pool, q, setup, teardown, user, type TestUser } from './helpers.js';
import { runJobs } from '../src/jobs.js';

/**
 * Owner request, 12 Dec, part B: forming a group (docs/design/screens/create-group.md).
 * The creator is the founder, members elect the Chair, the Chair nominates the Treasurer and
 * Secretary, and the group is active only when all three have accepted. Checks C1–C6.
 */
before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function group(memberCount: number) {
  const founder = await user({ name: 'Founder' });
  const { id } = await ok(founder, 'POST', '/api/groups', { name: 'Umoja', purpose: 'Saving together', contributionAmount: 500, contributionFrequency: 'monthly', dueDay: 5 });
  const members: TestUser[] = [];
  for (let i = 1; i < memberCount; i++) {
    const m = await user({ name: `Member ${i}` });
    const inv = await ok(founder, 'POST', `/api/groups/${id}/invitations`, { phone: m.phone });
    await ok(m, 'POST', '/api/invitations/respond', { invitationId: inv.invitation.id, accept: true });
    members.push(m);
  }
  return { id, founder, members, all: [founder, ...members] };
}

const view = async (u: TestUser, id: string) => ok(u, 'GET', `/api/groups/${id}`);
const startElection = async (u: TestUser, id: string) => (await ok(u, 'POST', `/api/groups/${id}/elections/chair`)).election;

/** Start an election, put the given members on the ballot, and open voting. */
async function toVoting(g: Awaited<ReturnType<typeof group>>, candidates: TestUser[]) {
  const e = await startElection(g.founder, g.id);
  for (const c of candidates) await ok(c, 'POST', `/api/elections/${e.proposalId}/candidates`, { userId: c.id });
  await advance(25);
  const now = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
  assert.equal(now.phase, 'voting');
  return now.proposalId as string;
}
const vote = (u: TestUser, pid: string, candidateId: string | null) => call(u, 'POST', `/api/elections/${pid}/vote`, { candidateId });

describe('C1 the creator is the founder, not an official', () => {
  test('a new group has no officials; the creator is marked founder; three members are needed to elect', async () => {
    const g = await group(2);
    const v = await view(g.founder, g.id);
    assert.equal(v.group.status, 'pending_officials');
    assert.equal(v.group.due_day, 5);
    assert.ok(v.seats.every((s: any) => s.status === 'vacant'));
    assert.equal(v.members.find((m: any) => m.id === g.founder.id).founder, true);
    assert.equal(v.mySeat, null);
    assert.equal(v.formation.stage, 'inviting');
    assert.equal(v.formation.membersNeeded, 1);
    assert.equal(v.formation.canStartElection, false);
    const r = await call(g.founder, 'POST', `/api/groups/${g.id}/elections/chair`);
    assert.equal(r.body.error.code, 'NEED_MEMBERS');
    assert.match(r.body.error.message, /at least 1 more person/);
  });

  test('the founder cannot nominate anyone, including themselves, as Chair', async () => {
    const g = await group(3);
    const r = await call(g.founder, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'chairperson', userId: g.founder.id });
    assert.equal(r.body.error.code, 'CHAIR_IS_ELECTED');
    assert.equal((await call(g.founder, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: g.members[0].id })).status, 403);
  });

  test('only the founder starts the election, until the group is 7 days old; then any member can', async () => {
    const g = await group(3);
    assert.equal((await call(g.members[0], 'POST', `/api/groups/${g.id}/elections/chair`)).status, 403);
    assert.equal((await view(g.founder, g.id)).formation.canStartElection, true);
    await advance(7 * 24 + 1);
    assert.equal((await view(g.members[0], g.id)).formation.canStartElection, true);
    const e = await startElection(g.members[0], g.id);
    assert.equal(e.phase, 'nominating');
    assert.equal((await call(g.founder, 'POST', `/api/groups/${g.id}/elections/chair`)).body.error.code, 'OPEN_PROPOSAL');
    assert.equal((await view(g.founder, g.id)).formation.stage, 'electing_chair');
  });
});

describe('C2 nominations', () => {
  test('members stand or nominate others; nominees appear only after accepting; voting waits for the window', async () => {
    const g = await group(4);
    const [a, b, c] = g.members;
    const e = await startElection(g.founder, g.id);
    await ok(a, 'POST', `/api/elections/${e.proposalId}/candidates`, { userId: a.id }); // stands
    let now = (await ok(b, 'POST', `/api/elections/${e.proposalId}/candidates`, { userId: c.id })).election; // nominates c
    assert.deepEqual(now.candidates.map((x: any) => x.id), [a.id], 'c is not on the ballot until they accept');
    assert.equal(now.candidates[0].standing, true);
    const cv = (await ok(c, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.ok(cv.myPendingNomination);
    now = (await ok(c, 'POST', `/api/elections/${e.proposalId}/candidates/respond`, { accept: true })).election;
    assert.deepEqual(now.candidates.map((x: any) => [x.id, x.standing, x.nominated_by_name]), [[a.id, true, null], [c.id, false, b.name]]);
    assert.equal((await vote(a, e.proposalId, a.id)).body.error.code, 'NOT_VOTING_YET');
    assert.equal((await call(g.founder, 'POST', `/api/elections/${e.proposalId}/candidates`, { userId: a.id })).body.error.code, 'ALREADY_NOMINATED');
  });

  test('with no one standing when the window closes, nominations reopen and members are told', async () => {
    const g = await group(3);
    const e = await startElection(g.founder, g.id);
    await advance(25);
    await runJobs();
    const now = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.equal(now.phase, 'nominating');
    assert.ok(new Date(now.nominationsCloseAt) > new Date(e.nominationsCloseAt));
    const note = await one(pool, `select count(*)::int as n from notifications where user_id = $1 and title = 'No one is standing for Chair yet'`, [g.members[0].id]);
    assert.equal(note.n, 1);
  });
});

describe('C3 secret ballot', () => {
  test('one vote each, changeable until it closes; counts and turnout only, never who voted for whom', async () => {
    const g = await group(5);
    const [a, b] = g.members;
    const pid = await toVoting(g, [a, b]);
    await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id });
    let now = (await ok(a, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id })).election; // candidates vote too
    assert.equal(now.tally.cast, 2);
    assert.equal(now.myVote, a.id);
    // Changing a vote replaces it.
    now = (await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: b.id })).election;
    assert.equal(now.tally.cast, 2);
    assert.deepEqual(now.candidates.map((x: any) => x.votes), [null, null], 'running counts stay hidden while the election is open');
    // Nothing in the response names a voter.
    const json = JSON.stringify(await ok(b, 'GET', `/api/groups/${g.id}/elections/chair`));
    assert.ok(!json.includes(g.founder.id), 'the founder voted, but is not named');
    // In the Votes list the row says who started the election, but its ballot data names no voter.
    const item = (await ok(b, 'GET', `/api/groups/${g.id}/proposals`)).items.find((i: any) => i.id === pid);
    assert.equal(item.kind, 'elect_chair');
    assert.ok(!JSON.stringify(item.election).includes(g.founder.id));
    assert.equal((await vote(g.members[2], pid, g.members[3].id)).body.error.code, 'NOT_A_CANDIDATE');
    assert.equal((await call(a, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true })).body.error.code, 'USE_BALLOT');
  });

  test('vote changes can be switched off (owner decision)', async () => {
    await q(pool, `update platform_settings set value = 'false' where key = 'chair_election_change_vote'`);
    try {
      const g = await group(4);
      const pid = await toVoting(g, [g.members[0], g.members[1]]);
      await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: g.members[0].id });
      assert.equal((await vote(g.founder, pid, g.members[1].id)).body.error.code, 'ALREADY_VOTED');
    } finally {
      await q(pool, `update platform_settings set value = 'true' where key = 'chair_election_change_vote'`);
    }
  });
});

describe('C4 results', () => {
  test('most votes with quorum wins; it closes early once everyone has voted; the winner must accept', async () => {
    const g = await group(4);
    const [a, b, c] = g.members;
    const pid = await toVoting(g, [a, b]);
    for (const [u, cand] of [[g.founder, a], [a, a], [b, b]] as const) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: cand.id });
    let now = (await ok(c, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id })).election;
    assert.equal(now.status, 'passed', 'all 4 voted: decided at once');
    assert.equal(now.result.winner, a.id);
    const v = await view(a, g.id);
    assert.equal(v.seats.find((s: any) => s.seat === 'chairperson').status, 'nominated');
    assert.equal(v.formation.stage, 'electing_chair');
    const note = await one(pool, `select body from notifications where user_id = $1 and title = 'Chairperson elected'`, [b.id]);
    assert.match(note.body, /was elected Chairperson of Umoja \(3 of 4 votes\)/);
    await ok(a, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'chairperson', accept: true });
    assert.equal((await view(a, g.id)).formation.stage, 'choosing_officials');
    void now;
  });

  test('without quorum the election fails and can be restarted', async () => {
    const g = await group(5);
    const pid = await toVoting(g, [g.members[0], g.members[1]]);
    await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: g.members[0].id });
    await advance(73);
    await runJobs();
    const e = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.equal(e.status, 'failed');
    assert.equal(e.result.reason, 'no_quorum');
    assert.equal((await view(g.founder, g.id)).formation.canStartElection, true);
    assert.equal((await startElection(g.founder, g.id)).phase, 'nominating');
  });

  test('a tie goes to a runoff between the tied candidates; a second tie fails the election', async () => {
    const g = await group(5);
    const [a, b, c, d] = g.members;
    const pid = await toVoting(g, [a, b, c]);
    await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id });
    await ok(a, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id });
    await ok(b, 'POST', `/api/elections/${pid}/vote`, { candidateId: b.id });
    await ok(c, 'POST', `/api/elections/${pid}/vote`, { candidateId: b.id });
    let now = (await ok(d, 'POST', `/api/elections/${pid}/vote`, { candidateId: c.id })).election;
    assert.equal(now.status, 'open');
    assert.equal(now.round, 2);
    assert.deepEqual(now.candidates.map((x: any) => x.id).sort(), [a.id, b.id].sort(), 'c is out of the runoff');
    assert.equal(now.tally.cast, 0, 'everyone votes again');
    assert.equal((await vote(d, pid, c.id)).body.error.code, 'NOT_A_CANDIDATE');
    for (const [u, cand] of [[g.founder, a], [a, a], [b, b], [c, b]] as const) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: cand.id });
    await advance(25);
    await runJobs();
    now = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.equal(now.status, 'failed');
    assert.equal(now.result.reason, 'tie');
  });

  test('a single candidate faces a yes/no vote', async () => {
    const g = await group(3);
    const [a, b] = g.members;
    const pid = await toVoting(g, [a]);
    await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: null });
    await ok(b, 'POST', `/api/elections/${pid}/vote`, { candidateId: null });
    const now = (await ok(a, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id })).election;
    assert.equal(now.status, 'failed');
    assert.equal(now.result.reason, 'rejected');
  });

  test('if the winner declines, the runner-up is offered the seat; if they decline too, the seat reopens', async () => {
    const g = await group(5);
    const [a, b, c] = g.members;
    const pid = await toVoting(g, [a, b, c]);
    for (const [u, cand] of [[g.founder, a], [a, a], [b, b], [c, a], [g.members[3], b]] as const) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: cand.id });
    await ok(a, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'chairperson', accept: false });
    let seat = (await view(b, g.id)).seats.find((s: any) => s.seat === 'chairperson');
    assert.deepEqual([seat.user_id, seat.status], [b.id, 'nominated'], 'runner-up offered');
    await ok(b, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'chairperson', accept: false });
    seat = (await view(b, g.id)).seats.find((s: any) => s.seat === 'chairperson');
    assert.equal(seat.status, 'vacant', 'c had no votes, so no further offer');
    assert.equal((await view(g.founder, g.id)).formation.canStartElection, true);
  });
});

describe('C5 Treasurer and Secretary', () => {
  async function withChair() {
    const g = await group(5);
    const [chair] = g.members;
    const pid = await toVoting(g, [chair]);
    for (const u of g.all) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: chair.id });
    await ok(chair, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'chairperson', accept: true });
    return { ...g, chair };
  }

  test('only the Chair nominates; nominees accept or decline with a reason; the Chair can nominate again or withdraw', async () => {
    const g = await withChair();
    const [, t, s, other] = g.members;
    assert.equal((await call(g.founder, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: t.id })).status, 403, 'the founder has no official powers');
    assert.equal((await call(g.chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: g.chair.id })).body.error.code, 'ONE_SEAT_EACH');
    await ok(g.chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: t.id });
    const invite = await one(pool, `select body from notifications where user_id = $1 and title = 'Nominated as Treasurer'`, [t.id]);
    assert.match(invite.body, /\(Chairperson\) nominated you as Treasurer of Umoja\. The Treasurer approves every payout/);
    await ok(t, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'treasurer', accept: false, reason: 'Travelling for 3 months' });
    const seat = (await view(g.chair, g.id)).seats.find((x: any) => x.seat === 'treasurer');
    assert.equal(seat.status, 'vacant');
    const declined = await one(pool, `select last_declined_by, last_decline_reason from official_seats where group_id = $1 and seat = 'treasurer'`, [g.id]);
    assert.deepEqual([declined.last_declined_by, declined.last_decline_reason], [t.id, 'Travelling for 3 months']);
    const told = await one(pool, `select body from notifications where user_id = $1 and title = 'Nomination declined'`, [g.chair.id]);
    assert.match(told.body, /Travelling for 3 months/);

    await ok(g.chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: other.id });
    await ok(g.chair, 'POST', `/api/groups/${g.id}/officials/withdraw`, { seat: 'treasurer' });
    assert.equal((await call(other, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'treasurer', accept: true })).body.error.code, 'NOT_NOMINATED');
    void s;
  });

  test('an unanswered nomination expires after 72 hours and the Chair is told', async () => {
    const g = await withChair();
    await ok(g.chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'secretary', userId: g.members[1].id });
    await advance(73);
    await runJobs();
    assert.equal((await view(g.chair, g.id)).seats.find((x: any) => x.seat === 'secretary').status, 'vacant');
    const told = await one(pool, `select body from notifications where user_id = $1 and title = 'Nomination declined' order by created_at desc limit 1`, [g.chair.id]);
    assert.match(told.body, /No reply in time/);
  });
});

describe('C6 activation', () => {
  test('money is blocked until all three seats accept; then the group is active and everyone is told', async () => {
    const g = await group(4);
    const [chair, t, s] = g.members;
    const pid = await toVoting(g, [chair]);
    for (const u of g.all) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: chair.id });
    await ok(chair, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'chairperson', accept: true });
    await ok(chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'treasurer', userId: t.id });
    await ok(chair, 'POST', `/api/groups/${g.id}/officials/nominate`, { seat: 'secretary', userId: s.id });
    await ok(t, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'treasurer', accept: true });
    const blocked = await call(g.founder, 'POST', `/api/groups/${g.id}/contributions`, { amount: 500 });
    assert.equal(blocked.body.error.code, 'GROUP_NOT_ACTIVE');
    const r = await ok(s, 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'secretary', accept: true });
    assert.equal(r.status, 'active');
    const v = await view(g.founder, g.id);
    assert.equal(v.formation.stage, 'active');
    assert.equal(v.formation.chairElection, null);
    assert.equal((await call(g.founder, 'POST', `/api/groups/${g.id}/contributions`, { amount: 500 })).status, 200);
    // Later changes of officials use the existing member vote.
    assert.equal((await call(g.founder, 'POST', `/api/groups/${g.id}/elections/chair`)).body.error.code, 'GROUP_ACTIVE');
  });

  test('while forming, officials cannot be put in by a replace_official vote', async () => {
    const g = await group(3);
    const r = await call(g.founder, 'POST', `/api/groups/${g.id}/proposals`, { kind: 'replace_official', seat: 'chairperson', replacementUserId: g.founder.id });
    assert.equal(r.body.error.code, 'GROUP_FORMING');
  });
});

describe('demo data', () => {
  test('Jamii Investment Club is electing its Chair: Brian is the founder with no seat and can vote', async () => {
    const { seed } = await import('../src/seed.js');
    await seed();
    const login = await call(null, 'POST', '/api/auth/login', { identifier: '0700000004', passcode: '1357' });
    assert.equal(login.status, 200);
    const brian: TestUser = { id: '', phone: '+254700000004', name: 'Brian', cookie: String(login.headers['set-cookie']).split(';')[0] };
    const jamii = (await ok(brian, 'GET', '/api/groups')).groups.find((x: any) => x.name === 'Jamii Investment Club');
    const v = await view(brian, jamii.id);
    assert.equal(v.formation.stage, 'electing_chair');
    assert.equal(v.mySeat, null);
    assert.equal(v.members.find((m: any) => m.founder).full_name, 'Brian Mwangi');
    const e = v.formation.chairElection;
    assert.equal(e.phase, 'voting');
    assert.deepEqual(e.candidates.map((c: any) => c.full_name).sort(), ['Grace Njeri', 'Otieno Ochieng']);
    assert.equal(e.tally.cast, 1);
    const grace = e.candidates.find((c: any) => c.full_name === 'Grace Njeri');
    const after = (await ok(brian, 'POST', `/api/elections/${e.proposalId}/vote`, { candidateId: grace.id })).election;
    assert.equal(after.tally.cast, 2);
    // Umoja keeps its officials (existing groups are not migrated).
    const umoja = (await ok(brian, 'GET', '/api/groups')).groups.find((x: any) => x.name === 'Umoja Women Chama');
    assert.equal((await view(brian, umoja.id)).formation.stage, 'active');
  });
});


describe('the ballot stays secret while the election is open (SCRUM-103)', () => {
  /** Every election view a member can get while it is open. */
  async function views(u: TestUser, g: Awaited<ReturnType<typeof group>>, pid: string) {
    const direct = (await ok(u, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    const inGroup = (await view(u, g.id)).formation.chairElection;
    const inVotes = (await ok(u, 'GET', `/api/groups/${g.id}/proposals`)).items.find((i: any) => i.id === pid).election;
    return { direct, inGroup, inVotes };
  }

  test('with votes cast and the election open, no response shows per-candidate counts or the No count, only turnout', async () => {
    const g = await group(3); // the smallest group: one vote reveals how that person voted
    const [a, b] = g.members;
    const pid = await toVoting(g, [a, b]);
    await ok(b, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id });
    for (const [where, e] of Object.entries(await views(g.founder, g, pid))) {
      assert.equal(e.status, 'open', where);
      assert.deepEqual(e.candidates.map((c: any) => c.votes), [null, null], `${where}: per-candidate counts`);
      assert.equal(e.tally.no, null, `${where}: the No count`);
      assert.equal(e.tally.cast, 1, `${where}: turnout is public`);
      assert.equal(e.tally.eligible, 3);
      assert.ok(e.tally.quorumNeeded >= 1);
      assert.equal(e.result, null);
    }
    // You still see your own choice.
    assert.equal((await views(b, g, pid)).direct.myVote, a.id);
    assert.equal((await views(g.founder, g, pid)).direct.myVote, null);
  });

  test('after the election closes, the counts and the result are shown', async () => {
    const g = await group(3);
    const [a, b] = g.members;
    const pid = await toVoting(g, [a, b]);
    for (const [u, cand] of [[g.founder, a], [a, a], [b, b]] as const) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: cand.id });
    const e = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.equal(e.status, 'passed');
    assert.deepEqual(e.candidates.map((c: any) => [c.id, c.votes]), [[a.id, 2], [b.id, 1]]);
    assert.equal(e.result.winner, a.id);
    assert.equal(e.tally.no, 0);
  });

  test('a runoff round is secret too, and a single candidate\'s No votes stay hidden until the end', async () => {
    const g = await group(5);
    const [a, b, c, d] = g.members;
    const pid = await toVoting(g, [a, b, c]);
    for (const [u, cand] of [[g.founder, a], [a, a], [b, b], [c, b]] as const) await ok(u, 'POST', `/api/elections/${pid}/vote`, { candidateId: cand.id });
    await ok(d, 'POST', `/api/elections/${pid}/vote`, { candidateId: c.id }); // 2-2-1: tie between a and b
    let e = (await ok(g.founder, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.equal([e.status, e.round].join(), 'open,2');
    await ok(g.founder, 'POST', `/api/elections/${pid}/vote`, { candidateId: a.id });
    e = (await ok(d, 'GET', `/api/groups/${g.id}/elections/chair`)).election;
    assert.deepEqual(e.candidates.map((x: any) => x.votes), [null, null], 'round 2 counts are hidden');
    assert.equal(e.tally.no, null);
    assert.equal(e.tally.cast, 1);

    const g2 = await group(3);
    const pid2 = await toVoting(g2, [g2.members[0]]);
    await ok(g2.founder, 'POST', `/api/elections/${pid2}/vote`, { candidateId: null });
    const open = (await ok(g2.members[1], 'GET', `/api/groups/${g2.id}/elections/chair`)).election;
    assert.equal(open.tally.no, null, 'the No count is hidden while open');
    assert.equal(open.candidates[0].votes, null);
    await ok(g2.members[0], 'POST', `/api/elections/${pid2}/vote`, { candidateId: g2.members[0].id });
    await ok(g2.members[1], 'POST', `/api/elections/${pid2}/vote`, { candidateId: null });
    const closed = (await ok(g2.founder, 'GET', `/api/groups/${g2.id}/elections/chair`)).election;
    assert.equal(closed.status, 'failed');
    assert.equal(closed.tally.no, 2);
  });
});
