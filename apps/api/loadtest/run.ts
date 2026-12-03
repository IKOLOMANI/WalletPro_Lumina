/**
 * SCRUM-55 / BL-075: load test against a running API.
 *
 *   npm run loadtest:run -w apps/api
 *
 * Env: BASE_URL (default http://127.0.0.1:3001), DATABASE_URL and APP_SECRET (the same as the
 * server's: the runner signs members in by creating sessions), LOADTEST_REQUESTS per scenario
 * (default 4000), LOADTEST_CONCURRENCY (default 50), LOADTEST_OUT (optional JSON report path).
 *
 * Scenarios, each after a warm-up:
 *   balance  GET /api/groups/:id               group wallet balance and summary, target p95 < 500 ms
 *   history  GET /api/groups/:id/transactions  first page of history,            target p95 < 1 s
 *   mixed    both, interleaved
 * Members are sampled across small, medium and large groups so the slowest shape shows up.
 * Exits with code 1 if a target is missed or any request fails.
 */
import { performance } from 'node:perf_hooks';
import { pool, q } from '../src/db.js';
import { hmac, newToken } from '../src/security.js';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3001';
const REQUESTS = Number(process.env.LOADTEST_REQUESTS ?? 4000);
const CONCURRENCY = Number(process.env.LOADTEST_CONCURRENCY ?? 50);
const TARGETS = { balance: 500, history: 1000 } as const;

type Member = { token: string; groupId: string; size: string; entries: number };
type Sample = { ms: number; ok: boolean; size: string };

function pct(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function summarise(samples: Sample[], wallMs: number) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const r = (v: number) => Math.round(v * 10) / 10;
  return { requests: samples.length, errors: samples.filter((s) => !s.ok).length, rps: Math.round(samples.length / (wallMs / 1000)), p50: r(pct(ms, 50)), p95: r(pct(ms, 95)), p99: r(pct(ms, 99)), max: r(ms[ms.length - 1] ?? 0) };
}

async function prepareMembers(): Promise<Member[]> {
  // Up to 150 groups from each size class by number of ledger entries (bottom 70%, next 25%,
  // top 5%, the same split as the seed), one member each.
  const rows = await q(
    pool,
    `with g as (
       select g.id, (select count(*) from ledger_entries e join accounts a on a.id = e.account_id where a.owner_group_id = g.id)::int as entries
         from groups g where g.status = 'active'),
     ranked as (
       select id, entries, case when percent_rank() over (order by entries) < 0.70 then 1 when percent_rank() over (order by entries) < 0.95 then 2 else 3 end as tier from g),
     picked as (
       select *, row_number() over (partition by tier order by md5(id::text)) as rn from ranked)
     select p.id, p.entries, case p.tier when 1 then 'small' when 2 then 'medium' else 'large' end as size,
            (select m.user_id from group_members m where m.group_id = p.id and m.status = 'active' order by m.user_id limit 1) as user_id
       from picked p where rn <= 150`,
  );
  const members: Member[] = [];
  for (const r of rows) {
    const token = newToken();
    await q(pool, `insert into sessions (token_hash, user_id, stage) values ($1,$2,'full')`, [hmac(token), r.user_id]);
    members.push({ token, groupId: r.id, size: r.size, entries: r.entries });
  }
  return members;
}

async function hit(m: Member, kind: 'balance' | 'history'): Promise<Sample> {
  const url = kind === 'balance' ? `${BASE}/api/groups/${m.groupId}` : `${BASE}/api/groups/${m.groupId}/transactions`;
  const t = performance.now();
  try {
    const res = await fetch(url, { headers: { authorization: `Bearer ${m.token}` } });
    const body = (await res.json()) as any;
    const ok = res.ok && (kind === 'balance' ? typeof body.wallet?.balance === 'number' : Array.isArray(body.items) && body.items.length > 0);
    return { ms: performance.now() - t, ok, size: m.size };
  } catch {
    return { ms: performance.now() - t, ok: false, size: m.size };
  }
}

async function scenario(members: Member[], pick: (i: number) => 'balance' | 'history', n: number) {
  const out: Record<'balance' | 'history', Sample[]> = { balance: [], history: [] };
  let next = 0;
  const t = performance.now();
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let i = next++; i < n; i = next++) {
        const kind = pick(i);
        out[kind].push(await hit(members[(i * 7919) % members.length], kind));
      }
    }),
  );
  return { out, wallMs: performance.now() - t };
}

async function main() {
  const health = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API not reachable at ${BASE}`);
  const data = (
    await q(
      pool,
      `select (select count(*) from groups)::int as groups, (select count(*) from users)::int as users,
              (select count(*) from ledger_transactions)::int as transactions, (select count(*) from ledger_entries)::int as entries`,
    )
  )[0];
  const members = await prepareMembers();
  const sizes = Object.fromEntries(['small', 'medium', 'large'].map((s) => {
    const e = members.filter((m) => m.size === s).map((m) => m.entries);
    return [s, { groups: e.length, entriesMin: Math.min(...e), entriesMax: Math.max(...e) }];
  }));
  console.log(JSON.stringify({ data, sampledGroups: sizes, concurrency: CONCURRENCY, requestsPerScenario: REQUESTS }));

  await scenario(members, (i) => (i % 2 ? 'balance' : 'history'), Math.min(1000, REQUESTS)); // warm-up

  const report: Record<string, unknown> = { at: new Date().toISOString(), base: BASE, data, sampledGroups: sizes, concurrency: CONCURRENCY };
  let failed = false;
  for (const [name, pick] of [
    ['balance', () => 'balance'],
    ['history', () => 'history'],
    ['mixed', (i: number) => (i % 2 ? 'balance' : 'history')],
  ] as const) {
    const { out, wallMs } = await scenario(members, pick as (i: number) => 'balance' | 'history', REQUESTS);
    for (const kind of ['balance', 'history'] as const) {
      if (!out[kind].length) continue;
      const all = summarise(out[kind], wallMs);
      const bySize = Object.fromEntries(['small', 'medium', 'large'].map((s) => [s, summarise(out[kind].filter((x) => x.size === s), wallMs).p95]));
      const pass = all.errors === 0 && all.p95 < TARGETS[kind];
      failed ||= !pass;
      report[`${name}.${kind}`] = { ...all, p95BySize: bySize, targetP95: TARGETS[kind], pass };
      console.log(`${name.padEnd(8)} ${kind.padEnd(8)} n=${all.requests} err=${all.errors} rps=${all.rps} p50=${all.p50}ms p95=${all.p95}ms p99=${all.p99}ms max=${all.max}ms  p95 by group size ${JSON.stringify(bySize)}  ${pass ? 'PASS' : 'FAIL'} (target p95 < ${TARGETS[kind]} ms)`);
    }
  }

  // The /metrics endpoint reads the whole ledger; report its cost at this volume too.
  const mt: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    await fetch(`${BASE}/metrics`, { headers: process.env.METRICS_TOKEN ? { authorization: `Bearer ${process.env.METRICS_TOKEN}` } : {} }).then((r) => r.text());
    mt.push(performance.now() - t);
  }
  report.metricsScrapeMs = mt.map((v) => Math.round(v));
  console.log(`/metrics scrape: ${report.metricsScrapeMs} ms`);

  await q(pool, `delete from sessions where token_hash = any($1)`, [members.map((m) => hmac(m.token))]);
  if (process.env.LOADTEST_OUT) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(process.env.LOADTEST_OUT, JSON.stringify(report, null, 2));
  }
  if (failed) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
