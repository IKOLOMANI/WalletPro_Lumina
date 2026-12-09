# WalletPro website — static HTML export

Open `index.html` in any browser. No server or internet connection is needed (fonts and images are included).

| File | Page |
|---|---|
| `index.html` | Home |
| `products.html` | Products |
| `resources.html` | Resource hub (guides, FAQ, glossary) |
| `guide-*.html` | The six guides |
| `about.html` | About us |
| `contact.html` | Contact us |
| `privacy.html`, `terms.html` | Privacy notice and terms (drafts pending legal review) |
| `404.html` | Page not found |

This is a snapshot of the React site in `apps/website` (branch `agent/design/website`, PR #22), for review and sharing. In the static copy the mobile menu works and the contact form opens your email app. The guide filter and FAQ search are interactive only in the real site.

To regenerate: build and preview the site (`npm run build && npx vite preview --host 127.0.0.1 --port 4173` in `apps/website`), then run `node docs/design/website/export-html.js docs/design/website/html` from the repo root.
