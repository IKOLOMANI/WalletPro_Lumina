import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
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
        mpesa: '#3aa335',
      },
      borderRadius: { xl: '0.875rem', '2xl': '1.25rem' },
      boxShadow: { card: '0 1px 2px rgb(0 0 0 / 0.04), 0 4px 16px -4px rgb(0 0 0 / 0.08)' },
    },
  },
  plugins: [],
} satisfies Config;
