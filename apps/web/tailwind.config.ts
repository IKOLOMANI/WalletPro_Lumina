import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['var(--font-sans)'] },
      colors: {
        bg: 'hsl(var(--bg))',
        surface: 'hsl(var(--surface))',
        muted: 'hsl(var(--muted))',
        line: 'hsl(var(--line))',
        ink: 'hsl(var(--ink))',
        sub: 'hsl(var(--sub))',
        brand: { DEFAULT: 'hsl(var(--brand))', fg: 'hsl(var(--brand-fg))', soft: 'hsl(var(--brand-soft))' },
        good: { DEFAULT: 'hsl(var(--good))', soft: 'hsl(var(--good-soft))' },
        warn: { DEFAULT: 'hsl(var(--warn))', soft: 'hsl(var(--warn-soft))' },
        bad: { DEFAULT: 'hsl(var(--bad))', soft: 'hsl(var(--bad-soft))' },
        mpesa: 'hsl(var(--mpesa))',
      },
      borderRadius: { xl: '0.875rem', '2xl': '1.25rem', control: 'var(--radius-control)', card: 'var(--radius-card)' },
      height: { 'control-sm': 'var(--control-sm)', 'control-md': 'var(--control-md)', 'control-lg': 'var(--control-lg)' },
      boxShadow: { card: 'var(--shadow-card)' },
    },
  },
  plugins: [],
} satisfies Config;
