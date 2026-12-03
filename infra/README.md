# Monitoring and alerting (SCRUM-9 / BL-005)

The API exposes Prometheus metrics at `/metrics` (`apps/api/src/metrics.ts`). Each value is a
count read from PostgreSQL when Prometheus scrapes, so the numbers stay correct across restarts
and across several API instances.

| File | What it is |
|---|---|
| `alerts.yml` | Prometheus alert rules |
| `alerts.test.yml` | promtool unit tests showing each alert fires on an incident and stays quiet on normal traffic |
| `prometheus.yml` | Scrape and alerting config |
| `alertmanager.yml` | Routing: `critical` and `page` go to `oncall`, `ticket` goes to `ops-queue` |
| `grafana/dashboards/walletpro.json` | The "WalletPro Lumina" dashboard |
| `docker-compose.monitoring.yml` | App, PostgreSQL, Prometheus, Alertmanager and Grafana on one machine |

## Run it locally

```sh
docker compose -f infra/docker-compose.monitoring.yml up --build
```

- App: http://localhost:3000 (demo mode, personas use PIN 1357)
- Grafana: http://localhost:3001 (dashboard **WalletPro Lumina**)
- Prometheus alerts: http://localhost:9090/alerts
- Alertmanager: http://localhost:9093

To watch an alert fire, open the app's demo M-Pesa phone and cancel five or more payment
prompts in a row. `WalletProStkCallbackFailures` turns pending at the next evaluation, fires
5 minutes later (`for: 5m`) and shows in Alertmanager; it resolves once the failures leave the
15-minute window.

## How we know the alerts work

1. **The rules fire on the right data.** `alerts.test.yml` feeds each rule the series `/metrics`
   reports during an incident (an STK outage, missing callbacks, stuck payouts, an unbalanced
   ledger, the API down) and the series of a normal day (members cancelling 1 prompt in 11),
   and checks which alerts fire and when. CI runs it:
   `promtool test rules alerts.test.yml` (job `monitoring` in `.github/workflows/ci.yml`).
2. **The API reports that data when the real failure happens.** `apps/api/test/monitoring.test.ts`
   cancels STK prompts, leaves a callback and a payout unanswered past their time limits,
   corrupts a cached balance and injects an unbalanced ledger entry, then reads `/metrics`.
   It also fails if a rule or dashboard panel uses a metric that `/metrics` no longer exposes.

## Staging and production

- Set `METRICS_TOKEN` on the API. Give Prometheus the same token as a mounted file and
  uncomment the `authorization` block in `prometheus.yml`.
- Point the `walletpro-api` target at the deployed API and set the `environment` label.
- Add real destinations to the `oncall` and `ops-queue` receivers in `alertmanager.yml`
  (for example `slack_configs` with `api_url_file`, or `webhook_configs` with `url_file` to an
  SMS or paging gateway). Keep the URLs and keys in the secret store and mount them as files;
  never commit them.
- One Prometheus per environment. Do not scrape a `DEMO_MODE` environment from the production
  Prometheus: its fast-forwarded clock produces stuck-payout alerts on purpose.

## Runbook

### WalletProLedgerImbalance
**Critical.** All ledger entries should sum to zero; they do not, so money was created or destroyed.
1. Pause payouts (ops console) so the gap cannot grow.
2. Find the transaction: `select transaction_id, sum(amount) from ledger_entries group by 1 having sum(amount) <> 0;`
3. The database refuses unbalanced postings, so this means its triggers were bypassed (a manual
   change or `session_replication_role`). Treat it as a security incident. Check `audit_log`.
4. Correct with a balancing adjustment through `post()`; never edit or delete ledger rows.

### WalletProBalanceCacheMismatch
**Critical.** An account's `balance` differs from the sum of its entries, so members may see the wrong balance.
1. `select a.id, a.balance, sum(e.amount) from accounts a join ledger_entries e on e.account_id = a.id group by a.id having a.balance <> sum(e.amount);`
2. The entries are the truth. Find what wrote `accounts.balance` directly and stop it.
3. Repair the cached value to the entries' sum in a reviewed change, recorded in the audit log.

### WalletProStkCallbackFailures
**Page.** Over a quarter of STK push results in 15 minutes failed (at least 5).
1. Check the result descriptions: `select result_desc, count(*) from mpesa_stk_requests where completed_at > now() - interval '30 minutes' and status = 'failed' group by 1;`
2. Many "Amount mismatch" rows point at our callback parsing. Many system errors point at Daraja:
   check Safaricom's status and tell members through the app banner.

### WalletProStkCallbacksMissing
**Page.** STK requests have waited over 10 minutes for a callback. Daraja always answers, so
callbacks are not reaching us and members may have paid without being credited.
1. Check the callback URL registered with Daraja and that it is reachable from the internet.
2. Run reconciliation; paid-but-uncredited M-Pesa receipts show as exceptions to resolve.

### WalletProPayoutsStuck
**Page.** Payouts have been processing for over 30 minutes. Money left the wallet but no result came back.
1. Check the B2C or bank result callback endpoint and the partner's status.
2. Query the partner for each `partner_ref`, then complete the payout with the real result.
   A failed result reverses the posting, so funds return to the group wallet.

### WalletProPayoutFailures
**Ticket.** Five or more payouts failed in an hour. The funds were returned automatically.
Check the failure reasons in the ops console; many of one reason (for example an unregistered
number) usually points at a validation gap in the app.

### WalletProReconExceptionsOpen
**Ticket.** Reconciliation exceptions have been open for over an hour. Resolve them in the ops console.

### WalletProApiDown
**Page.** Prometheus cannot scrape `/metrics`, so the money alerts are blind. Check the API
health (`/api/health`), its logs and the database. A 401 means `METRICS_TOKEN` and the
Prometheus token file differ.

### WalletProMetricsAbsent
**Page.** Prometheus has no `walletpro-api` target. Check `prometheus.yml` was deployed.

### WalletProMetricsSlow
**Ticket.** `/metrics` takes over 5 seconds. Its ledger checks read every entry; at large volume
they need indexes or a cheaper query (see the SCRUM-55 load-test report).
