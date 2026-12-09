# Mock-ups — "Lumina" direction

Static HTML built with the same Tailwind the app uses, so class names map 1:1 to `apps/web`.

| Screen | Mobile 390 | Mobile 360 | Desktop 1366 |
|---|---|---|---|
| Home (Wanjiku) | `screenshots/home-m.png` | `screenshots/home-s.png` | `screenshots/home-d.png` |
| Group (Otieno, treasurer) | `screenshots/group-m.png` | `screenshots/group-s.png` | `screenshots/group-d.png` |
| Approvals (Otieno) | `screenshots/approvals-m.png` | `screenshots/approvals-s.png` | `screenshots/approvals-d.png` |

Edit `src/*.html` (icons as `<i data-i="lucide-name" class="h-5 w-5"></i>`, nav as `<!--SIDEBAR:Home-->` / `<!--NAV:Home-->`), then from the repo root:

```sh
node docs/design/mockups/build.js   # inlines Lucide icons, compiles mockups.css
```

Open `home.html`, `group.html`, `approvals.html` in a browser. Fonts load from Google Fonts here; the app self-hosts them.
