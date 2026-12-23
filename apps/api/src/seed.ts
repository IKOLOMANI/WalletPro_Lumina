import type pg from 'pg';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { config } from './config.js';
import { one, pool, q, today, tx } from './db.js';
import { migrate } from './migrate.js';
import { ensurePersonalWallet, post, systemAccount } from './ledger.js';
import { mpesaReceipt } from './mpesa.js';
import { evaluateMonitoring } from './monitoring.js';
import { SEATS } from './money.js';
import { encryptPii, hashNationalId, hashPin } from './security.js';
import { buildSchedule } from './modules/loans.js';
import { createOutflow } from './modules/outflows.js';

export const DEMO_PIN = '1357';

const people = [
  // Wanjiku has a verified email, to show sign-in by email + passcode.
  { key: 'wanjiku', name: 'Wanjiku Kamau', phone: '+254700000001', id: '28451901', roles: [], email: 'wanjiku@example.com' },
  { key: 'otieno', name: 'Otieno Ochieng', phone: '+254700000002', id: '29110432', roles: [] },
  { key: 'amina', name: 'Amina Hassan', phone: '+254700000003', id: '30562114', roles: [] },
  { key: 'brian', name: 'Brian Mwangi', phone: '+254700000004', id: '31877205', roles: [] },
  { key: 'grace', name: 'Grace Njeri', phone: '+254700000005', id: '27330986', roles: [] },
  { key: 'faith', name: 'Faith Wambui (Ops)', phone: '+254700000006', id: '25119874', roles: ['ops'] },
  { key: 'david', name: 'David Kiprop (Admin)', phone: '+254700000007', id: '24008713', roles: ['admin', 'ops'] },
  { key: 'peter', name: 'Peter Kariuki', phone: '+254700000008', id: '33441000', roles: [], kyc: 'in_review' },
] as const;

/** "Faith Wambui (Ops)" → ["Faith", "Wambui"]: the label in brackets is not part of the name. */
function splitName(name: string): [string, string] {
  const parts = name.replace(/\s*\(.*\)$/, '').split(' ');
  const surname = parts.pop()!;
  return [parts.join(' '), surname];
}

async function contribute(c: pg.PoolClient, groupId: string, wallet: string, userId: string, name: string, amount: number) {
  const receipt = mpesaReceipt();
  await q(c, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_c2b',$1,$2)`, [receipt, amount]);
  const id = await post(c, {
    kind: 'contribution', key: `seed:${receipt}`, description: `Contribution from ${name}`, groupId, userId, externalRef: receipt,
    lines: [{ accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -amount }, { accountId: wallet, amount }],
  });
  await evaluateMonitoring(c, id);
}

export async function seed() {
  const pin = await hashPin(DEMO_PIN);
  await tx(null, async (c) => {
    const ids: Record<string, string> = {};
    for (const p of people) {
      const u = await one(
        c,
        `insert into users (phone, full_name, first_name, surname, email, email_verified_at, national_id_hash, national_id_enc, national_id_last4, date_of_birth, pin_hash, kyc_status, kyc_attempts, roles,
                            id_check_status, id_checked_at, biometrics_prompted_at)
         values ($1,$2,$3,$4,$5, case when $5::text is null then null else app_now() end,$6,$7,$8,'1990-05-14',$9,$10,$11,$12, 'matched', app_now(), app_now()) returning id`,
        [p.phone, p.name, ...splitName(p.name), (p as any).email ?? null, hashNationalId(p.id), encryptPii(p.id), p.id.slice(-4), pin, (p as any).kyc ?? 'verified', (p as any).kyc ? 3 : 1, p.roles],
      );
      ids[p.key] = u.id;
      for (const purpose of ['terms', 'privacy', 'kyc_processing']) await q(c, `insert into consents (user_id, purpose, granted) values ($1,$2,true)`, [u.id, purpose]);
    }
    for (let a = 1; a <= 3; a++) {
      await q(c, `insert into kyc_checks (user_id, attempt, partner_ref, status, failure_reason, decided_at) values ($1,$2,$3,'failed','Selfie did not match the ID photo', app_now())`, [ids.peter, a, `KYC-seed-${a}`]);
    }

    // Savings products (BL-093: 7% p.a. default, with a product-level override).
    const flexi = await one(c, `insert into savings_products (name, description, min_balance, lock_days) values ('Flexi Save','Save and withdraw any time.',0,0) returning id`);
    const lock = await one(c, `insert into savings_products (name, description, min_balance, lock_days) values ('Goal Lock 90','Higher rate; locked for 90 days from your first deposit.',100000,90) returning id`);
    const d = await today(c);
    await q(c, `insert into savings_product_rates (product_id, annual_rate_bps, effective_from, created_by) values ($1,700,$3,$4), ($2,850,$3,$4)`, [flexi.id, lock.id, d, ids.david]);
    // Demo environment only: finance sign-off (BL-094) is assumed so interest can be shown.
    await q(c, `update platform_settings set value = 'true' where key = 'interest_crediting_enabled'`);
    // Demo environment only: peer lending is switched on so it can be shown. Real environments keep it off until legal confirms the limits.
    await q(c, `update platform_settings set value = 'true' where key = 'p2p_lending_enabled'`);

    // Umoja Women Chama: active, five members, three officials.
    const g = await one(c, `insert into groups (name, purpose, contribution_amount, contribution_frequency, created_by, status, activated_at) values ('Umoja Women Chama','Monthly savings, welfare support and small loans for members.',500000,'monthly',$1,'active', app_now()) returning id`, [ids.wanjiku]);
    const wallet = await one(c, `insert into accounts (kind, name, owner_group_id) values ('group_wallet','Umoja Women Chama wallet',$1) returning id`, [g.id]);
    await q(c, `update groups set wallet_account_id = $2 where id = $1`, [g.id, wallet.id]);
    for (const k of ['wanjiku', 'otieno', 'amina', 'brian', 'grace']) await q(c, `insert into group_members (group_id, user_id) values ($1,$2)`, [g.id, ids[k]]);
    const holders = { chairperson: 'wanjiku', treasurer: 'otieno', secretary: 'amina' } as const;
    for (const s of SEATS) await q(c, `insert into official_seats (group_id, seat, user_id, status, nominated_at, accepted_at) values ($1,$2,$3,'accepted', app_now(), app_now())`, [g.id, s, ids[holders[s]]]);
    await q(c, `insert into group_loan_rules (group_id, annual_rate_bps, method, max_term_months, penalty_monthly_bps, updated_by) values ($1,1200,'reducing',12,200,$2)`, [g.id, ids.wanjiku]);

    for (const round of [1, 2, 3]) {
      for (const k of ['wanjiku', 'otieno', 'amina', 'brian', 'grace']) {
        await contribute(c, g.id, wallet.id, ids[k], people.find((p) => p.key === k)!.name, round === 3 && k === 'otieno' ? 12_000_000 : 500_000);
      }
    }

    // Grace's active loan: KES 10,000 over 6 months.
    const loan = await one(
      c,
      `insert into loans (group_id, borrower_id, principal, annual_rate_bps, method, term_months, penalty_monthly_bps, purpose, offset_consent, status, disbursed_at)
       values ($1,$2,1000000,1200,'reducing',6,200,'Stock for my vegetable stall',true,'active', app_now()) returning id`,
      [g.id, ids.grace],
    );
    const gw = await ensurePersonalWallet(c, ids.grace);
    await post(c, { kind: 'loan_disbursement', key: `seed:loan:${loan.id}`, description: 'Loan to Grace Njeri: Stock for my vegetable stall', groupId: g.id, userId: ids.wanjiku, lines: [{ accountId: wallet.id, amount: -1000000 }, { accountId: gw, amount: 1000000 }] });
    for (const i of buildSchedule(1000000, 1200, 6, 'reducing', d)) {
      await q(c, `insert into loan_installments (loan_id, n, due_date, principal_due, interest_due) values ($1,$2,$3,$4,$5)`, [loan.id, i.n, i.due_date, i.principal_due, i.interest_due]);
    }

    // Brian's loan request, waiting for the member vote.
    const bl = await one(c, `insert into loans (group_id, borrower_id, principal, annual_rate_bps, method, term_months, penalty_monthly_bps, purpose, offset_consent) values ($1,$2,800000,1200,'reducing',4,200,'School fees for my daughter',true) returning id`, [g.id, ids.brian]);
    const bp = await one(c, `insert into proposals (group_id, kind, subject_user_id, loan_id, created_by, closes_at) values ($1,'loan',$2,$3,$2, app_now() + interval '72 hours') returning id`, [g.id, ids.brian, bl.id]);
    await q(c, `update loans set proposal_id = $2 where id = $1`, [bl.id, bp.id]);
    await q(c, `insert into votes (proposal_id, user_id, in_favour) values ($1,$2,true)`, [bp.id, ids.grace]);

    // A welfare payout already approved by the chairperson, waiting for the treasurer and secretary.
    const r = await createOutflow(c, { groupId: g.id, createdBy: ids.wanjiku, kind: 'payout_mpesa', amount: 800000, reason: "Welfare support: Amina's mother's hospital bill", recipientPhone: '+254700000003' });
    await q(c, `insert into approvals (request_id, seat, user_id, decision) values ($1,'chairperson',$2,'approve')`, [r.id, ids.wanjiku]);

    // Second group, still forming (create-group.md): Brian founded it and has no seat. Members are
    // electing the Chair: Grace is standing, Otieno was nominated by Brian and accepted, and
    // Otieno has voted. Signing in as Brian or Grace shows the ballot.
    const g2 = await one(c, `insert into groups (name, purpose, contribution_amount, contribution_frequency, due_day, created_by) values ('Jamii Investment Club','Pooling money to buy land as a group.',1000000,'monthly',5,$1) returning id`, [ids.brian]);
    const w2 = await one(c, `insert into accounts (kind, name, owner_group_id) values ('group_wallet','Jamii Investment Club wallet',$1) returning id`, [g2.id]);
    await q(c, `update groups set wallet_account_id = $2 where id = $1`, [g2.id, w2.id]);
    for (const k of ['brian', 'grace', 'otieno']) await q(c, `insert into group_members (group_id, user_id) values ($1,$2)`, [g2.id, ids[k]]);
    for (const s of SEATS) await q(c, `insert into official_seats (group_id, seat) values ($1,$2)`, [g2.id, s]);
    await q(c, `insert into group_loan_rules (group_id, annual_rate_bps, method, max_term_months, penalty_monthly_bps, updated_by) values ($1,1200,'reducing',12,200,$2)`, [g2.id, ids.brian]);
    const el = await one(
      c,
      `insert into proposals (group_id, kind, seat, created_by, phase, nominations_close_at, closes_at)
       values ($1,'elect_chair','chairperson',$2,'voting', app_now() - interval '1 hour', app_now() + interval '72 hours') returning id`,
      [g2.id, ids.brian],
    );
    await q(c, `insert into election_candidates (proposal_id, user_id, nominated_by, status, responded_at) values ($1,$2,$2,'accepted',app_now()), ($1,$3,$4,'accepted',app_now())`, [el.id, ids.grace, ids.otieno, ids.brian]);
    await q(c, `insert into election_ballots (proposal_id, round, voter_id, candidate_id) values ($1, 1, $2, $3)`, [el.id, ids.otieno, ids.grace]);

    // SCRUM-104: members keep their own money in My wallet (no personal savings). Seed each
    // member persona with M-Pesa top-ups, played on the partner statement for reconciliation.
    const walletTopUps: [keyof typeof ids & string, number][] = [['wanjiku', 2_000_000], ['otieno', 800_000], ['amina', 650_000], ['brian', 300_000]];
    for (const [k, amount] of walletTopUps) {
      const wid = await ensurePersonalWallet(c, ids[k]);
      const wr = mpesaReceipt();
      await q(c, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_c2b',$1,$2)`, [wr, amount]);
      await post(c, { kind: 'wallet_deposit', key: `seed:${wr}`, description: 'Added from M-Pesa', userId: ids[k], externalRef: wr, lines: [{ accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -amount }, { accountId: wid, amount }] });
    }
    // Grace took KES 7,000 of her loan out to M-Pesa to buy stock, leaving KES 3,000 in her wallet,
    // so the consented offset in DEMO §4.3 covers only part of her arrears and the loan stays overdue.
    const gb = mpesaReceipt();
    await q(c, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_b2c',$1,$2)`, [gb, -700_000]);
    await post(c, { kind: 'wallet_withdrawal', key: `seed:${gb}`, description: 'Withdrawn to M-Pesa', userId: ids.grace, externalRef: gb, lines: [{ accountId: gw, amount: -700_000 }, { accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: 700_000 }] });
    // Demo only: Grace consented to an offset on her loan; with no savings it draws on her wallet.
    await q(c, `update platform_settings set value = 'true' where key = 'loan_offset_from_wallet'`);

    await q(c, `insert into notifications (user_id, kind, title, body, link) select id, 'welcome', 'Welcome to WalletPro Lumina', 'This is demo data. Sign in as any persona from the demo panel.', '/' from users`);
  });
}

/**
 * Put the demo back to a freshly deployed state: drop every table, re-run the migrations and
 * seed again. Used before a demo, because one walkthrough uses the seed up (votes, approvals,
 * KYC review) and the demo clock only moves forward. DEMO_MODE only: never where real money moves.
 * Holds the scheduler's advisory lock so no job runs against a half-rebuilt schema.
 */
export async function resetDemoData() {
  if (!config.demoMode) throw new Error('resetDemoData refused: DEMO_MODE is off');
  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock(424242)');
    try {
      await c.query('drop schema public cascade; create schema public;');
      await migrate(() => {});
      await seed();
    } finally {
      await c.query('select pg_advisory_unlock(424242)');
    }
  } finally {
    c.release();
  }
  console.log(`Demo data reset and re-seeded (PIN for every persona: ${DEMO_PIN})`);
}

export async function seedIfEmpty() {
  const n = await one(pool, `select count(*)::int as n from users`);
  if (n.n > 0) return;
  await seed();
  console.log(`Seeded demo data (PIN for every persona: ${DEMO_PIN})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  import('./migrate.js')
    .then((m) => m.migrate())
    .then(seedIfEmpty)
    .then(() => pool.end())
    .catch((e) => { console.error(e); process.exit(1); });
}
