import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/*
 * WalletPro "Lumina" design tokens, shared with the web app (docs/design/system.md).
 * Colours are RGB channels in src/index.css so opacity modifiers work: bg-brand-500/50.
 */
const scale = (name: string, keys: (string | number)[]) =>
  Object.fromEntries(keys.map((k) => [k, `rgb(var(--${name}-${k}) / <alpha-value>)`]));
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    container: { center: true, padding: { DEFAULT: "1rem", sm: "1.5rem", lg: "2.5rem" }, screens: { "2xl": "1200px" } },
    extend: {
      fontFamily: { sans: ['"Plus Jakarta Sans Variable"', '"Plus Jakarta Sans"', "system-ui", "sans-serif"] },
      colors: {
        brand: scale("brand", [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        gold: scale("gold", [50, 100, 300, 400, 500, 800]),
        pos: scale("pos", [50, 500, 700]),
        neg: scale("neg", [50, 500, 700]),
        mpesa: { DEFAULT: v("mpesa"), 50: v("mpesa-50") },
        canvas: v("canvas"),
        surface: v("surface"),
        sunken: v("sunken"),
        line: v("line"),
        ink: { DEFAULT: v("ink"), 2: v("ink-2"), 3: v("ink-3") },
        // shadcn/ui names, mapped onto Lumina so the remaining ui/ components match.
        border: v("line"),
        input: v("line"),
        ring: v("brand-500"),
        background: v("canvas"),
        foreground: v("ink"),
        primary: { DEFAULT: v("brand-700"), foreground: "rgb(255 255 255)" },
        secondary: { DEFAULT: v("sunken"), foreground: v("ink") },
        destructive: { DEFAULT: v("neg-700"), foreground: "rgb(255 255 255)" },
        muted: { DEFAULT: v("sunken"), foreground: v("ink-2") },
        accent: { DEFAULT: v("brand-50"), foreground: v("brand-800") },
        popover: { DEFAULT: v("surface"), foreground: v("ink") },
        card: { DEFAULT: v("surface"), foreground: v("ink") },
      },
      fontSize: {
        display: ["clamp(2.25rem, 5vw, 3.75rem)", { lineHeight: "1.05", letterSpacing: "-0.025em", fontWeight: "800" }],
        h1: ["clamp(2rem, 4vw, 3rem)", { lineHeight: "1.1", letterSpacing: "-0.02em", fontWeight: "800" }],
        h2: ["clamp(1.625rem, 3vw, 2.25rem)", { lineHeight: "1.15", letterSpacing: "-0.015em", fontWeight: "800" }],
        "money-xl": ["2.5rem", { lineHeight: "1.1", letterSpacing: "-0.02em", fontWeight: "800" }],
        "money-lg": ["1.75rem", { lineHeight: "1.15", letterSpacing: "-0.015em", fontWeight: "800" }],
        title: ["1.5rem", { lineHeight: "1.25", letterSpacing: "-0.01em", fontWeight: "800" }],
        heading: ["1.125rem", { lineHeight: "1.4", fontWeight: "700" }],
        lead: ["1.1875rem", { lineHeight: "1.6" }],
        body: ["1rem", { lineHeight: "1.6" }],
        small: ["0.875rem", { lineHeight: "1.43" }],
        caption: ["0.8125rem", { lineHeight: "1.38", fontWeight: "500" }],
      },
      borderRadius: { sm: "8px", md: "12px", lg: "16px", xl: "24px" },
      boxShadow: {
        e1: "0 1px 2px rgb(24 23 21 / 0.04), 0 1px 3px rgb(24 23 21 / 0.06)",
        e2: "0 4px 12px -2px rgb(24 23 21 / 0.08), 0 2px 4px rgb(24 23 21 / 0.04)",
        e3: "0 16px 40px -8px rgb(23 29 79 / 0.28)",
      },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
      },
      animation: { "accordion-down": "accordion-down 0.2s ease-out", "accordion-up": "accordion-up 0.2s ease-out" },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
