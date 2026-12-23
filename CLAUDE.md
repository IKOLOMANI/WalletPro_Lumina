# WalletPro Lumina — notes for Claude agents

Social finance for Kenyan chamas: group wallets, three-official approvals, savings, loans.
Jira project **SCRUM** (site mywellnesshealth-team.atlassian.net); ticket status lives in
`docs/BACKLOG-STATUS.md`. Demo script: `docs/DEMO.md`.

## Layout
- `apps/api` — Node 22 + TypeScript + Fastify + PostgreSQL 16. SQL migrations in `apps/api/migrations` (append new `V0NN__*.sql`; never edit an applied one).
- `apps/web` — React + Vite + Tailwind web app (mobile-first) and ops console. Built output is served by the API.
- `apps/website` — marketing site (separate npm project, not in the workspace).

## Commands
```sh
npm install                      # root: installs api + web workspaces
npm run build -w apps/web        # build the web app (the API serves apps/web/dist)
PORT=3001 npm run dev -w apps/api
npm test                         # 56+ API tests; needs database walletpro_test
npm run typecheck -w apps/api && npm run lint -w apps/web
```

Local PostgreSQL in a cloud container (binaries in /usr/lib/postgresql/16/bin; it refuses to run as root):
```sh
mkdir -p /home/user/pgdata && chown postgres:postgres /home/user/pgdata
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D /home/user/pgdata -A trust -U postgres"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/user/pgdata -l /home/user/pgdata/log.txt -o '-k /tmp -h 127.0.0.1' start"
psql -h 127.0.0.1 -U postgres -c "create database walletpro" -c "create database walletpro_test"
```

## Rules that keep the money safe
- Amounts are **integer cents** everywhere. Convert client KES input with `kesAmount()` (`src/money.ts`).
- Every money movement goes through `post()` in `src/ledger.ts`: balanced lines, an idempotency key, accounts locked in id order. Never write `ledger_entries` or `accounts.balance` directly.
- Corrections are `reverse()`, never updates. Ledger and audit tables are append-only (DB triggers).
- Pending outflows hold funds with `reserve()`; release or consume the hold when the request ends.
- Every `/api/*` route must declare `config: { policy }` (see `src/http.ts`); the server refuses to start otherwise. Money and group actions use `{ auth: 'user', kyc: true }`. Group data goes only to active members (`requireMember`, which returns 404).
- Use `tx(actorId, fn)` for writes so audit rows record who acted.
- Third parties are adapters: M-Pesa in `src/mpesa.ts`, SMS/email in `src/notify.ts`, KYC in `src/modules/auth.ts`. Real integrations replace the send step only and must keep callbacks idempotent.
- `DEMO_MODE=true` enables seed data, personas (PIN 1357), simulated SMS inbox and phone, and the clock fast-forward. It must never be on where real money moves.

## Tests
Write tests against the acceptance criteria in the Jira ticket (`apps/api/test/*.test.ts`, real PostgreSQL, helpers in `test/helpers.ts`). Run the full suite before pushing.

## Git and Jira
- Never push to `main`. Work on `agent/<role>/<topic>` branches and open a pull request with the ticket keys in the title, e.g. `SCRUM-24: Daraja STK push adapter`.
- UI work: the **Product Designer** (`.claude/agents/walletpro-designer.md`) writes specs in `docs/design/`; the **Senior Frontend Engineer** (`.claude/agents/walletpro-frontend.md`) builds them in `apps/web`. Every frontend PR gets a design review before the Lead merges it.
- The **Lead** agent (`.claude/agents/walletpro-lead.md`) reviews every pull request and merges only the ones the owner has approved. Other agents never merge.
- Commit messages explain what changed and why, in plain words.
- When a ticket's acceptance criteria are met and tested, add a Jira comment saying what was built and how it was verified. Moving tickets between statuses is the QA agent's job.
- Don't put secrets in code, config or commits. Credentials come from environment variables, which are documented in README.md.
