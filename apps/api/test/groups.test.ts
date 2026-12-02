import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, contribute, ok, one, pool, setup, teardown, user } from './helpers.js';

before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

describe('BL-020..024 groups', () => {
  test('a new group starts in Pending Officials and becomes Active only when all three seats accept', async () => {
    const chair = await user();
    const t = await user();
    const s = await user();
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Upendo', purpose: 'Saving', contributionAmount: 500, contributionFrequency: 'weekly' });
    assert.equal((await ok(chair, 'GET', `/api/groups/${id}`)).group.status, 'pending_officials');
    for (const m of [t, s]) {
      const inv = await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: m.phone });
      await ok(m, 'POST', '/api/invitations/respond', { invitationId: inv.invitation.id, accept: true });
    }
    await ok(chair, 'POST', `/api/groups/${id}/officials/nominate`, { seat: 'chairperson', userId: chair.id });
    await ok(chair, 'POST', `/api/groups/${id}/officials/respond`, { seat: 'chairperson', accept: true });
    await ok(chair, 'POST', `/api/groups/${id}/officials/nominate`, { seat: 'treasurer', userId: t.id });
    await ok(t, 'POST', `/api/groups/${id}/officials/respond`, { seat: 'treasurer', accept: true });
    await ok(chair, 'POST', `/api/groups/${id}/officials/nominate`, { seat: 'secretary', userId: s.id });
    assert.equal((await ok(chair, 'GET', `/api/groups/${id}`)).group.status, 'pending_officials');
    const r = await ok(s, 'POST', `/api/groups/${id}/officials/respond`, { seat: 'secretary', accept: true });
    assert.equal(r.status, 'active');
  });

  test('one person cannot hold two seats', async () => {
    const chair = await user();
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Solo', purpose: 'Saving', contributionAmount: 500, contributionFrequency: 'weekly' });
    await ok(chair, 'POST', `/api/groups/${id}/officials/nominate`, { seat: 'chairperson', userId: chair.id });
    assert.equal((await call(chair, 'POST', `/api/groups/${id}/officials/nominate`, { seat: 'treasurer', userId: chair.id })).status, 409);
  });

  test('BL-021 invitations expire after 7 days and can be revoked', async () => {
    const chair = await user();
    const a = await user();
    const b = await user();
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Expiry', purpose: 'Saving', contributionAmount: 500, contributionFrequency: 'weekly' });
    const inv = await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: a.phone });
    await ok(chair, 'POST', `/api/invitations/${inv.invitation.id}/revoke`);
    assert.equal((await call(a, 'POST', '/api/invitations/respond', { invitationId: inv.invitation.id, accept: true })).body.error.code, 'INVITE_REVOKED');
    const inv2 = await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: b.phone });
    await advance(7 * 24 + 1);
    assert.equal((await call(b, 'POST', '/api/invitations/respond', { invitationId: inv2.invitation.id, accept: true })).body.error.code, 'INVITE_EXPIRED');
  });

  test('BL-022 an invitation to an unregistered number is still there after registration', async () => {
    const chair = await user();
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Later', purpose: 'Saving', contributionAmount: 500, contributionFrequency: 'weekly' });
    await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: '0722999888' });
    // The invitee registers afterwards with that number.
    const newbie = await user();
    await pool.query(`update users set phone = '+254722999888' where id = $1`, [newbie.id]);
    newbie.phone = '+254722999888';
    const list = await ok(newbie, 'GET', '/api/groups');
    assert.equal(list.invitations.length, 1);
    const r = await ok(newbie, 'POST', '/api/invitations/respond', { invitationId: list.invitations[0].id, accept: true });
    assert.equal(r.groupId, id);
  });

  test('share links work for anyone until they expire', async () => {
    const chair = await user();
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Linky', purpose: 'Saving', contributionAmount: 500, contributionFrequency: 'weekly' });
    const inv = await ok(chair, 'POST', `/api/groups/${id}/invitations`, {});
    const x = await user();
    const preview = await ok(x, 'GET', `/api/invitations/preview?token=${inv.invitation.token}`);
    assert.equal(preview.group.name, 'Linky');
    assert.equal(preview.group.members, undefined);
    await ok(x, 'POST', '/api/invitations/respond', { token: inv.invitation.token, accept: true });
  });

  test('BL-023 non-members receive no group data in any response', async () => {
    const g = await activeGroup(0);
    const outsider = await user();
    for (const url of [`/api/groups/${g.id}`, `/api/groups/${g.id}/transactions`, `/api/groups/${g.id}/outflows`, `/api/groups/${g.id}/proposals`, `/api/groups/${g.id}/loans`, `/api/groups/${g.id}/invitations`, `/api/groups/${g.id}/transactions/export`]) {
      const r = await call(outsider, 'GET', url);
      assert.equal(r.status, 404, url);
      assert.ok(!JSON.stringify(r.body).includes('Test Chama'), url);
    }
    assert.equal((await ok(outsider, 'GET', '/api/groups')).groups.length, 0);
  });
});

describe('BL-025 / BL-026 leaving and governance', () => {
  test('leaving keeps an unpaid loan on record; an official leaving vacates the seat and blocks outflows', async () => {
    const g = await activeGroup(1);
    await contribute(g.chair, g.id, 2000);
    const member = g.members[0];
    await pool.query(`insert into loans (group_id, borrower_id, principal, annual_rate_bps, method, term_months, penalty_monthly_bps, purpose, status) values ($1,$2,10000,1200,'flat',2,200,'x','active')`, [g.id, member.id]);
    const r = await ok(member, 'POST', `/api/groups/${g.id}/leave`);
    assert.equal(r.unpaidLoans, 1);
    assert.equal((await one(pool, `select status from loans where borrower_id = $1`, [member.id])).status, 'active');

    const left = await ok(g.secretary, 'POST', `/api/groups/${g.id}/leave`);
    assert.equal(left.vacatedSeat, 'secretary');
    const out = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 100, reason: 'Test payout', recipientPhone: '0711222333' });
    assert.equal(out.body.error.code, 'SEAT_VACANT');
  });

  test('a proposal passes on simple majority and a removed official vacates the seat', async () => {
    const g = await activeGroup(2);
    const p = await ok(g.chair, 'POST', `/api/groups/${g.id}/proposals`, { kind: 'remove_member', subjectUserId: g.treasurer.id });
    assert.equal((await call(g.treasurer, 'POST', `/api/proposals/${p.id}/vote`, { inFavour: false })).status, 403);
    await ok(g.chair, 'POST', `/api/proposals/${p.id}/vote`, { inFavour: true });
    await ok(g.secretary, 'POST', `/api/proposals/${p.id}/vote`, { inFavour: true });
    const r = await ok(g.members[0], 'POST', `/api/proposals/${p.id}/vote`, { inFavour: true });
    assert.equal(r.status, 'passed');
    assert.equal((await one(pool, `select status from official_seats where group_id = $1 and seat = 'treasurer'`, [g.id])).status, 'vacant');
    assert.equal((await call(g.treasurer, 'GET', `/api/groups/${g.id}`)).status, 404);

    // Replace the official by vote; the new holder must accept.
    const rp = await ok(g.chair, 'POST', `/api/groups/${g.id}/proposals`, { kind: 'replace_official', seat: 'treasurer', replacementUserId: g.members[1].id });
    for (const v of [g.chair, g.secretary, g.members[0]]) await ok(v, 'POST', `/api/proposals/${rp.id}/vote`, { inFavour: true });
    await ok(g.members[1], 'POST', `/api/groups/${g.id}/officials/respond`, { seat: 'treasurer', accept: true });
    assert.equal((await one(pool, `select status from official_seats where group_id = $1 and seat = 'treasurer'`, [g.id])).status, 'accepted');
  });

  test('a proposal without a majority fails at the deadline', async () => {
    const g = await activeGroup(3);
    const p = await ok(g.chair, 'POST', `/api/groups/${g.id}/proposals`, { kind: 'remove_member', subjectUserId: g.members[0].id });
    await ok(g.chair, 'POST', `/api/proposals/${p.id}/vote`, { inFavour: true });
    await ok(g.treasurer, 'POST', `/api/proposals/${p.id}/vote`, { inFavour: false });
    await advance(73);
    const { runJobs } = await import('../src/jobs.js');
    await runJobs();
    assert.equal((await one(pool, `select status from proposals where id = $1`, [p.id])).status, 'failed');
  });
});
