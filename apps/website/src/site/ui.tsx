import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { SITE } from "./config";

/** Sets the page title and description for search engines and link previews. */
export function useSeo(title: string, description: string) {
  useEffect(() => {
    document.title = title === SITE.name ? `${SITE.name} — group savings, approvals and loans for chamas` : `${title} | ${SITE.name}`;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", document.title);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
  }, [title, description]);
}

export function Logo({ onDark }: { onDark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid h-9 w-9 place-items-center rounded-md bg-gold-400 text-brand-950">
        <Sun className="h-5 w-5" strokeWidth={2} aria-hidden />
      </span>
      <span className={cn("text-lg font-extrabold tracking-tight", onDark ? "text-white" : "text-ink")}>WalletPro <span className="font-medium">Lumina</span></span>
    </span>
  );
}

type Variant = "primary" | "accent" | "onDark" | "secondary" | "ghost" | "mpesa";
const variants: Record<Variant, string> = {
  primary: "bg-brand-700 text-white shadow-e2 hover:bg-brand-800",
  accent: "bg-gold-400 text-brand-950 hover:bg-gold-300",
  onDark: "bg-white/10 text-white hover:bg-white/15",
  secondary: "bg-surface text-ink shadow-e1 hover:bg-sunken",
  ghost: "text-brand-600 hover:bg-brand-50",
  mpesa: "bg-mpesa text-white shadow-e2 hover:brightness-95",
};

export function buttonClass(variant: Variant = "primary", size: "md" | "lg" = "md", className?: string) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-md font-bold transition active:scale-[0.98]",
    size === "lg" ? "h-14 px-6 text-[17px]" : "h-12 px-5 text-body",
    variants[variant],
    className,
  );
}

/** A link that looks like a button. External and mailto links use <a>; site pages use <Link>. */
export function ButtonLink({ to, variant, size, className, children }: { to: string; variant?: Variant; size?: "md" | "lg"; className?: string; children: ReactNode }) {
  const cls = buttonClass(variant, size, className);
  return /^(https?:|mailto:|tel:)/.test(to) ? <a href={to} className={cls}>{children}</a> : <Link to={to} className={cls}>{children}</Link>;
}

export function Section({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn("py-16 sm:py-24", className)}>
      <div className="container">{children}</div>
    </section>
  );
}

export function SectionHeading({ eyebrow, title, intro, center, onDark }: { eyebrow?: string; title: string; intro?: ReactNode; center?: boolean; onDark?: boolean }) {
  return (
    <div className={cn("max-w-2xl", center && "mx-auto text-center")}>
      {eyebrow && <p className={cn("text-small font-bold", onDark ? "text-gold-300" : "text-brand-600")}>{eyebrow}</p>}
      <h2 className={cn("mt-2 text-h2", onDark && "text-white")}>{title}</h2>
      {intro && <p className={cn("mt-4 text-lead", onDark ? "text-brand-200" : "text-ink-2")}>{intro}</p>}
    </div>
  );
}

/** Indigo page header used at the top of every inner page. */
export function PageHero({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro: ReactNode; children?: ReactNode }) {
  return (
    <header className="relative overflow-hidden bg-brand-900 text-white">
      <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/40 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 left-10 h-72 w-72 rounded-full bg-gold-400/15 blur-3xl" />
      <div className="container relative py-16 sm:py-20">
        <p className="text-small font-bold text-gold-300">{eyebrow}</p>
        <h1 className="mt-3 max-w-3xl text-h1">{title}</h1>
        <p className="mt-5 max-w-2xl text-lead text-brand-200">{intro}</p>
        {children}
      </div>
    </header>
  );
}

export function IconTile({ icon: Icon, tone = "brand" }: { icon: typeof Sun; tone?: "brand" | "gold" | "pos" | "mpesa" }) {
  const tones = { brand: "bg-brand-50 text-brand-600", gold: "bg-gold-50 text-gold-800", pos: "bg-pos-50 text-pos-700", mpesa: "bg-mpesa-50 text-mpesa" };
  return (
    <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-md", tones[tone])}>
      <Icon className="h-6 w-6" strokeWidth={1.75} aria-hidden />
    </span>
  );
}

export function MpesaChip() {
  return <span className="rounded-sm bg-white px-1.5 py-0.5 text-[12px] font-extrabold tracking-wide text-mpesa">M-PESA</span>;
}
