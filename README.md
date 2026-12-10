# WalletPro Lumina

Social finance for groups, chamas, SACCOs and welfare organizations: shared wallets, group savings,
loans and transparent approvals.

## Repository layout

| Folder | What it is |
|---|---|
| [`apps/api`](apps/api) | Backend: Node 22, TypeScript, Fastify, PostgreSQL 16 (ledger, groups, payments, savings, loans, ops) |
| [`apps/web`](apps/web) | The WalletPro web app: React, Vite, Tailwind; mobile-first, with an operations console |
| [`apps/website`](apps/website) | Public marketing website |
| [`docs/DEMO.md`](docs/DEMO.md) | Step-by-step demo script |
| [`docs/BACKLOG-STATUS.md`](docs/BACKLOG-STATUS.md) | Where each Jira backlog item stands |

## Run the app locally

Needs Node 22 and PostgreSQL 16.

```sh
createdb walletpro
npm install
npm run build -w apps/web        # the API serves the built web app
PORT=3001 npm run dev -w apps/api
```

Open <http://localhost:3001>. In development `DEMO_MODE` is on: demo data is seeded on first start,
every persona's PIN is `1357`, and the **Demo** button switches persona, shows simulated SMS and
fast-forwards the clock. For live-reload of the web app, also run `npm run dev -w apps/web`
(<http://localhost:5173>, proxies `/api` to port 3001).

## Tests

```sh
createdb walletpro_test
npm test
```

56 tests run against a real PostgreSQL database and follow the Jira acceptance criteria.

End-to-end: `apps/web/e2e` walks through every step of [`docs/DEMO.md`](docs/DEMO.md) in Chromium at
iPhone and desktop sizes, with axe-core WCAG 2.1 AA checks on key screens. It builds nothing itself and
creates its own databases (`walletpro_e2e_iphone`, `walletpro_e2e_desktop`), so run it after a build:

```sh
npm run build
npx playwright install chromium   # once
npm run e2e -w apps/web
```

`E2E_ADMIN_DATABASE_URL` (default `postgres://postgres@127.0.0.1:5432/postgres`) must be allowed to
create databases. CI runs the same suite on every pull request.

## Deploy (staging / demo)

The dev, staging/demo and production environments and the delivery pipeline are described in
`docs/ENVIRONMENTS.md`.

`render.yaml` is a Render blueprint: a Docker web service plus a PostgreSQL database in Frankfurt.
In Render choose **New → Blueprint**, pick this repository and apply. Every push to `main` redeploys.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `APP_SECRET` | Root secret for derived encryption and token keys (required in production) |
| `DEMO_MODE` | `true` enables the seeded demo data and demo tools. Never set it on a real-money environment. |
| `METRICS_TOKEN` | Optional bearer token for `/metrics` |
| `PII_ENC_KEYS` | Optional extra PII encryption keys, `"2:<base64 32 bytes>,..."`; the highest encrypts new data |
| `PII_ENC_ACTIVE` | Optional: the key version that encrypts new data, for staged rollouts |
| `PII_HASH_KEY` | Optional base64 32-byte key for national ID hashes; pin it before rotating `APP_SECRET` |
| `PII_REENCRYPT_BATCH` | Rows the re-encryption job moves per run (default 500) |

Secrets come from the host's secret store, never from the repository. `docs/SECRETS.md` lists
every secret and how to rotate it; CI runs gitleaks on every push, and
`pip install pre-commit && pre-commit install` runs it before each commit.

## Monitoring

Alert rules, a Grafana dashboard and a local Prometheus/Alertmanager/Grafana stack live in
`infra/`; see `infra/README.md` for how to run them and the alert runbook.

## Simulated integrations

M-Pesa (Daraja STK push and B2C), the SMS/email provider and the KYC partner are simulated in
`apps/api/src/mpesa.ts`, `apps/api/src/notify.ts` and `apps/api/src/modules/auth.ts`. The real
integrations replace those senders; callbacks, idempotency and ledger postings stay as they are.
With no partner variables set, the simulators run exactly as before.

### M-Pesa (Safaricom Daraja)

Set the core variables to switch STK push from the simulator to Daraja (`apps/api/src/daraja.ts`).
A partial set stops the server at start-up and names what is missing.

| Variable | Purpose |
|---|---|
| `MPESA_ENV` | `sandbox` (default) or `production`. Production refuses `DEMO_MODE=true` and requires B2C. |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` | Daraja app credentials (OAuth) |
| `MPESA_SHORTCODE` | Paybill, or the Buy Goods store number, used for STK push |
| `MPESA_PASSKEY` | Lipa Na M-Pesa Online passkey for that shortcode |
| `MPESA_TRANSACTION_TYPE` | `CustomerPayBillOnline` (default) or `CustomerBuyGoodsOnline` |
| `MPESA_PARTY_B` | Till number for Buy Goods (defaults to `MPESA_SHORTCODE`) |
| `MPESA_ACCOUNT_REFERENCE` | Shown on the customer's prompt, max 12 chars (default `WalletPro`) |
| `PUBLIC_BASE_URL` | Public https origin Safaricom calls back, e.g. `https://app.walletpro.co.ke` |
| `MPESA_B2C_SHORTCODE` | B2C (disbursement) shortcode |
| `MPESA_B2C_INITIATOR_NAME` | B2C API initiator username |
| `MPESA_B2C_SECURITY_CREDENTIAL` | Initiator password encrypted with Safaricom's certificate (base64), or set `MPESA_B2C_INITIATOR_PASSWORD` + `MPESA_B2C_CERT` (PEM) and it is computed |
| `MPESA_B2C_COMMAND_ID` | `BusinessPayment` (default), `SalaryPayment` or `PromotionPayment` |
| `MPESA_CALLBACK_IPS` | Optional allowlist for callbacks: `safaricom` (published list) or comma-separated IPs |
| `MPESA_TRUSTED_PROXY_HOPS` | Proxies in front of the app (default 1, e.g. Render). The allowlist checks the address that many hops back, so a forged `X-Forwarded-For` is ignored. Use 0 with no proxy. |
| `MPESA_STK_QUERY_AFTER_SECONDS` | Query Daraja about STK requests with no callback after this long (default 120) |

Callback URLs (each carries a secret `?key=` derived from `APP_SECRET`; the server builds them):
`/api/mpesa/stk/callback`, `/api/mpesa/b2c/result`, `/api/mpesa/b2c/timeout`. Every callback is
kept in `mpesa_callbacks`. B2C payouts are sent only after the debit commits, at most once.
M-Pesa moves whole shillings, so amounts with cents are refused while Daraja is on.

**Statements for reconciliation.** In the ops console (Reconciliation → *Import M-Pesa statement*),
or `POST /api/ops/statements/mpesa` with `{ csv, fileName }`, import the Organisation statement CSV
exported from the M-Pesa org portal (one per shortcode: collections paybill and B2C). Completed
customer payments and B2C payouts become `partner_statement_lines` keyed by the ledger's reference;
charges and transfers are skipped; re-importing is harmless. Then reconciliation runs as before.
