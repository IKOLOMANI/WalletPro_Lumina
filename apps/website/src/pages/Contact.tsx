import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock, Mail, MapPin, Phone, ShieldAlert } from "lucide-react";
import Layout from "@/site/Layout";
import { IconTile, PageHero, Section, buttonClass, useSeo } from "@/site/ui";
import { SITE } from "@/site/config";
import { Link } from "react-router-dom";

const TOPICS: Record<string, string> = {
  "early-access": "Start using WalletPro with my group",
  support: "Help with my account or group",
  partnerships: "Partnerships (SACCOs, NGOs, employers)",
  press: "Press and media",
  other: "Something else",
};

const field = "mt-1.5 w-full rounded-md border-[1.5px] border-line bg-surface px-4 text-body outline-none transition focus:border-brand-600 focus:ring-4 focus:ring-brand-100";

export default function Contact() {
  useSeo("Contact us", `Talk to the WalletPro team in Nairobi: ${SITE.email}, ${SITE.phone}. We help chamas get started and answer support questions.`);
  const [params] = useSearchParams();
  const initial = params.get("topic") ?? "early-access";
  const [f, setF] = useState({ name: "", phone: "", email: "", group: "", topic: initial in TOPICS ? initial : "other", message: "" });
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  // No backend yet: open the visitor's email app with everything filled in.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const subject = `${TOPICS[f.topic]}${f.group ? ` — ${f.group}` : ""}`;
    const details = [`Name: ${f.name}`, `Phone: ${f.phone}`, f.email ? `Email: ${f.email}` : "", f.group ? `Group: ${f.group}` : ""].filter(Boolean);
    const body = `${details.join("\n")}\n\n${f.message}`;
    window.location.href = `mailto:${SITE.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setSent(true);
  };

  const cards = [
    { icon: Mail, title: "Email", value: SITE.email, href: `mailto:${SITE.email}`, note: "For support, partnerships and press" },
    { icon: Phone, title: "Phone", value: SITE.phone, href: SITE.phoneHref, note: "Call or SMS" },
    { icon: MapPin, title: "Office", value: SITE.address, note: "Our headquarters" },
    { icon: Clock, title: "Hours", value: SITE.hours, note: "East Africa Time" },
  ];

  return (
    <Layout>
      <PageHero eyebrow="Contact us" title="Talk to the WalletPro team" intro="Want to bring your chama onto WalletPro, need help with your account, or want to work with us? Send us a message." />
      <Section>
        <div className="grid gap-10 lg:grid-cols-[1fr_1.3fr]">
          <div className="space-y-4">
            {cards.map((c) => {
              const inner = (
                <>
                  <IconTile icon={c.icon} tone={c.title === "Hours" ? "gold" : "brand"} />
                  <div className="min-w-0"><p className="text-small text-ink-3">{c.title}</p><p className="break-words font-bold">{c.value}</p><p className="text-caption text-ink-3">{c.note}</p></div>
                </>
              );
              return c.href ? (
                <a key={c.title} href={c.href} className="flex items-center gap-4 rounded-lg bg-surface p-5 shadow-e1 transition hover:shadow-e2">{inner}</a>
              ) : (
                <div key={c.title} className="flex items-center gap-4 rounded-lg bg-surface p-5 shadow-e1">{inner}</div>
              );
            })}
            <div className="flex gap-3 rounded-lg border border-gold-300 bg-gold-50 p-5 text-small">
              <ShieldAlert className="h-5 w-5 shrink-0 text-gold-800" />
              <p><b>Never share your PIN or M-Pesa PIN</b>, including with us. We will never ask for it. <Link to="/resources/stay-safe-from-scams" className="font-semibold text-brand-600 underline">How to stay safe</Link></p>
            </div>
          </div>

          <div className="rounded-xl bg-surface p-6 shadow-e2 sm:p-8">
            {sent ? (
              <div role="status" className="py-10 text-center">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-pos-50 text-pos-700"><Mail className="h-8 w-8" /></span>
                <h2 className="mt-5 text-title">Your email app should open now</h2>
                <p className="mx-auto mt-2 max-w-sm text-ink-2">Press Send there to reach us. If nothing opened, email <a href={`mailto:${SITE.email}`} className="font-semibold text-brand-600 underline">{SITE.email}</a> or call <a href={SITE.phoneHref} className="font-semibold text-brand-600 underline">{SITE.phone}</a>.</p>
                <button onClick={() => setSent(false)} className={buttonClass("secondary", "md", "mt-6")}>Back to the form</button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-5">
                <h2 className="text-title">Send us a message</h2>
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block text-small font-semibold">Your name<input required autoComplete="name" value={f.name} onChange={set("name")} className={`${field} h-14`} /></label>
                  <label className="block text-small font-semibold">Phone number<input required type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={f.phone} onChange={set("phone")} className={`${field} h-14`} /></label>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block text-small font-semibold">Email <span className="font-normal text-ink-3">(optional)</span><input type="email" autoComplete="email" value={f.email} onChange={set("email")} className={`${field} h-14`} /></label>
                  <label className="block text-small font-semibold">Group name <span className="font-normal text-ink-3">(optional)</span><input value={f.group} onChange={set("group")} placeholder="e.g. Umoja Women Chama" className={`${field} h-14`} /></label>
                </div>
                <label className="block text-small font-semibold">What can we help with?
                  <select value={f.topic} onChange={set("topic")} className={`${field} h-14`}>
                    {Object.entries(TOPICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label className="block text-small font-semibold">Message<textarea required rows={5} value={f.message} onChange={set("message")} placeholder="Tell us about your group or your question. Please don't include PINs or ID numbers." className={`${field} py-3`} /></label>
                <button type="submit" className={buttonClass("primary", "lg", "w-full")}>Send message</button>
                <p className="text-caption text-ink-3">This opens your email app with your message ready to send to {SITE.email}. See our <Link to="/privacy" className="underline">privacy notice</Link>.</p>
              </form>
            )}
          </div>
        </div>
      </Section>
    </Layout>
  );
}
