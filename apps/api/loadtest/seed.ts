/**
 * SCRUM-55 / BL-075: seed a production-size dataset for the load test.
 *
 *   DATABASE_URL=postgres://.../walletpro_load npm run loadtest:seed -w apps/api
 *
 * Shape (defaults; scale with LOADTEST_GROUPS and LOADTEST_TXN_SCALE):
 *   5,000 groups, about 71,000 members, about 1.6 million ledger transactions and
 *   3.2 million ledger entries spread over two years. Group sizes are skewed like real chamas:
 *   most groups are small, a few are very large. Entries of different groups are interleaved in
 *   time, as in production, so a group's history is spread across the whole ledger.
 *
 * The inserts are set-based SQL for speed, but they go through the same database triggers as
 * post(): every transaction must balance at commit, balances are maintained by trigger and no
 * wallet may go negative. The script refuses to run unless the database name contains "load",
 * so it cannot touch a real database.
 */
import { pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';

const GROUPS = Number(process.env.LOADTEST_GROUPS ?? 5000);
const SCALE = Number(process.env.LOADTEST_TXN_SCALE ?? 1);
const SLICES = 40; // time slices over two years; each slice is one batch of inserts
const DAYS = 730;

// [share of groups, members min..max, transactions min..max]
const BUCKETS: Array<[string, number, [number, number], [number, number]]> = [
  ['small', 0.7, [5, 15], [20, 150]],
  ['medium', 0.25, [10, 30], [150, 600]],
  ['large', 0.05, [25, 60], [1500, 4000]],
];

async function main() {
  const db = (await pool.query(`select current_database() as name`)).rows[0].name as string;
  if (!/load/i.test(db) || process.env.NODE_ENV === 'production') {
    throw new Error(`Refusing to seed load-test data into "${db}". Use a database whose name contains "load".`);
  }
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(() => {});
  log(`migrated ${db}`);

  const c = await pool.connect();
  try {
    await c.query(`set synchronous_commit = off`);
    // 1. Plan: each group's bucket, member count and transaction count (deterministic seed).
    await c.query(`select setseed(0.55)`);
    await c.query(`create unlogged table lt_plan (n int primary key, bucket text, members int, txns int, group_id uuid, wallet_id uuid, pot_id uuid, first_user int)`);
    let n = 0;
    for (const [bucket, share, [mlo, mhi], [tlo, thi]] of BUCKETS) {
      const count = bucket === 'large' ? GROUPS - n : Math.round(GROUPS * share);
      await c.query(
        `insert into lt_plan (n, bucket, members, txns)
         select $1::int + i, $2::text, $3::int + floor(random() * ($4::int - $3::int + 1))::int,
                greatest(1, round(($5::int + random() * ($6::int - $5::int)) * $7::float8))::int
           from generate_series(1, $8::int) i`,
        [n, bucket, mlo, mhi, tlo, thi, SCALE, count],
      );
      n += count;
    }
    await c.query(`update lt_plan p set first_user = s.first from (select n, coalesce(sum(members) over (order by n rows between unbounded preceding and 1 preceding), 0)::int as first from lt_plan) s where s.n = p.n`);
    const plan = (await c.query(`select count(*)::int as groups, sum(members)::int as users, sum(txns)::int as txns from lt_plan`)).rows[0];
    log(`plan: ${plan.groups} groups, ${plan.users} users, about ${plan.txns} member transactions`);

    // 2. Users (verified, no PIN: the runner signs them in with sessions).
    const backdate = `now() - interval '${DAYS + 30} days'`;
    await c.query(
      `insert into users (phone, full_name, kyc_status, created_at)
       select '+2547' || lpad(i::text, 8, '0'), 'Load User ' || i, 'verified', ${backdate} from generate_series(1, $1) i`,
      [plan.users],
    );
    await c.query(`create unlogged table lt_users as select row_number() over (order by phone)::int as i, id from users`);
    await c.query(`create index on lt_users (i)`);
    log('users');

    // 3. Groups, wallets, members, official seats; a savings pot for one group in five.
    await c.query(`update lt_plan set group_id = gen_random_uuid(), wallet_id = gen_random_uuid(), pot_id = case when n % 5 = 0 then gen_random_uuid() end`);
    await c.query(
      `insert into groups (id, name, purpose, contribution_amount, contribution_frequency, status, created_by, created_at, activated_at)
       select p.group_id, 'Load Chama ' || p.n, 'Load test', 100000, 'monthly', 'active', u.id, ${backdate}, ${backdate}
         from lt_plan p join lt_users u on u.i = p.first_user + 1`,
    );
    await c.query(`insert into accounts (id, kind, name, owner_group_id, created_at) select wallet_id, 'group_wallet', 'Load Chama ' || n || ' wallet', group_id, ${backdate} from lt_plan`);
    await c.query(`update groups g set wallet_account_id = p.wallet_id from lt_plan p where p.group_id = g.id`);
    await c.query(`insert into accounts (id, kind, name, owner_group_id, created_at) select pot_id, 'group_pot', 'Load pot ' || n, group_id, ${backdate} from lt_plan where pot_id is not null`);
    await c.query(
      `insert into group_pots (group_id, account_id, name, target_amount, deadline, created_by)
       select p.group_id, p.pot_id, 'School fees', 50000000, current_date + 365, u.id from lt_plan p join lt_users u on u.i = p.first_user + 1 where p.pot_id is not null`,
    );
    await c.query(
      `insert into group_members (group_id, user_id, joined_at)
       select p.group_id, u.id, ${backdate} from lt_plan p join lt_users u on u.i between p.first_user + 1 and p.first_user + p.members`,
    );
    await c.query(
      `insert into official_seats (group_id, seat, user_id, status, nominated_at, accepted_at)
       select p.group_id, s.seat, u.id, 'accepted', ${backdate}, ${backdate}
         from lt_plan p cross join lateral unnest(array['chairperson','treasurer','secretary']) with ordinality s(seat, k)
         join lt_users u on u.i = p.first_user + s.k::int`,
    );
    log('groups, wallets, pots, members, officials');

    // 4. Ledger, one time slice at a time so groups interleave like real traffic.
    // The counter-entries go to 1,000 float accounts rather than the single MPESA_FLOAT row:
    // updating one row tens of thousands of times inside a transaction is quadratic in
    // PostgreSQL. Group-side data, which the measured endpoints read, is unaffected.
    await c.query(
      `insert into accounts (kind, code, name, allow_negative) select 'system', 'LOAD_FLOAT_' || i, 'Load-test float ' || i, true from generate_series(1, 1000) i`,
    );
    await c.query(`create unlogged table lt_float as select row_number() over (order by code)::int - 1 as i, id from accounts where code like 'LOAD_FLOAT_%'`);
    for (let k = 0; k < SLICES; k++) {
      const from = `now() - interval '${DAYS} days' + interval '${(DAYS * k) / SLICES} days'`;
      const span = `interval '${DAYS / SLICES} days'`;
      await c.query('begin');
      // Contributions: member pays in through M-Pesa (float -> group wallet).
      await c.query(
        `create temp table lt_txn on commit drop as
         select gen_random_uuid() as id, p.group_id, p.wallet_id, p.pot_id, u.id as user_id,
                (1000 + floor(random() * 9000))::bigint * 100 as amount,
                ${from} + random() * ${span} as at,
                'T' || upper(substr(md5(random()::text), 1, 9)) as receipt
           from lt_plan p
           cross join lateral generate_series(1, (p.txns * ($1::int + 1)) / $2::int - (p.txns * $1::int) / $2::int) j
           join lt_users u on u.i = p.first_user + 1 + ((j * 7 + $1::int) % p.members)
          order by random()`,
        [k, SLICES],
      );
      await c.query(
        `insert into ledger_transactions (id, kind, idempotency_key, description, group_id, user_id, external_ref, created_at)
         select id, 'contribution', 'load:' || id, 'Contribution via M-Pesa', group_id, user_id, receipt, at from lt_txn order by at`,
      );
      await c.query(
        `insert into ledger_entries (transaction_id, account_id, amount, created_at)
         select t.id, x.account_id, x.amount, t.at from lt_txn t
           join lt_float f on f.i = abs(hashtext(t.id::text)) % 1000,
                lateral (values (f.id, -t.amount), (t.wallet_id, t.amount)) x(account_id, amount)
          order by t.at, x.amount`,
      );
      // One in ten: a payout or a move into the pot, always far smaller than what came in.
      await c.query(
        `create temp table lt_out on commit drop as
         select gen_random_uuid() as id, group_id, wallet_id, pot_id, user_id, at + interval '1 minute' as at,
                (pot_id is not null and random() < 0.5) as to_pot
           from lt_txn where random() < 0.1`,
      );
      await c.query(
        `insert into ledger_transactions (id, kind, idempotency_key, description, group_id, user_id, external_ref, created_at)
         select id, case when to_pot then 'pot_transfer' else 'payout' end, 'load:' || id,
                case when to_pot then 'Move to School fees pot' else 'Payout to member' end, group_id, user_id,
                case when to_pot then null else 'B2C' || upper(substr(md5(random()::text), 1, 10)) end, at
           from lt_out order by at`,
      );
      await c.query(
        `insert into ledger_entries (transaction_id, account_id, amount, created_at)
         select o.id, x.account_id, x.amount, o.at from lt_out o
           join lt_float f on f.i = abs(hashtext(o.id::text)) % 1000,
                lateral (values (o.wallet_id, -50000::bigint), (case when o.to_pot then o.pot_id else f.id end, 50000::bigint)) x(account_id, amount)
          order by o.at, x.amount`,
      );
      await c.query('commit');
      if (k % 5 === 4 || k === SLICES - 1) log(`ledger slice ${k + 1}/${SLICES}`);
    }

    await c.query(`drop table lt_users; drop table lt_plan; drop table lt_float`);
    await c.query(`vacuum analyze`);
    const s = (
      await c.query(
        `select (select count(*) from groups)::int as groups, (select count(*) from users)::int as users,
                (select count(*) from ledger_transactions)::int as transactions, (select count(*) from ledger_entries)::int as entries,
                (select coalesce(sum(amount), 0) from ledger_entries)::bigint as ledger_sum,
                pg_size_pretty(pg_database_size(current_database())) as size`,
      )
    ).rows[0];
    log(`done: ${JSON.stringify(s)}`);
    if (Number(s.ledger_sum) !== 0) throw new Error('ledger does not sum to zero');
  } finally {
    c.release();
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
