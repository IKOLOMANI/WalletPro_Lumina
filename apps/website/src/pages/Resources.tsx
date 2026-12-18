import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, ChevronDown, Clock, LifeBuoy, Search, ShieldAlert } from "lucide-react";
import Layout from "@/site/Layout";
import { CATEGORIES, FAQ, GLOSSARY, GUIDES } from "@/site/content";
import { ButtonLink, Section, SectionHeading, PageHero, useSeo } from "@/site/ui";
import { cn } from "@/lib/utils";

export default function Resources() {
  useSeo("Resource hub", "Guides, answers and a glossary for chama members and officials: starting a group, approvals, loans, savings interest and staying safe.");
  const [cat, setCat] = useState<string>("All");
  const [query, setQuery] = useState("");
  const guides = cat === "All" ? GUIDES : GUIDES.filter((g) => g.category === cat);
  const faq = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? FAQ.filter((f) => (f.q + " " + f.a).toLowerCase().includes(q)) : FAQ;
  }, [query]);

  return (
    <Layout>
      <PageHero eyebrow="Resource hub" title="Run your chama with confidence" intro="Practical guides, straight answers and the words you'll see in the app, written for members and officials.">
        <div className="mt-8 flex flex-wrap gap-2">
          {[["#guides", "Guides"], ["#faq", "Questions"], ["#glossary", "Glossary"]].map(([h, l]) => (
            <a key={h} href={h} className="flex h-11 items-center rounded-full bg-white/10 px-4 text-small font-semibold hover:bg-white/15">{l}</a>
          ))}
        </div>
      </PageHero>

      <Section id="guides">
        <SectionHeading eyebrow="Guides" title="Step-by-step guides" />
        <div className="mt-8 flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Filter guides by topic">
          {["All", ...CATEGORIES].map((c) => (
            <button key={c} onClick={() => setCat(c)} aria-pressed={cat === c} className={cn("h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-small font-semibold transition", cat === c ? "bg-brand-800 text-white" : "bg-surface text-ink-2 shadow-e1 hover:text-ink")}>{c}</button>
          ))}
        </div>
        <div className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {guides.map((g) => (
            <Link key={g.slug} to={`/resources/${g.slug}`} className="flex flex-col rounded-lg bg-surface p-6 shadow-e1 transition hover:-translate-y-0.5 hover:shadow-e2">
              <p className="flex items-center gap-2 text-caption text-brand-600"><BookOpen className="h-4 w-4" />{g.category}</p>
              <h3 className="mt-3 text-heading">{g.title}</h3>
              <p className="mt-2 flex-1 text-small text-ink-2">{g.summary}</p>
              <p className="mt-4 flex items-center gap-1.5 text-caption text-ink-3"><Clock className="h-4 w-4" />{g.minutes} min read</p>
            </Link>
          ))}
        </div>
      </Section>

      <section id="faq" className="bg-surface py-16 sm:py-24">
        <div className="container grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <div>
            <SectionHeading eyebrow="Questions" title="Frequently asked questions" intro="Can't find your answer? We're happy to help." />
            <ButtonLink to="/contact?topic=support" variant="secondary" className="mt-6"><LifeBuoy className="h-5 w-5" />Contact support</ButtonLink>
          </div>
          <div>
            <label className="relative block">
              <span className="sr-only">Search questions</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, e.g. loans or PIN" className="h-14 w-full rounded-md border-[1.5px] border-line bg-canvas pl-12 pr-4 text-body outline-none focus:border-brand-600 focus:ring-4 focus:ring-brand-100" />
            </label>
            <div className="mt-4 divide-y divide-line rounded-lg bg-canvas">
              {faq.map((f) => (
                <details key={f.q} className="group px-5">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold [&::-webkit-details-marker]:hidden">
                    <span>{f.q}<span className="ml-2 text-caption font-medium text-ink-3">{f.topic}</span></span>
                    <ChevronDown className="h-5 w-5 shrink-0 text-ink-3 transition group-open:rotate-180" />
                  </summary>
                  <p className="pb-5 text-ink-2">{f.a}</p>
                </details>
              ))}
              {!faq.length && <p className="p-6 text-center text-ink-2">No questions match “{query}”. Try another word, or <Link to="/contact?topic=support" className="font-semibold text-brand-600 underline">ask us</Link>.</p>}
            </div>
          </div>
        </div>
      </section>

      <Section id="glossary">
        <SectionHeading eyebrow="Glossary" title="Words you'll see in the app" />
        <dl className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GLOSSARY.map(([term, def]) => (
            <div key={term} className="rounded-lg bg-surface p-5 shadow-e1">
              <dt className="font-bold">{term}</dt>
              <dd className="mt-1.5 text-small text-ink-2">{def}</dd>
            </div>
          ))}
        </dl>
        <Link to="/resources/stay-safe-from-scams" className="mt-10 flex items-center gap-4 rounded-lg border border-gold-300 bg-gold-50 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gold-400 text-brand-950"><ShieldAlert className="h-6 w-6" /></span>
          <span><span className="block font-bold">WalletPro will never ask for your PIN or M-Pesa PIN.</span><span className="text-small text-ink-2">Read how to spot scams and what to do if something looks wrong.</span></span>
        </Link>
      </Section>
    </Layout>
  );
}
