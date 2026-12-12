import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Mail, MapPin, Menu, Phone, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { NAV, SITE } from "./config";
import { ButtonLink, Logo } from "./ui";

function Header() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  return (
    <>
    <header className="sticky top-0 z-40 border-b border-line/70 bg-canvas/90 backdrop-blur">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow-e2">Skip to content</a>
      <div className="container flex h-16 items-center justify-between gap-4">
        <Link to="/" aria-label="WalletPro Lumina home"><Logo /></Link>
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => cn("flex h-12 items-center rounded-md px-4 font-semibold transition", isActive ? "text-brand-700" : "text-ink-2 hover:text-ink")}>
              {({ isActive }) => <span className="relative">{n.label}{isActive && <span className="absolute -bottom-2 left-0 right-0 h-[3px] rounded-full bg-brand-600" />}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="hidden lg:block"><ButtonLink to={SITE.appUrl}>Get started</ButtonLink></div>
        <button className="grid h-12 w-12 place-items-center rounded-full lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen(!open)}>
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>
    </header>
      {open && (
        <div id="mobile-menu" className="fixed inset-x-0 bottom-0 top-16 z-50 overflow-y-auto bg-canvas px-4 pb-8 pt-4 lg:hidden">
          <nav className="flex flex-col" aria-label="Main">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => cn("flex h-14 items-center border-b border-line text-title", isActive ? "text-brand-700" : "text-ink")}>{n.label}</NavLink>
            ))}
          </nav>
          <ButtonLink to={SITE.appUrl} size="lg" className="mt-8 w-full">Get started</ButtonLink>
          <a href={SITE.phoneHref} className="mt-4 flex h-12 items-center justify-center gap-2 font-semibold text-brand-600"><Phone className="h-5 w-5" />{SITE.phone}</a>
        </div>
      )}
    </>
  );
}

const FOOTER = [
  { title: "Products", links: [["Group wallet", "/products#group-wallet"], ["Three-official approvals", "/products#approvals"], ["Group loans", "/products#loans"], ["Personal savings", "/products#savings"], ["Pots", "/products#pots"]] },
  { title: "Resource hub", links: [["Guides", "/resources#guides"], ["Frequently asked questions", "/resources#faq"], ["Glossary", "/resources#glossary"], ["Stay safe from scams", "/resources/stay-safe-from-scams"]] },
  { title: "Company", links: [["About us", "/about"], ["Our team", "/about#team"], ["Contact us", "/contact"], ["Partnerships", "/contact?topic=partnerships"]] },
  { title: "Legal", links: [["Privacy notice", "/privacy"], ["Terms of service", "/terms"]] },
];

function Footer() {
  return (
    <footer className="bg-brand-950 text-brand-200">
      <div className="container grid gap-10 py-14 lg:grid-cols-[1.3fr_2fr]">
        <div>
          <Logo onDark />
          <p className="mt-4 max-w-sm text-body">{SITE.tagline} Group wallets, three-official approvals, savings and loans for Kenyan chamas.</p>
          <ul className="mt-6 space-y-3 text-small">
            <li><a href={`mailto:${SITE.email}`} className="flex items-center gap-3 hover:text-white"><Mail className="h-5 w-5 text-gold-300" />{SITE.email}</a></li>
            <li><a href={SITE.phoneHref} className="flex items-center gap-3 hover:text-white"><Phone className="h-5 w-5 text-gold-300" />{SITE.phone}</a></li>
            <li className="flex items-center gap-3"><MapPin className="h-5 w-5 text-gold-300" />{SITE.address}</li>
          </ul>
        </div>
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-4">
          {FOOTER.map((col) => (
            <div key={col.title}>
              <p className="font-bold text-white">{col.title}</p>
              <ul className="mt-3 space-y-1">
                {col.links.map(([label, to]) => (
                  <li key={label}><Link to={to} className="flex min-h-11 items-center text-small hover:text-white">{label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="container flex flex-col gap-2 py-6 text-caption sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} WalletPro Lumina. Nairobi, Kenya.</p>
          <p>WalletPro will never ask for your PIN or M-Pesa PIN by phone, SMS or WhatsApp.</p>
        </div>
      </div>
    </footer>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main" className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
