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

### SMS (Africa's Talking) and the outbox sender

`message_outbox` is the source of truth for SMS and email. With no provider configured, rows are
written as `sent` by the simulator (the demo SMS inbox reads them). With a provider, rows start
`queued`; the outbox worker (`apps/api/src/messaging.ts`, polls every `OUTBOX_POLL_MS`, default
3000) sends them, retries transient failures with backoff (1, 2, 4 … minutes, up to
`OUTBOX_MAX_ATTEMPTS`, default 6) and records `sent` → `delivered` / `failed` from delivery reports.
OTP messages expire with the code and are never sent late. Message bodies are never logged.

| Variable | Purpose |
|---|---|
| `AT_USERNAME` | Africa's Talking app username (`sandbox` uses the sandbox host) |
| `AT_API_KEY` | API key for that app |
| `AT_SENDER_ID` | Registered alphanumeric sender ID or shortcode (optional; AT default otherwise) |
| `AT_DLR_KEY` | Secret you choose; register `<public URL>/api/sms/delivery?key=<AT_DLR_KEY>` as the delivery report callback |

Email has no provider yet and stays simulated.
