# Load test: balance reads and group history (SCRUM-55 / BL-075)

Targets: group balance read **p95 < 500 ms**, first page of group history **p95 < 1 s**.

## Result (2 December 2026)

Both targets met with large margins at production-size data, after two query fixes in this change.

| Scenario (4,000 requests, 50 concurrent) | Before fix | After fix |
|---|---|---|
| Balance read `GET /api/groups/:id`, p95 | 96 ms | **88 ms** |
| Balance read, p99 / max | 238 / 258 ms | **97 / 111 ms** |
| History first page `GET /api/groups/:id/transactions`, p95 | 518 ms | **62 ms** |
| History first page, p99 / max | 633 ms / 1.9 s | **68 / 75 ms** |
| History throughput | 135 req/s | **1,024 req/s** |
| History p95, largest 5% of groups (1,667–4,365 entries) | 568 ms | **62 ms** |
| Mixed (half balance, half history), balance p95 / history p95 | 341 / 280 ms | **96 / 41 ms** |
| `GET /metrics` (Prometheus scrape) | 9.6–11.5 s | **0.5 s** |

0 errors in every run. Raw output of both runs is in the pull request.

**Data:** 5,000 active groups, 70,776 members, 1,609,141 ledger transactions, 3,218,282
ledger entries (2.4 GB), spread over two years and interleaved across groups as in production.
Group sizes are skewed: 70% small (5–15 members, 20–150 transactions), 25% medium, 5% large
(25–60 members, 1,500–4,000 transactions). One group in five has a savings pot. Each run samples
150 groups from each size class.

**Setup:** API built and run with `NODE_ENV=production`, `DEMO_MODE=false` (scheduler on), and
PostgreSQL 16 with default settings, on one 4-vCPU, 15 GB machine shared by the API, the
database and the load generator. A production deployment with a separate database should do
at least as well.

## What was slow, and the fixes

1. **History first page grew with the group's whole history.** The query joined every ledger
   entry of the group to its transaction and author, then sorted to take 25. The largest group
   (4,400 entries) took 78 ms alone, and under load these queries saturated the database, which
   also slowed balance reads. The query now takes the newest entries of each group account
   (wallet, pots) from the existing `ledger_entries (account_id, id desc)` index first, then joins
   only that page. The largest group's page now takes 0.4 ms, the same as the smallest. Date
   filters and the paging cursor are applied in the same step, so the export and paging return
   exactly what they did before. That was checked on 60 groups × 6 variants (132,123 rows,
   identical) and is covered by `apps/api/test/history.test.ts`.
2. **`/metrics` took ~10 s**, at Prometheus' 10 s scrape timeout, so in production the scrape
   would fail and the money alerts would stop working. The ledger checks ran one sum per
   account; they are now one pass over the entries (9.9 s → 0.25 s in the database).

No index or migration was needed: the existing indexes are enough once the queries use them.

**Headroom:** the balance read and history page no longer depend on how much history exists. The
`/metrics` ledger check still reads every entry (about 80 ms per million entries). Past roughly
50 million entries it should move to a scheduled check whose result `/metrics` reports;
`WalletProMetricsSlow` (SCRUM-9) warns before then.

## Run it again

```sh
createdb walletpro_load      # the seed refuses any database whose name lacks "load"

# 1. Seed (about 8 minutes at the default size; LOADTEST_GROUPS and LOADTEST_TXN_SCALE resize it)
DATABASE_URL=postgres://postgres@127.0.0.1:5432/walletpro_load npm run loadtest:seed -w apps/api

# 2. Start the API against it
npm run build -w apps/api
NODE_ENV=production DEMO_MODE=false APP_SECRET=loadtest-local PORT=3001 \
  DATABASE_URL=postgres://postgres@127.0.0.1:5432/walletpro_load node apps/api/dist/index.js

# 3. Measure (same APP_SECRET and DATABASE_URL: the runner signs sampled members in)
APP_SECRET=loadtest-local DATABASE_URL=postgres://postgres@127.0.0.1:5432/walletpro_load \
  LOADTEST_OUT=loadtest-report.json npm run loadtest:run -w apps/api
```

The runner prints p50/p95/p99/max per scenario and per group size, writes a JSON report if
`LOADTEST_OUT` is set, and exits with code 1 if a target is missed or any request fails.
`LOADTEST_REQUESTS` and `LOADTEST_CONCURRENCY` change the load. To test a deployed
environment, give it its own database whose name contains `load`, seed that, and point
`BASE_URL` at it. Never seed a database holding real data.
