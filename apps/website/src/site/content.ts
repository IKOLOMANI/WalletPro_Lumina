/*
 * Resource hub content. Guides are plain HTML strings written by the WalletPro team
 * (never user input), rendered with the .prose-lumina styles.
 */

export type Guide = { slug: string; title: string; summary: string; category: string; minutes: number; body: string };

export const CATEGORIES = ["Getting started", "Money safety", "Loans", "Savings", "Running your chama"] as const;

export const GUIDES: Guide[] = [
  {
    slug: "start-a-chama",
    title: "How to start a chama on WalletPro",
    summary: "From sign-up to your first contribution: accounts, officials, invitations and the monthly amount.",
    category: "Getting started",
    minutes: 5,
    body: `
<p>Starting a chama on WalletPro takes one person about ten minutes. The rest of the group joins with a link.</p>
<h2>1. Create your account</h2>
<p>Sign up with your Safaricom, Airtel or Telkom number. We text you a 6-digit code to confirm it. Then add your name, national ID number and date of birth exactly as they appear on your ID, and choose a 4-digit PIN.</p>
<p>Before you can join a group or move money, we verify your identity with a photo of your ID and a selfie. This usually takes a few seconds. It's what lets every member trust that the people in the group are who they say they are.</p>
<h2>2. Create the group</h2>
<ul>
<li><strong>Name and purpose.</strong> For example, "Tumaini Self Help Group: monthly savings and school fees loans".</li>
<li><strong>Contribution.</strong> The amount each member pays and how often, for example KES 2,000 monthly. Members can always pay more.</li>
</ul>
<h2>3. Invite members</h2>
<p>Share the invite link on your WhatsApp group, or invite people one by one by phone number; they get an SMS. A link works for 7 days and you can revoke it at any time. People who aren't on WalletPro yet can sign up from the link.</p>
<h2>4. Fill the three official seats</h2>
<p>Every group has a <strong>Chairperson</strong>, a <strong>Treasurer</strong> and a <strong>Secretary</strong>. The person who creates the group starts as Chairperson and nominates the other two. Each nominee must accept. The group becomes active when all three seats are filled, because no money can leave without all three.</p>
<blockquote>Tip: choose officials who are reachable on their phones. Payout requests expire if they aren't approved within 72 hours.</blockquote>
<h2>5. Make the first contribution</h2>
<p>Tap <strong>Contribute</strong>, check the amount and tap <strong>Pay with M-Pesa</strong>. Your phone shows the M-Pesa prompt; enter your M-Pesa PIN there. The group balance updates for everyone as soon as M-Pesa confirms, and every member gets an SMS.</p>
`,
  },
  {
    slug: "three-official-approvals",
    title: "How three-official approvals keep your money safe",
    summary: "Why no single person can move the group's money, what 'on hold' means, and what happens if someone says no.",
    category: "Money safety",
    minutes: 4,
    body: `
<p>In many chamas, one person holds the money and everyone else hopes it's still there. On WalletPro, no single person, not even the Chairperson, can move the group's money.</p>
<h2>How a payout works</h2>
<ol>
<li>An official creates a request: the amount, who receives it (an M-Pesa number, a member's WalletPro wallet or a bank account) and the reason.</li>
<li>The amount is put <strong>on hold</strong>. It still belongs to the group, but it can't be used for anything else while the officials decide. The group wallet shows it separately as "On hold".</li>
<li>Each of the three officials approves on their own phone. Everyone in the group can see who has approved and when.</li>
<li>After the third approval, the money is sent straight away and every member gets an SMS.</li>
</ol>
<h2>If someone says no</h2>
<p>Any official can reject a request, but they must give a reason, and every member can see it. The hold is released at once and the money is available again.</p>
<h2>If nobody acts</h2>
<p>Requests expire after <strong>72 hours</strong>. When a request expires, the hold is released automatically. Nothing is paid out by default.</p>
<h2>If a payout fails</h2>
<p>Sometimes M-Pesa can't complete a payment, for example if the number is wrong. The money goes straight back into the group wallet and every member sees the reason.</p>
<blockquote>Loans and pot withdrawals follow the same rule: all three officials must release the money.</blockquote>
`,
  },
  {
    slug: "group-loans",
    title: "Group loans: voting, limits and repayments",
    summary: "How members borrow from the group, how the vote works, and a worked example of reducing-balance interest.",
    category: "Loans",
    minutes: 6,
    body: `
<p>Members can borrow from their group's pool. The group sets the rules; WalletPro makes sure they're followed and that everyone can see each loan.</p>
<h2>1. Apply</h2>
<p>In the group, tap <strong>Borrow</strong>, enter the amount, the number of months and what it's for. You see the monthly payment and the total interest before you send it. WalletPro checks the group's rules as you type, for example:</p>
<ul>
<li>you can't have another loan in progress in the same group, and</li>
<li>the group can lend up to <strong>half of its free balance</strong>, less loans already out.</li>
</ul>
<p>You can also agree, if you want to, that an amount more than 30 days overdue may be taken from your WalletPro savings. It's optional and only used if you tick it.</p>
<h2>2. Members vote</h2>
<p>Members have <strong>72 hours</strong> to vote. A loan passes when at least half of the members vote and most of those votes are For.</p>
<h2>3. Officials release</h2>
<p>A loan that passes still needs all three officials to release the money, like any payout.</p>
<h2>4. Repay with M-Pesa</h2>
<p>Interest is charged on the <strong>reducing balance</strong>: each month you pay interest only on what you still owe. Here's an example of KES 10,000 at 12% a year over 6 months:</p>
<table>
<thead><tr><th>Month</th><th>Payment</th><th>Interest</th><th>Principal</th></tr></thead>
<tbody>
<tr><td>1</td><td>KES 1,725.48</td><td>KES 100.00</td><td>KES 1,625.48</td></tr>
<tr><td>2</td><td>KES 1,725.48</td><td>KES 83.75</td><td>KES 1,641.73</td></tr>
<tr><td>3</td><td>KES 1,725.48</td><td>KES 67.33</td><td>KES 1,658.15</td></tr>
<tr><td>…</td><td colspan="3">Total repaid KES 10,352.91, of which interest KES 352.91</td></tr>
</tbody>
</table>
<p>Late payments can carry a penalty set by the group. Every member sees the group's loans, so the whole group knows the money is coming back.</p>
<blockquote>Each group sets its own interest rate, term and penalty, within limits WalletPro sets for everyone's protection.</blockquote>
`,
  },
  {
    slug: "savings-interest-and-tax",
    title: "Understanding savings interest and withholding tax",
    summary: "How daily interest, monthly payment and the 15% withholding tax show up on your statement.",
    category: "Savings",
    minutes: 3,
    body: `
<p>Personal savings on WalletPro are your own money, separate from any group. Here's how the interest on them works.</p>
<h2>Daily interest, paid monthly</h2>
<p>Interest is worked out every day on your balance and paid into your account once a month, after the month ends.</p>
<h2>Withholding tax</h2>
<p>Kenyan law requires <strong>15% withholding tax</strong> on interest. We deduct it before paying the interest and show it on your statement, so you can see the gross interest, the tax and the net amount credited.</p>
<h2>An example</h2>
<p>Using an example rate of 7% a year on KES 20,000 for a 30-day month:</p>
<table>
<tbody>
<tr><td>Gross interest</td><td>KES 115.07</td></tr>
<tr><td>Withholding tax (15%)</td><td>−KES 17.26</td></tr>
<tr><td><strong>Net credited</strong></td><td><strong>KES 97.81</strong></td></tr>
</tbody>
</table>
<p>The rates on offer are shown in the app when you open an account. Some accounts let you withdraw any time; others pay more but lock your money for a set period.</p>
`,
  },
  {
    slug: "running-a-transparent-chama",
    title: "Running a transparent chama: a checklist for officials",
    summary: "Simple habits that prevent disputes: agreed rules, clear roles, regular reviews and written reasons.",
    category: "Running your chama",
    minutes: 5,
    body: `
<p>Software helps, but trust comes from how a group is run. These habits are what well-run chamas have in common.</p>
<h2>Agree the rules in writing</h2>
<ul>
<li>The contribution amount, how often, and what happens when someone pays late.</li>
<li>Who can borrow, how much, the interest rate and the penalty.</li>
<li>How officials are chosen and replaced, and how a member leaves.</li>
</ul>
<p>Put your loan rules into WalletPro so they're applied the same way to everyone.</p>
<h2>Know what each official does</h2>
<ul>
<li><strong>Chairperson:</strong> leads meetings and keeps the group to its rules.</li>
<li><strong>Treasurer:</strong> watches the money, follows up late contributions and loan repayments.</li>
<li><strong>Secretary:</strong> keeps minutes and records decisions.</li>
</ul>
<p>On WalletPro all three must approve any payout, so each one is a real check on the others.</p>
<h2>Review the numbers together</h2>
<p>At each meeting, open the group wallet together: the balance, what's on hold, what's lent out and who has paid this month. Download the group statement (CSV or PDF) for your records.</p>
<h2>Always write the reason</h2>
<p>Every payout request and every rejection carries a reason. Short, clear reasons ("Welfare: Amina's mother's hospital bill") prevent most arguments later.</p>
`,
  },
  {
    slug: "stay-safe-from-scams",
    title: "Stay safe from M-Pesa and chama scams",
    summary: "What WalletPro will never ask you for, and how to spot fake messages and calls.",
    category: "Money safety",
    minutes: 3,
    body: `
<blockquote><strong>WalletPro will never ask for your WalletPro PIN, your M-Pesa PIN or an SMS code</strong>, by phone, SMS, WhatsApp or email. Anyone who asks is not us.</blockquote>
<h2>Common tricks</h2>
<ul>
<li><strong>"Wrong number" refunds:</strong> someone says they sent you money by mistake and asks you to send it back. Check your M-Pesa balance and statement yourself first.</li>
<li><strong>Fake officials:</strong> a message claims to be from your chama's treasurer and asks you to pay to a personal number. On WalletPro, you contribute from inside the app; the M-Pesa prompt always names WalletPro.</li>
<li><strong>Urgent account problems:</strong> "Your account will be closed unless…". We don't send messages like that.</li>
</ul>
<h2>Good habits</h2>
<ul>
<li>Only enter your M-Pesa PIN on the official M-Pesa prompt on your own phone.</li>
<li>Use a PIN that isn't your birthday, 1234 or repeated digits.</li>
<li>WalletPro signs you out after 15 minutes without activity. Don't share your phone while you're signed in.</li>
</ul>
<h2>If something looks wrong</h2>
<p>Contact us at <a href="mailto:support@walletpro.com">support@walletpro.com</a> or call <a href="tel:+254718209018">+254 718 209 018</a>. Every money movement on WalletPro is recorded in a log that can't be edited or deleted, so we can trace exactly what happened.</p>
`,
  },
];

export const FAQ: { q: string; a: string; topic: string }[] = [
  { topic: "Getting started", q: "Who can use WalletPro?", a: "Anyone in Kenya with a mobile number and a national ID. You need to verify your identity before you can join a group or move money." },
  { topic: "Getting started", q: "How many people do we need to start a group?", a: "At least three, because every group needs a Chairperson, a Treasurer and a Secretary before it becomes active." },
  { topic: "Getting started", q: "Are there any fees?", a: "Any charge for moving money is shown in the app before you confirm the payment, so you never pay something you didn't see first." },
  { topic: "Contributions", q: "How do I contribute?", a: "Open your group, tap Contribute and confirm the amount. M-Pesa sends a prompt to your phone; enter your M-Pesa PIN there. The balance updates once M-Pesa confirms, and every member gets an SMS." },
  { topic: "Contributions", q: "What if the M-Pesa payment fails?", a: "Nothing is added and no money is taken. The app tells you why (for example, a low M-Pesa balance) and you can try again." },
  { topic: "Payouts and approvals", q: "Can the Chairperson take money out alone?", a: "No. Every payout, loan release and pot withdrawal needs all three officials to approve." },
  { topic: "Payouts and approvals", q: "What happens if an official is away?", a: "A request waits up to 72 hours, then expires and the money is released back to the group. If an official will be away for long, the group can fill the seat with someone else." },
  { topic: "Loans", q: "How much can I borrow?", a: "It depends on your group's rules. A group can lend up to half of its free balance, less loans already out, and you can have only one loan at a time in each group. The app shows whether you qualify as you type." },
  { topic: "Loans", q: "Who decides whether I get a loan?", a: "Your group's members vote for 72 hours. Then all three officials release the money." },
  { topic: "Savings", q: "Is my personal savings account part of my group?", a: "No. Personal savings are your own money, separate from any group. Only you can save or withdraw." },
  { topic: "Savings", q: "When is interest paid?", a: "Interest is calculated daily and paid monthly, after 15% withholding tax. Your statement shows the gross interest, the tax and the net amount." },
  { topic: "Safety", q: "How is my information protected?", a: "Your national ID number is stored encrypted, you sign in with a PIN, and you're signed out after 15 minutes of inactivity. Every change to money or membership is written to a log that can't be edited." },
  { topic: "Safety", q: "Will WalletPro ever ask for my PIN?", a: "Never. Not by phone, SMS, WhatsApp or email. Report anyone who asks." },
];

export const GLOSSARY: [string, string][] = [
  ["Chama", "A group of people who save and invest together, usually with regular contributions."],
  ["Officials", "The Chairperson, Treasurer and Secretary. All three must approve money leaving the group."],
  ["On hold", "Money set aside for a payout that is waiting for approvals. It can't be spent on anything else until the request ends."],
  ["Lent out", "Group money currently out on loan to members. It returns to the wallet as members repay."],
  ["Pot", "A group savings target inside the group wallet, for example a December party or a land deposit."],
  ["Reducing balance", "Interest charged only on the amount you still owe, so it falls each month as you repay."],
  ["Withholding tax", "Tax deducted from interest before it is paid to you. In Kenya it is 15% on savings interest."],
  ["Savings offset", "Your optional consent for an amount more than 30 days overdue on a loan to be taken from your savings."],
  ["STK push", "The M-Pesa prompt that appears on your phone asking for your M-Pesa PIN to confirm a payment."],
];
