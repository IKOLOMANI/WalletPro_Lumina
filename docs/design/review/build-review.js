// Builds one readable HTML review document from the 12 Dec screen specs.
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');

const SCREENS = '/home/user/WalletPro_Lumina/docs/design/screens';
const OUT = process.argv[2];
const SPECS = [
  ['signup.md', 'Sign-up'],
  ['signin.md', 'Sign-in'],
  ['home.md', 'Home'],
  ['wallets.md', 'Personal wallets'],
  ['send-money.md', 'Send money'],
  ['p2p-lend.md', 'Peer-to-peer lending'],
  ['payment-status.md', 'Payment status'],
  ['create-group.md', 'Create group & elect the chair'],
];

const CURATED = [
  ['Peer-to-peer lending (needs legal review: DCP licence via Lendbucks)', 's5', [
    'Allowed interest rate range, and whether it is set per month or per year',
    'Allowed loan period and amount (minimum and maximum)',
    'Repayment types allowed (one payment at the end, monthly instalments)',
    'Late fees or penalties, if any, and what happens when a loan is overdue (penalty, credit reporting, collections)',
    'Disclosures the borrower must see (total cost of credit, annual rate)',
    'How long an offer stays open (we suggest 72 hours), and whether the lender can forgive the balance',
    'Whether borrowers can ask a member for a loan, and counter-offers (not in the first version)',
  ]],
  ['Sending money', 's4', [
    'Transfer fees (to a person or a group)',
    'Single-transfer and daily limits',
    'Whether a sent transfer can ever be reversed, and how',
    'Whether unverified members can receive money (the spec assumes not)',
  ]],
  ['Personal wallets', 's3', [
    'Maximum number of wallets per member (we suggest 10)',
    'Whether moving money between your own wallets can ever carry a fee (we suggest never)',
  ]],
  ['Payment status and reminders', 's6', [
    'How many days before the due date to remind members (we suggest 3)',
    'Whether payments into pots count towards "paid"',
    'Any late penalty for contributions (none unless you set one)',
  ]],
  ['Creating a group and electing the chair', 's7', [
    'How long nominations stay open (we suggest 24 hours)',
    'Who can start the election if the founder does not (we suggest any member after 7 days)',
    'Secret ballot (we suggest yes), and whether members can change their vote before it closes (we suggest yes)',
    'Tie rule (we suggest a 24-hour runoff between the tied candidates)',
    'How long a Treasurer or Secretary nomination stays open (we suggest 72 hours)',
    'Existing groups: keep their current officials (we suggest yes)',
  ]],
];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// Collect every "TBC by owner" line so the owner sees all decisions in one list.
const decisions = [];
const sections = SPECS.map(([file, title], i) => {
  const md = fs.readFileSync(path.join(SCREENS, file), 'utf8');
  md.split('\n').forEach((line) => {
    if (/TBC by owner/i.test(line)) decisions.push({ title, id: `s${i}`, text: line.replace(/^[-*>\s|#0-9.]+/, '').replace(/\*\*/g, '').trim() });
  });
  let html = marked.parse(md);
  html = html
    .replace(/\[API\]/g, '<span class="chip api">needs backend</span>')
    .replace(/TBC by owner/gi, '<span class="chip tbc">TBC by owner</span>');
  return `<section id="s${i}"><p class="kicker">Spec ${i + 1} of ${SPECS.length} · <code>${file}</code></p>${html}<p class="top"><a href="#top">Back to top ↑</a></p></section>`;
});

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>WalletPro Lumina — design specs for review (12 Dec 2026)</title>
<style>
:root{--brand:#283489;--brand-900:#171D4F;--brand-50:#EEF0FB;--gold:#F5B941;--gold-50:#FFF8E6;--gold-800:#7A4A00;--pos:#0E7A43;--ink:#181715;--ink2:#524F4A;--ink3:#6B6862;--canvas:#F9F8F6;--line:#E9E7E2;--sunken:#F3F2EF}
*{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:var(--brand-900);color:#fff;padding:40px 20px}header .in,main{max-width:860px;margin:0 auto}
header h1{margin:8px 0 6px;font-size:clamp(26px,5vw,38px);line-height:1.15}header p{color:#B9C0EE;margin:0}
.logo{display:inline-flex;align-items:center;gap:10px;font-weight:800}.logo i{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:9px;background:var(--gold);color:var(--brand-900);font-style:normal}
main{padding:24px 20px 60px}
.card{background:#fff;border-radius:16px;padding:20px 22px;box-shadow:0 1px 3px rgba(24,23,21,.08);margin:18px 0}
.toc a{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none;font-weight:600}.toc a:last-child{border:0}.toc span{color:var(--ink3);font-weight:400}
.decisions{background:var(--gold-50);border:1px solid #F8CE6E}.decisions li{margin:8px 0}.decisions a{color:var(--gold-800);font-size:14px}
section{background:#fff;border-radius:16px;padding:8px 22px 18px;box-shadow:0 1px 3px rgba(24,23,21,.08);margin:28px 0;overflow-wrap:anywhere}
.kicker{color:var(--brand);font-weight:700;font-size:14px;margin:18px 0 0}
h1,h2,h3{line-height:1.25}section h1{font-size:28px;margin:6px 0 12px}section h2{font-size:21px;margin-top:28px}section h3{font-size:17px}
table{width:100%;border-collapse:collapse;font-size:14px;display:block;overflow-x:auto}th,td{text-align:left;padding:8px 10px;border-top:1px solid var(--line);vertical-align:top}th{background:var(--sunken)}
code{background:var(--sunken);padding:1px 5px;border-radius:5px;font-size:.9em}pre{background:var(--sunken);padding:12px;border-radius:10px;overflow-x:auto}
blockquote{margin:16px 0;padding:10px 16px;border-left:4px solid var(--gold);background:var(--gold-50);border-radius:8px}
.chip{display:inline-block;font-size:12px;font-weight:700;padding:1px 8px;border-radius:999px;white-space:nowrap;vertical-align:1px}.chip.api{background:var(--brand-50);color:var(--brand)}.chip.tbc{background:var(--gold);color:var(--brand-900)}
.top a{font-size:14px;color:var(--brand)}a{color:var(--brand)}
.legend{font-size:14px;color:var(--ink2)}
@media print{header{-webkit-print-color-adjust:exact;print-color-adjust:exact}section{break-inside:auto;box-shadow:none;border:1px solid var(--line)}}
</style></head><body>
<header id="top"><div class="in"><span class="logo"><i>☀</i>WalletPro Lumina</span>
<h1>Design specs for your review</h1><p>Your new requirements of 12 Dec 2026 · 8 flows · Pull request #31</p></div></header>
<main>
<div class="card"><p style="margin-top:0"><b>How to review:</b> read each flow and check it does what you asked. Then go through the <b>decisions you need to make</b> below; these are the points we deliberately didn't decide for you. Send comments by flow name and section.</p>
<p class="legend"><span class="chip tbc">TBC by owner</span> needs your decision (for lending, after legal review) · <span class="chip api">needs backend</span> needs new server work before it can go live.</p></div>
<div class="card toc"><h2 style="margin-top:0">The 8 flows</h2>${SPECS.map(([f, t], i) => `<a href="#s${i}">${i + 1}. ${t}<span>${f}</span></a>`).join('')}</div>
<div class="card decisions"><h2 style="margin-top:0">Decisions you need to make (${CURATED.reduce((n, g) => n + g[2].length, 0)})</h2>${CURATED.map(([t, id, items]) => `<h3>${esc(t)} <a href="#${id}">read the spec →</a></h3><ol>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`).join('')}</div>
${sections.join('\n')}
</main></body></html>`;
fs.writeFileSync(OUT, page);
console.log('wrote', OUT);
