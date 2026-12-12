import { ArrowRight, BookOpen, Eye, HandCoins, Landmark, PiggyBank, ShieldCheck, Smartphone, Target, Users } from "lucide-react";
import { Link } from "react-router-dom";
import Layout from "@/site/Layout";
import { ApprovalCard, GroupPhone } from "@/site/PhoneMock";
import { ButtonLink, IconTile, Section, SectionHeading, useSeo } from "@/site/ui";
import { SITE } from "@/site/config";
import { GUIDES } from "@/site/content";

const PILLARS = [
  { icon: Eye, title: "Every shilling visible", text: "Every member sees the same balance and the same activity, the moment M-Pesa confirms a payment. No more waiting for the treasurer's notebook." },
  { icon: ShieldCheck, title: "No money leaves without three officials", text: "Payouts need the Chairperson, Treasurer and Secretary to approve. The money is held until they do, or the request expires after 72 hours." },
  { icon: Smartphone, title: "Built around M-Pesa", text: "Contribute, repay and withdraw with the M-Pesa you already use. Every member gets an SMS when money moves." },
];

const STEPS = [
  ["Create your account", "Sign up with your phone number, confirm it with an SMS code and verify your ID. It takes a few minutes."],
  ["Start or join a chama", "Set your monthly contribution, invite members with a link or by phone, and choose your three officials."],
  ["Contribute with M-Pesa", "Tap Contribute and enter your M-Pesa PIN on your phone. The group balance updates for everyone at once."],
  ["Decide together", "Officials approve payouts, members vote on loans, and the group sees every decision and who made it."],
];

const PRODUCTS = [
  { id: "group-wallet", icon: Users, title: "Group wallet", text: "One shared balance for your chama, with available, on-hold and lent-out money shown clearly." },
  { id: "approvals", icon: ShieldCheck, title: "Three-official approvals", text: "Payouts to M-Pesa, a member or a bank only move when all three officials approve." },
  { id: "loans", icon: HandCoins, title: "Group loans", text: "Members borrow from the group's pool. The group votes, officials release, and repayments are scheduled." },
  { id: "savings", icon: PiggyBank, title: "Personal savings", text: "Your own money, separate from any group. Interest accrues daily and is paid monthly." },
  { id: "pots", icon: Target, title: "Pots", text: "Save as a group towards a target, like a December party or a land deposit." },
];

export default function Home() {
  useSeo(SITE.name, "Group wallets, three-official approvals, savings and loans for Kenyan chamas. Contribute with M-Pesa and see every shilling.");
  return (
    <Layout>
      {/* Hero */}
      <section className="relative overflow-hidden bg-brand-900 text-white">
        <div className="pointer-events-none absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-brand-500/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-96 w-96 rounded-full bg-gold-400/15 blur-3xl" />
        <div className="container relative grid items-center gap-12 py-16 sm:py-20 lg:grid-cols-[1.25fr_1fr] lg:py-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-small font-semibold text-gold-300"><Landmark className="h-4 w-4" />For chamas, welfare groups and investment clubs</p>
            <h1 className="mt-6 max-w-2xl text-display">Your chama's money, safe and visible to every member.</h1>
            <p className="mt-6 max-w-xl text-lead text-brand-200">Contribute with M-Pesa, approve payouts with three officials, lend to members and save on your own, all in one place your whole group can trust.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <ButtonLink to={SITE.appUrl} variant="accent" size="lg">Get started <ArrowRight className="h-5 w-5" /></ButtonLink>
              <ButtonLink to="/products" variant="onDark" size="lg">See how it works</ButtonLink>
            </div>
            <ul className="mt-10 grid max-w-lg grid-cols-1 gap-3 text-small text-brand-100 sm:grid-cols-3">
              <li className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 shrink-0 text-gold-300" />3 officials sign</li>
              <li className="flex items-center gap-2"><Smartphone className="h-5 w-5 shrink-0 text-gold-300" />M-Pesa in and out</li>
              <li className="flex items-center gap-2"><Eye className="h-5 w-5 shrink-0 text-gold-300" />Same view for all</li>
            </ul>
          </div>
          <GroupPhone />
        </div>
      </section>

      {/* Pillars */}
      <Section>
        <SectionHeading eyebrow="Why WalletPro" title="Trust is the hardest part of running a chama. We built for it." intro="Most chama disputes start with one question: where did the money go? WalletPro answers it before anyone has to ask." />
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {PILLARS.map((p) => (
            <article key={p.title} className="rounded-lg bg-surface p-6 shadow-e2">
              <IconTile icon={p.icon} />
              <h3 className="mt-5 text-heading">{p.title}</h3>
              <p className="mt-2 text-ink-2">{p.text}</p>
            </article>
          ))}
        </div>
      </Section>

      {/* Approvals feature */}
      <section className="bg-sunken py-16 sm:py-24">
        <div className="container grid items-center gap-12 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="Three-official approvals" title="A payout needs three yeses, and everyone can see who said yes." />
            <ul className="mt-8 space-y-4 text-body">
              {["Any official can ask for a payout, with the amount, recipient and reason.", "The money is held so it can't be spent twice while officials decide.", "Each official approves on their own phone. Rejecting needs a written reason.", "After the third approval, M-Pesa sends the money within seconds and every member gets an SMS."].map((t, i) => (
                <li key={t} className="flex gap-4"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-700 text-small font-bold text-white">{i + 1}</span><span className="pt-1 text-ink-2">{t}</span></li>
              ))}
            </ul>
            <Link to="/resources/three-official-approvals" className="mt-8 inline-flex h-12 items-center gap-2 font-bold text-brand-600">Read the guide <ArrowRight className="h-5 w-5" /></Link>
          </div>
          <ApprovalCard />
        </div>
      </section>

      {/* How it works */}
      <Section id="how-it-works">
        <SectionHeading eyebrow="How it works" title="From sign-up to your first contribution in an afternoon" center />
        <ol className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="relative rounded-lg bg-surface p-6 shadow-e1">
              <span className="text-money-lg text-gold-500">0{i + 1}</span>
              <h3 className="mt-3 text-heading">{t}</h3>
              <p className="mt-2 text-small text-ink-2">{d}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* Products */}
      <Section className="pt-0 sm:pt-0">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <SectionHeading eyebrow="Products" title="Everything your group does with money" />
          <ButtonLink to="/products" variant="ghost">All products <ArrowRight className="h-5 w-5" /></ButtonLink>
        </div>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
          {PRODUCTS.map((p) => (
            <Link key={p.id} to={`/products#${p.id}`} className="group rounded-lg bg-surface p-5 shadow-e1 transition hover:-translate-y-0.5 hover:shadow-e2">
              <IconTile icon={p.icon} tone={p.id === "savings" ? "gold" : "brand"} />
              <h3 className="mt-4 font-bold">{p.title}</h3>
              <p className="mt-1.5 text-small text-ink-2">{p.text}</p>
            </Link>
          ))}
        </div>
      </Section>

      {/* Resources preview */}
      <section className="bg-surface py-16 sm:py-24">
        <div className="container">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <SectionHeading eyebrow="Resource hub" title="Practical guides for chama members and officials" />
            <ButtonLink to="/resources" variant="ghost">Visit the resource hub <ArrowRight className="h-5 w-5" /></ButtonLink>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {GUIDES.slice(0, 3).map((g) => (
              <Link key={g.slug} to={`/resources/${g.slug}`} className="rounded-lg bg-canvas p-6 transition hover:shadow-e2">
                <p className="flex items-center gap-2 text-caption text-brand-600"><BookOpen className="h-4 w-4" />{g.category} · {g.minutes} min read</p>
                <h3 className="mt-3 text-heading">{g.title}</h3>
                <p className="mt-2 text-small text-ink-2">{g.summary}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <Section>
        <div className="relative overflow-hidden rounded-xl bg-brand-800 px-6 py-12 text-center text-white shadow-e3 sm:px-12">
          <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-brand-500/50 blur-3xl" />
          <div className="relative">
            <h2 className="mx-auto max-w-2xl text-h2">Bring your chama onto WalletPro</h2>
            <p className="mx-auto mt-4 max-w-xl text-lead text-brand-200">Tell us about your group and we'll help you get set up and answer your officials' questions.</p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <ButtonLink to={SITE.appUrl} variant="accent" size="lg">Get started</ButtonLink>
              <ButtonLink to="/contact" variant="onDark" size="lg">Talk to us</ButtonLink>
            </div>
          </div>
        </div>
      </Section>
    </Layout>
  );
}
