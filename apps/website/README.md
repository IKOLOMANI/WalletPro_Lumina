# WalletPro Lumina

Marketing website for **WalletPro Lumina**, social finance for groups, chamas, SACCOs
and welfare organizations. Together we save, together we rise.

## Tech stack

- [Vite](https://vitejs.dev/) + React + TypeScript
- [Tailwind CSS](https://tailwindcss.com/) with [shadcn/ui](https://ui.shadcn.com/) components
- React Router for pages: Home, Features, How It Works, About, Contact

## Run locally

Requires Node.js 18+.

```sh
npm install
npm run dev      # start the dev server on http://localhost:8080
```

## Other commands

```sh
npm run build    # production build into dist/
npm run preview  # serve the production build locally
npm run lint     # check the code with ESLint
```

## Project layout

```
src/
  pages/        one file per route
  components/   page sections (Hero, Features, About, Contact, Footer, ...)
  components/ui shadcn/ui building blocks
  assets/       images (hero, team photos)
public/         static files served as-is (favicon, social preview image)
```

This project started from the `walletpro-together-rise` repository, built with Lovable.
