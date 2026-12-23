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
| `BANK_PAYIN_BANK_NAME`, `BANK_PAYIN_ACCOUNT_NAME`, `BANK_PAYIN_ACCOUNT_NUMBER` | Where members send bank transfers into their wallets. All three are required; `BANK_PAYIN_BRANCH` and `BANK_PAYIN_SWIFT` are optional. There are no defaults: until set, bank deposits are unavailable (demo mode shows obviously fake details). |
| `METRICS_TOKEN` | Optional bearer token for `/metrics` |
| `PII_ENC_KEYS` | Optional extra PII encryption keys, `"2:<base64 32 bytes>,..."`; the highest encrypts new data |
| `PII_ENC_ACTIVE` | Optional: the key version that encrypts new data, for staged rollouts |
| `PII_HASH_KEY` | Optional base64 32-byte key for national ID hashes; pin it before rotating `APP_SECRET` |
| `PII_REENCRYPT_BATCH` | Rows the re-encryption job moves per run (default 500) |
| `WEBAUTHN_RP_ID` | Passkey sign-in: the site's domain, e.g. `walletpro.co.ke`. Required outside demo mode for passkeys |
| `WEBAUTHN_ORIGINS` | Passkey sign-in: comma-separated URLs the app is served from, e.g. `https://app.walletpro.co.ke` |
| `WEBAUTHN_RP_NAME` | Name shown in the passkey prompt (default `WalletPro Lumina`) |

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

**Payouts fail closed.** The M-Pesa and bank payout simulators run only in demo mode. Outside demo mode a withdrawal or a
group payout is refused (`503 payouts_unavailable`, before any hold or debit) unless a real adapter has registered its rail
with `registerRealRail()` in `apps/api/src/rails.ts`. There is no setting that turns the simulator on elsewhere.
