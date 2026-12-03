# Demo day checklist (CEO demo, today 3 December, 7 pm Nairobi)

One page. The script itself is [`DEMO.md`](DEMO.md); this is what to do around it.

**Demo link:** <https://walletpro-lumina.onrender.com>

## Before the demo (merge freeze from 5 pm Nairobi)
- [ ] **Freeze merges.** Render deploys every merge to `main` straight to the demo service. After the
      final demo-fix merge, merge nothing until the demo is over.
- [ ] Check CI on `main` is green, including the `e2e` job (the whole DEMO.md walkthrough at phone and
      desktop size).
- [ ] In the Render dashboard, check that the web service and the free PostgreSQL database are both
      **available** (free databases have an expiry date; it is shown on the database page).
- [ ] Do not add M-Pesa, SMS or KYC credentials to the demo service. Everything must stay simulated.

## 30 minutes before
1. Open the demo link. On the free plan it sleeps when idle: **the first load can take about a minute.**
   Keep the tab open from now on.
2. **Reset the demo data** (rehearsals and time passing use it up: the loan vote and the welfare payout
   only stay open for 72 hours from seeding, and the clock can only move forward):
   sign in as **David** (`0700 000 007`, PIN `1357`) → **Demo** → **Clock & jobs** → **Reset demo data** →
   tap again to confirm. You are signed out; that is expected.
3. Sign in as **Wanjiku** (`0700 000 001`, PIN `1357`). Check: Umoja Women Chama shows **Requests 1**
   and **Votes 1**. Do **not** rehearse any further on this link, or the demo data is used up again.
4. Phone: rotate lock on, brightness up, notifications off. Laptop: browser zoom 100 %, window
   narrowed (or phone mirrored).

## One minute before
- Reload the link once so the server is awake.

## Personas (every PIN is **1357**)
| Phone | Persona | Used in |
|---|---|---|
| 0700 000 001 | Wanjiku Kamau, Chairperson | 1, 2, 3, 4 |
| 0700 000 002 | Otieno Ochieng, Treasurer | 2, 3 |
| 0700 000 003 | Amina Hassan, Secretary | 2, 3 |
| 0700 000 004 | Brian Mwangi, member with a loan vote | 3 |
| 0700 000 005 | Grace Njeri, member in arrears | 4 |
| 0700 000 007 | David Kiprop, Admin + Ops | 5, reset |
| 0700 000 008 | Peter Kariuki, waiting in KYC review | 5 |

Switch person any time with the black **Demo** button. Simulated M-Pesa PIN: any 4 digits.

## If time runs short (12 minutes planned)
Skip, in this order — nothing later depends on them:
1. §6 live sign-up (2 min)
2. §2.4 failed payout (1 min)
3. §5.4 reconciliation exception and §5.5 audit log (1 min)
4. §3.4 eligibility rule (30 s)

Do **not** skip §4.1 (leaving a payout waiting) if you will show expiry in §4.2.
Do **not** press **+73 hours** before §3: it closes Brian's loan vote.

## If something goes wrong
| Problem | What to do |
|---|---|
| Link still loading after 90 s | Reload once. If Render shows an error page, switch to the fallback below. |
| A step shows the wrong data (vote closed, request expired) | The data was used up. Admin reset (above) takes about 10 s, then restart from §1 (everything goes back to the start). |
| "Session expired" | 15-minute idle timeout. Tap the persona under **Demo personas** on the sign-in page; no PIN needed. |
| A payout stays on "Sending…" | Wait 5 s; it completes on its own. Opening the request also refreshes it. |

**Fallback: run it on the laptop** (needs Node 22 and PostgreSQL 16; set it up well before the demo):
```sh
createdb -h 127.0.0.1 -U postgres walletpro   # once
npm ci && npm run build
DATABASE_URL=postgres://postgres@127.0.0.1:5432/walletpro PORT=3001 npm start   # DEMO_MODE is on outside production
```
Open <http://localhost:3001>. Demo data seeds on the first start. The same script and personas apply.

## Afterwards
- Lift the merge freeze. Reset the demo data again if anyone else will use the link.
