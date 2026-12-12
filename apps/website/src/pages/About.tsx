import { Eye, HeartHandshake, Lock, MapPin, Scale, Sparkles, Users } from "lucide-react";
import Layout from "@/site/Layout";
import { ButtonLink, IconTile, PageHero, Section, SectionHeading, useSeo } from "@/site/ui";
import { SITE } from "@/site/config";
import melvinImage from "@/assets/melvin-atieno.jpg";
import brianImage from "@/assets/brian-muriithi.jpg";
import eugeneImage from "@/assets/eugene-lumala.jpg";

const TEAM = [
  { name: "Erick Makatiani", role: "Founder & CEO", bio: "Passionate about making financial services work for communities, and leads WalletPro's vision and partnerships.", image: "/lovable-uploads/de053bc9-58f1-42c6-93cf-71f82bfce5b5.png" },
  { name: "Melvin Atieno", role: "Co-founder & CTO", bio: "Leads product development and engineering, making sure the platform is reliable, correct and built to last.", image: melvinImage },
  { name: "Brian Muriithi", role: "Chief Design, UI/UX", bio: "Designs experiences that make managing group money simple for every member, whatever their confidence with apps.", image: brianImage },
  { name: "Eugene Lumala", role: "CIO, DevOps & Security", bio: "Runs the cloud infrastructure and security that keep members' money and data safe.", image: eugeneImage },
];

const VALUES = [
  { icon: Eye, title: "Transparency by default", text: "Every member of a group sees the same balance and the same history. We design so that trust doesn't depend on any one person." },
  { icon: Lock, title: "Security and privacy", text: "Identity checks, encrypted national IDs, PIN sign-in and an audit log that can't be edited. We collect only what we need." },
  { icon: Users, title: "Built for members", text: "We design for mid-range Android phones, slow data and every level of confidence with apps, in plain English." },
  { icon: Scale, title: "Fair and clear money", text: "Every amount is shown in full before you confirm, interest is explained in shillings, and group rules apply equally to everyone." },
];

const PRINCIPLES = [
  ["Every shilling is accounted for", "Every movement of money is recorded twice, as it is in proper accounts, so the books always balance, and is checked against M-Pesa records."],
  ["Corrections never erase history", "Mistakes are fixed with a new, visible entry, never by changing or deleting old ones."],
  ["Money waits for agreement", "Payouts are held until all three officials approve, and released if they don't."],
  ["Nothing moves on a maybe", "A contribution counts only once M-Pesa confirms it, and a failed payout returns to the wallet at once."],
];

export default function About() {
  useSeo("About us", "WalletPro is a Nairobi team building the safest, most transparent way for Kenyan chamas to save, lend and decide together.");
  return (
    <Layout>
      <PageHero eyebrow="About us" title="Together we save, together we rise." intro="WalletPro is a Nairobi team building the safest, most transparent way for chamas and community groups to save, lend and decide together." />

      <Section>
        <div className="grid gap-12 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="Our story" title="Chamas move billions of shillings on trust. They deserve tools built for that." />
          </div>
          <div className="space-y-4 text-lead text-ink-2">
            <p>Across Kenya, millions of people save together in chamas, welfare groups and investment clubs. They pay school fees, start businesses, buy land and support each other through hard times.</p>
            <p>But too often the records live in one treasurer's notebook, payouts depend on one person's word, and members only find out something went wrong when it's too late.</p>
            <p><strong className="text-ink">WalletPro gives every member the same view of the group's money</strong>, makes sure no money leaves without three officials agreeing, and does it all with the M-Pesa people already use.</p>
          </div>
        </div>
      </Section>

      <section className="bg-brand-900 py-16 text-white sm:py-20">
        <div className="container grid gap-10 md:grid-cols-2">
          <div className="rounded-xl bg-white/5 p-8">
            <Sparkles className="h-8 w-8 text-gold-300" />
            <h2 className="mt-4 text-title">Our mission</h2>
            <p className="mt-3 text-lead text-brand-200">To give individuals and groups simple, secure tools to save, borrow and manage money together, so they reach their goals with confidence.</p>
          </div>
          <div className="rounded-xl bg-white/5 p-8">
            <HeartHandshake className="h-8 w-8 text-gold-300" />
            <h2 className="mt-4 text-title">Our vision</h2>
            <p className="mt-3 text-lead text-brand-200">To be the platform every community group in Kenya trusts with its money, and to make managing personal and group finances accessible to everyone.</p>
          </div>
        </div>
      </section>

      <Section>
        <SectionHeading eyebrow="What we stand for" title="Our values" center />
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {VALUES.map((v) => (
            <article key={v.title} className="rounded-lg bg-surface p-6 shadow-e2">
              <IconTile icon={v.icon} />
              <h3 className="mt-5 text-heading">{v.title}</h3>
              <p className="mt-2 text-small text-ink-2">{v.text}</p>
            </article>
          ))}
        </div>
      </Section>

      <section className="bg-sunken py-16 sm:py-24">
        <div className="container">
          <SectionHeading eyebrow="How we handle your money" title="Four rules built into the platform" intro="These aren't promises in a brochure. They're rules in the system that no member, official or staff member can switch off." />
          <ol className="mt-10 grid gap-5 md:grid-cols-2">
            {PRINCIPLES.map(([t, d], i) => (
              <li key={t} className="flex gap-4 rounded-lg bg-surface p-6 shadow-e1">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gold-400 font-extrabold text-brand-950">{i + 1}</span>
                <div><h3 className="text-heading">{t}</h3><p className="mt-1.5 text-small text-ink-2">{d}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <Section id="team">
        <SectionHeading eyebrow="Our team" title="The people behind WalletPro" center />
        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {TEAM.map((m) => (
            <article key={m.name} className="overflow-hidden rounded-lg bg-surface shadow-e2">
              <img src={m.image} alt={`Portrait of ${m.name}`} loading="lazy" className="aspect-[4/4] w-full object-cover object-top" />
              <div className="p-5">
                <h3 className="text-heading">{m.name}</h3>
                <p className="text-small font-semibold text-brand-600">{m.role}</p>
                <p className="mt-2 text-small text-ink-2">{m.bio}</p>
              </div>
            </article>
          ))}
        </div>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <div className="grid gap-6 rounded-xl bg-surface p-8 shadow-e2 md:grid-cols-[1fr_auto] md:items-center">
          <div className="flex gap-4">
            <IconTile icon={MapPin} tone="gold" />
            <div><h2 className="text-title">Based in Nairobi</h2><p className="mt-1 text-ink-2">Our office is at {SITE.address}. We answer calls and email {SITE.hours}.</p></div>
          </div>
          <ButtonLink to="/contact" size="lg">Contact us</ButtonLink>
        </div>
      </Section>
    </Layout>
  );
}
