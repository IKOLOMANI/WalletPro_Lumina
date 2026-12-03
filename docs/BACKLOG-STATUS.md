# Backlog status (Jira project SCRUM)

Status of each backlog item in this repository's MVP. "Built" means implemented and covered by the
automated tests in `apps/api/test` (56 tests against real PostgreSQL) unless marked otherwise.
Third-party services are **simulated** behind one function each until contracts and credentials exist.

| Ticket | Item | Status | Notes |
|---|---|---|---|
| SCRUM-5 | BL-001 Repos, CI/CD, environments | Partly built | Monorepo, GitHub Actions CI, Render blueprint (`render.yaml`) deploys `main` to a staging/demo service. CI also runs the DEMO.md Playwright walkthrough (iPhone + desktop). Production environment and the hosting decision (proposal "option A") still to confirm. |
| SCRUM-6 | BL-002 Ledger migrations | Built | `V002__ledger.sql`: zero-sum at commit, no overdrafts, append-only. Written fresh — earlier V001–V005 files were not in a repository. |
| SCRUM-7 | BL-003 Gateway, auth middleware, RBAC | Built | Deny-by-default route policy (start-up fails for an unprotected route), KYC gate, platform roles. |
| SCRUM-8 | BL-004 Append-only audit log | Built | Database triggers write audit rows for money and membership changes; update/delete rejected. |
| SCRUM-9 | BL-005 Logging, metrics, alerts | Partly built | Structured logs, Prometheus `/metrics` (ledger imbalance, callback failures, stuck payouts). Alertmanager/Grafana not deployed. |
| SCRUM-10 | BL-006 Secrets and keys | Partly built | Secrets only in environment (Render generates `APP_SECRET`); per-purpose derived keys. Managed secret store/KMS and rotation schedule pending hosting decision. |
| SCRUM-11 | BL-010 OTP sign-up | Built (SMS simulated) | 5-minute expiry, fresh code on resend, 30 s cooldown, 5 attempts. Real SMS provider contract pending. |
| SCRUM-12 | BL-011 Profile, duplicate checks | Built | Duplicate national ID / phone rejected with a clear message. |
| SCRUM-13 | BL-012 PIN, sessions | Built except biometrics | Salted scrypt hash, 15-minute idle timeout, lockout after 5 wrong PINs. Biometric sign-in needs the native app. |
| SCRUM-14 | BL-013 KYC integration | Built (partner simulated) | No group/money actions until Verified; webhook with signature. |
| SCRUM-15 | BL-014 KYC retries, review queue | Built | 3 attempts then manual review; "decide by" next business day shown to reviewers. |
| SCRUM-16 | BL-015 Ops KYC review | Built | Decisions logged with a reason; viewing a full ID is itself audited. |
| SCRUM-17–23 | BL-020–026 Groups | Built | Pending Officials, invites (phone/link, 7-day expiry, revoke, survive registration), no data to non-members, 3 officials activate, leave, governance votes. |
| SCRUM-24 | BL-030 M-Pesa STK contributions | Built (simulator) | Daraja-shaped callbacks; balance changes only on confirmed callback; duplicates credit once. |
| SCRUM-25 | BL-031 Ledger posting and balances | Built | Row locks in id order; idempotency keys; balance = sum of entries (checked in tests and `/metrics`). |
| SCRUM-26–29 | BL-032–035 History, reversals, export, notifications | Built | Same list for all members; linked reversals; CSV/PDF export; in-app + SMS/email outbox (push needs the native app). |
| SCRUM-30–35 | BL-040–045 Outflows | Built (payout partner simulated) | Group Requests list now refreshes until a payout completes or fails (PR #9). Limits, 1 approval per seat, rejection closes, 72 h expiry, reservations, failed payout returns funds with reason, member transfers. |
| SCRUM-36–40 | BL-050–054 Savings | Built | Effective-dated rates, daily accrual to the cent, monthly credit net of withholding tax (15% placeholder — confirm with adviser), statements, pots. |
| SCRUM-41–49 | BL-060–068 Loans | Built | Caps, eligibility with 50% rule, 72 h vote with 50% quorum, 3-official release, flat/reducing schedules, allocation penalty→interest→principal, reminders, 30-day flag, consented offset. |
| SCRUM-50 | BL-070 Encrypt personal data | Built | National ID = keyed hash + AES-256-GCM ciphertext with a key-version byte. Scheduled rotation pending KMS. |
| SCRUM-51 | BL-071 Daily reconciliation | Built | Runs every few minutes; exceptions notify ops immediately. |
| SCRUM-52 | BL-072 Consent, DSR, retention | Built | Consent per purpose, data export, erasure request, daily retention job. |
| SCRUM-53 | BL-073 Monitoring and STR | Built | 3 rules; STR filing with reference, audited. |
| SCRUM-54 | BL-074 WCAG 2.1 AA audit | Automated audit passed | axe-core (WCAG 2.0/2.1 A and AA) on 11 key screens, light and dark: 0 violations after fixing contrast and progress-bar labels. Now enforced on 13 screens at iPhone and desktop sizes by the e2e suite (`apps/web/e2e`), which found and fixed 3 more serious issues (PR #9). A manual screen-reader pass is still recommended. |
| SCRUM-55 | BL-075 Load test | First pass | 2,000 requests at 25 concurrent on demo data: balance read p95 48 ms (target 500 ms), history first page p95 36 ms (target 1 s). Needs a rerun at the section 4.7 volumes, which are not in this repository. |
| SCRUM-56–60 | BL-080–084 Web app and admin console | Built | Phone fix: sheets opened from the header (Demo panel) were off-screen (PR #9). Mobile-first, desktop layout, 2-tap approvals, savings/loan screens, ops/admin console. |
| SCRUM-61 | BL-090 Legal and licensing sign-off | Needs counsel | Not a code task. Lending should not go live before it. |
| SCRUM-62 | BL-091 Security review and pen test | Needs a vendor | Not a code task. |
| SCRUM-63 | BL-092 Beta pilot with three groups | After go-live readiness | Not a code task. |
| SCRUM-64 | BL-093 7% default rate | Built | Default for new products; per-product override in admin. |
| SCRUM-65 | BL-094 Interest funding sign-off | Switch built | `interest_crediting_enabled` is **off** by default; the demo turns it on. Finance must sign off before real balances. |

End-to-end: `apps/web/e2e` runs every step of `docs/DEMO.md` at iPhone and desktop sizes (24 passing, 2 Dec 2026).
