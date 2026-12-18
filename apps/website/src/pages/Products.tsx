import { ArrowRight, Check, HandCoins, PiggyBank, ShieldCheck, Target, Users, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import Layout from "@/site/Layout";
import { ApprovalCard } from "@/site/PhoneMock";
import { ButtonLink, IconTile, MpesaChip, PageHero, Section, useSeo } from "@/site/ui";
import { SITE } from "@/site/config";

type Product = { id: string; icon: typeof Users; tone?: "brand" | "gold" | "pos" | "mpesa"; name: string; title: string; text: string; points: string[]; guide?: string; visual: JSX.Element };

const PRODUCTS: Product[] = [
  {
    id: "group-wallet", icon: Users, name: "Group wallet",
    title: "One balance your whole chama can see",
    text: "Contributions arrive by M-Pesa and show up for every member the moment M-Pesa confirms. The wallet shows what's available, what's on hold for payouts and what's lent out to members.",
    points: ["Contribute with an M-Pesa prompt. Nothing is added until M-Pesa confirms", "Every member gets an SMS when money moves", "See who has paid this month at a glance", "Download the group statement as CSV or PDF"],
    guide: "start-a-chama",
    visual: (
      <div className="rounded-xl bg-brand-800 p-6 text-white shadow-e3">
        <p className="text-small text-brand-200">Group wallet</p>
        <p className="text-money-xl">KES 185,000</p>
        <div className="mt-4 flex h-2.5 gap-1"><div className="w-[96%] rounded-full bg-white" /><div className="w-[4%] rounded-full bg-gold-400" /></div>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-small">
          <div><dt className="text-brand-200">Available</dt><dd className="font-bold">KES 177,000</dd></div>
          <div><dt className="text-brand-200">On hold</dt><dd className="font-bold">KES 8,000</dd></div>
        </dl>
        <p className="mt-4 border-t border-white/10 pt-3 text-small text-brand-200">Plus <b className="text-white">KES 10,000</b> lent to members</p>
        <div className="mt-5 flex h-12 items-center justify-center gap-2 rounded-md bg-mpesa font-bold"><MpesaChip />Contribute</div>
      </div>
    ),
  },
  {
    id: "approvals", icon: ShieldCheck, name: "Three-official approvals",
    title: "No money leaves without three yeses",
    text: "Payouts to an M-Pesa number, a member or a bank account need the Chairperson, the Treasurer and the Secretary to approve. The money is held while they decide, and every member sees who approved and when.",
    points: ["Funds are held so they can't be spent twice", "Rejecting needs a reason that every member can read", "Requests expire after 72 hours and the hold is released", "If M-Pesa can't pay, the money returns to the wallet"],
    guide: "three-official-approvals",
    visual: <ApprovalCard />,
  },
  {
    id: "loans", icon: HandCoins, name: "Group loans",
    title: "Lend to members, with the group deciding",
    text: "Members apply to borrow from the group's pool. The group votes, the officials release the money, and repayments run on a clear monthly schedule with interest on the reducing balance.",
    points: ["See the monthly payment and total interest before applying", "Members vote for 72 hours; officials release", "Limits protect the group: one loan per member in each group, up to half the free balance", "Repay with M-Pesa; everyone sees the loan coming back"],
    guide: "group-loans",
    visual: (
      <div className="rounded-xl bg-surface p-6 shadow-e3">
        <div className="flex items-center justify-between"><p className="text-small text-ink-3">Loan request · 2 days left</p><span className="rounded-full bg-gold-50 px-2.5 py-0.5 text-caption font-semibold text-gold-800">Members voting</span></div>
        <p className="mt-1 text-money-lg">KES 8,000</p>
        <p className="font-semibold">School fees · 4 months</p>
        <div className="mt-4 flex h-3 gap-1"><div className="w-2/5 rounded-full bg-pos-500" /><div className="flex-1 rounded-full bg-sunken" /></div>
        <p className="mt-2 text-small"><b className="text-pos-700">2 for</b> · <b className="text-neg-700">0 against</b> · <span className="text-ink-3">3 to vote</span></p>
        <div className="mt-5 rounded-md bg-brand-50 p-4"><p className="text-small text-brand-800">Monthly repayment</p><p className="text-title text-brand-900">KES 2,050</p></div>
      </div>
    ),
  },
  {
    id: "savings", icon: PiggyBank, tone: "gold", name: "Personal savings",
    title: "Your own money, earning interest",
    text: "Save on your own, separate from any group. Choose an account you can withdraw from any time, or one that locks your money for a period in return for a higher rate. Rates are shown in the app before you open an account.",
    points: ["Save and withdraw with M-Pesa", "Interest accrues daily and is paid monthly", "Statements show gross interest, the 15% withholding tax and net credited", "Money sent to you by groups lands in your wallet, ready to withdraw"],
    guide: "savings-interest-and-tax",
    visual: (
      <div className="rounded-xl bg-brand-800 p-6 text-white shadow-e3">
        <p className="text-small text-brand-200">My savings</p>
        <p className="text-money-xl">KES 20,000</p>
        <p className="mt-2 inline-flex rounded-full bg-white/10 px-3 py-1 text-caption text-gold-300">Interest paid monthly</p>
        <div className="mt-6 grid grid-cols-2 gap-3"><span className="flex h-12 items-center justify-center rounded-md bg-gold-400 font-bold text-brand-950">Save</span><span className="flex h-12 items-center justify-center rounded-md bg-white/10 font-semibold">Withdraw</span></div>
      </div>
    ),
  },
  {
    id: "pots", icon: Target, name: "Pots",
    title: "Save together towards a goal",
    text: "Create pots inside your group wallet for the things you're saving for, like a December party, a land deposit or a welfare fund. Members contribute to a pot directly, and progress is visible to everyone.",
    points: ["As many pots as your group needs", "Contribute to a pot with M-Pesa", "Withdrawals need all three officials, like any payout"],
    visual: (
      <div className="space-y-3">
        {[["December party", 62], ["Land deposit", 35], ["Welfare fund", 80]].map(([n, p]) => (
          <div key={n as string} className="rounded-lg bg-surface p-5 shadow-e2">
            <div className="flex justify-between font-bold"><span>{n}</span><span className="text-pos-700">{p}%</span></div>
            <div className="mt-3 h-2 rounded-full bg-sunken"><div className="h-full rounded-full bg-pos-500" style={{ width: `${p}%` }} /></div>
          </div>
        ))}
      </div>
    ),
  },
];

export default function Products() {
  useSeo("Products", "Group wallet, three-official approvals, group loans, personal savings and pots: everything a Kenyan chama does with money, in one app.");
  return (
    <Layout>
      <PageHero eyebrow="Products" title="Everything your group does with money, in one app" intro="Contributions, payouts, loans and savings, built around M-Pesa and designed so every member can see every shilling.">
        <nav aria-label="Products" className="mt-8 flex flex-wrap gap-2">
          {PRODUCTS.map((p) => (
            <a key={p.id} href={`#${p.id}`} className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-small font-semibold text-white hover:bg-white/15"><p.icon className="h-4 w-4 text-gold-300" />{p.name}</a>
          ))}
        </nav>
      </PageHero>

      {PRODUCTS.map((p, i) => (
        <section key={p.id} id={p.id} className={i % 2 ? "bg-sunken py-16 sm:py-24" : "py-16 sm:py-24"}>
          <div className="container grid items-center gap-12 lg:grid-cols-2">
            <div className={i % 2 ? "lg:order-2" : ""}>
              <div className="flex items-center gap-3"><IconTile icon={p.icon} tone={p.tone} /><p className="font-bold text-brand-600">{p.name}</p></div>
              <h2 className="mt-5 text-h2">{p.title}</h2>
              <p className="mt-4 text-lead text-ink-2">{p.text}</p>
              <ul className="mt-6 space-y-3">
                {p.points.map((pt) => <li key={pt} className="flex gap-3"><span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-4 w-4" /></span><span>{pt}</span></li>)}
              </ul>
              {p.guide && <Link to={`/resources/${p.guide}`} className="mt-6 inline-flex h-12 items-center gap-2 font-bold text-brand-600">Read the guide <ArrowRight className="h-5 w-5" /></Link>}
            </div>
            <div className={i % 2 ? "lg:order-1" : ""}><div className="mx-auto max-w-sm">{p.visual}</div></div>
          </div>
        </section>
      ))}

      <Section>
        <div className="grid gap-6 rounded-xl bg-surface p-8 shadow-e2 md:grid-cols-[auto_1fr_auto] md:items-center">
          <IconTile icon={Wallet} tone="mpesa" />
          <div>
            <h2 className="text-title">Built on the M-Pesa your members already use</h2>
            <p className="mt-2 text-ink-2">Contributions and repayments use the M-Pesa prompt on your phone; payouts and withdrawals arrive in M-Pesa. No new cards, no bank visits.</p>
          </div>
          <ButtonLink to={SITE.appUrl} size="lg">Get started</ButtonLink>
        </div>
      </Section>
    </Layout>
  );
}
