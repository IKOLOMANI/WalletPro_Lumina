const scale = (p, keys) => Object.fromEntries(keys.map((k) => [k, `rgb(var(--${p}-${k}) / <alpha-value>)`]));
const v = (n) => `rgb(var(--${n}) / <alpha-value>)`;
module.exports = {
  content: [__dirname + '/src/*.html', __dirname + '/build.js'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'] },
      colors: {
        brand: scale('brand', [50,100,200,300,400,500,600,700,800,900,950]),
        gold: scale('gold', [50,100,300,400,500,800]),
        pos: scale('pos', [50,500,700]), neg: scale('neg', [50,500,700]),
        mpesa: { DEFAULT: v('mpesa'), 50: v('mpesa-50') },
        canvas: v('canvas'), surface: v('surface'), sunken: v('sunken'), line: v('line'),
        ink: { DEFAULT: v('ink'), 2: v('ink-2'), 3: v('ink-3') },
      },
      fontSize: {
        'money-xl': ['2.5rem', { lineHeight: '1.1', letterSpacing: '-0.02em', fontWeight: '800' }],
        'money-lg': ['1.75rem', { lineHeight: '1.15', letterSpacing: '-0.015em', fontWeight: '800' }],
        title: ['1.5rem', { lineHeight: '1.25', letterSpacing: '-0.01em', fontWeight: '800' }],
        heading: ['1.125rem', { lineHeight: '1.4', fontWeight: '700' }],
        body: ['1rem', { lineHeight: '1.5' }],
        small: ['0.875rem', { lineHeight: '1.43' }],
        caption: ['0.8125rem', { lineHeight: '1.38', fontWeight: '500' }],
      },
      borderRadius: { sm: '8px', md: '12px', lg: '16px', xl: '24px' },
      boxShadow: {
        e1: '0 1px 2px rgb(24 23 21 / 0.04), 0 1px 3px rgb(24 23 21 / 0.06)',
        e2: '0 4px 12px -2px rgb(24 23 21 / 0.08), 0 2px 4px rgb(24 23 21 / 0.04)',
        e3: '0 16px 40px -8px rgb(23 29 79 / 0.28)',
      },
    },
  },
};
