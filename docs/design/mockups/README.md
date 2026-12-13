# Mock-ups — "Lumina" direction

Static HTML built with the same Tailwind the app uses, so class names map 1:1 to `apps/web`.

| Screen | Mobile 390 | Mobile 360 | Desktop 1366 |
|---|---|---|---|
| Home (Wanjiku) | `screenshots/home-m.png` | `screenshots/home-s.png` | `screenshots/home-d.png` |
| Group (Otieno, treasurer) | `screenshots/group-m.png` | `screenshots/group-s.png` | `screenshots/group-d.png` |
| Approvals (Otieno) | `screenshots/approvals-m.png` | `screenshots/approvals-s.png` | `screenshots/approvals-d.png` |

Edit `src/*.html` (icons as `<i data-i="lucide-name" class="h-5 w-5"></i>`, nav as `<!--SIDEBAR:Home-->` / `<!--NAV:Home-->`), then from the repo root:

```sh
node docs/design/mockups/build.js   # inlines Lucide icons, compiles mockups.css
```

Open `home.html`, `group.html`, `approvals.html` in a browser. Fonts load from Google Fonts here; the app self-hosts them.

## Full journey boards (phone screens, 390 × 844)

Each board shows one flow left to right. Board images: `screenshots/journey-N-*.png`; single screens: `screenshots/journey/jN-NN-*.png`.

| Board | Screens |
|---|---|
| `journey-1-onboarding.html` | Welcome · phone number · enter code · your details · create PIN · verify identity |
| *(core)* `home.html`, `group.html`, `approvals.html` | Home · Group · Approvals (phone, 360 and desktop) |
| `journey-2-contribute.html` | Amount (prefilled) · check your phone · added · not completed |
| `journey-3-approvals.html` | Request a payout · reject needs a reason · third approval → sent · members vote on a loan |
| `journey-4-money.html` | Money → Savings · statement · Money → Loans · loan detail · borrow |
| `journey-5-groups-account.html` | Groups · start a chama · invite members · join with a link · notifications · profile + demo tools |
| `journey-6-signin-ops.html` | Sign in · operations overview (desktop) |

Not drawn (restyle with the same components, spec in `screens/`): ops KYC, ledger, reconciliation, monitoring, products, settings, audit and messages tabs; group Members tab, Pots and Loan rules sheets; error and empty states (spec'd in `system.md`).

## My wallet (SCRUM-104, 13 Dec 2026)

| Page | Screens |
|---|---|
| `wallet-home.html` | Home with the debit-card-style wallet card (`screenshots/wallet-home-m/-s/-d.png`) |
| `wallet-tab.html` | Wallet tab: card, actions, on hold, wallet number, Loans, transactions (`screenshots/wallet-tab-m/-s/-d.png`) |
| `journey-7-wallet.html` | Card states · Add money M-Pesa · Add money Bank · Withdraw · Passcode · Pending · Sent · Failed (`screenshots/journey-7-wallet.png`, single frames `screenshots/journey/j7-*.png`) |

The nav item "Money" is now "Wallet" in every mock-up (build.js).
