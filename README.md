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

## Deploy (staging / demo)

`render.yaml` is a Render blueprint: a Docker web service plus a PostgreSQL database in Frankfurt.
In Render choose **New → Blueprint**, pick this repository and apply. Every push to `main` redeploys.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `APP_SECRET` | Root secret for derived encryption and token keys (required in production) |
| `DEMO_MODE` | `true` enables the seeded demo data and demo tools. Never set it on a real-money environment. |
| `METRICS_TOKEN` | Optional bearer token for `/metrics` |

## Simulated integrations

M-Pesa (Daraja STK push and B2C), the SMS/email provider and the KYC partner are simulated in
`apps/api/src/mpesa.ts`, `apps/api/src/notify.ts` and `apps/api/src/modules/auth.ts`. The real
integrations replace those senders; callbacks, idempotency and ledger postings stay as they are.

### KYC partner (Smile ID)

`apps/api/src/kyc.ts` defines a `KycProvider` adapter. With no `SMILE_*` variables the simulated
partner runs as before. With them, `/api/kyc/submit` uploads the ID details, ID photo and selfie
to Smile ID (Biometric KYC, or Document Verification with `SMILE_JOB_TYPE=6`). The result callback
must carry the URL key and a valid Smile ID signature, and the decision is re-read from Smile ID's
signed `job_status` before it is applied. A job polls checks whose callback never came. Results map
to passed / failed (with a reason the member can act on) / manual review / partner error (attempt
not counted). Images and ID numbers are never stored in plain text or logged.

| Variable | Purpose |
|---|---|
| `SMILE_PARTNER_ID` | Smile ID partner ID |
| `SMILE_API_KEY` | Smile ID API key (signs requests, verifies callbacks) |
| `SMILE_ENV` | `sandbox` (default) or `production`; production refuses `DEMO_MODE=true` |
| `SMILE_JOB_TYPE` | `1` Biometric KYC (default) or `6` Document Verification |
| `SMILE_ID_TYPE` | ID type sent to Smile ID (default `NATIONAL_ID`) |
| `PUBLIC_BASE_URL` | Public https origin; the callback is `<PUBLIC_BASE_URL>/api/kyc/smile-id/callback?key=…` (built by the server) |
