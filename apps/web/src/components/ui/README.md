# UI components

Every screen builds from these components. Import them from `@/components/ui`.

## Tokens

The Lumina design system (`docs/design/system.md`). Colours are CSS variables (RGB channels) in
`src/styles/tokens.css`; `tailwind.config.ts` maps them and the type scale, radii and elevation to
Tailwind names: `brand-50…950`, `gold-*`, `pos-*`, `neg-*`, `mpesa`, `canvas`, `surface`, `sunken`,
`line`, `ink` / `ink-2` / `ink-3`; `text-money-xl|money-lg|title|heading|body|small|caption`;
`rounded-sm|md|lg|xl`; `shadow-e1|e2|e3`; `h-control-sm|md|lg` (44/48/56 px). Font: Plus Jakarta Sans,
self-hosted (`src/styles/fonts.css`, `public/fonts`). Change a value in `tokens.css` and every screen follows. Don't
write raw colours, radii or heights in screens; if a token is missing, add it to `tokens.css`.
Light only for now; dark mode is a separate ticket. No text under 13 px (`text-caption`) except count badges.

## Components

| Component | Use for | Notes |
|---|---|---|
| `Button` | Actions | `variant` primary · mpesa (M-Pesa actions only, adds the M-PESA chip) · accent / on-dark (on indigo heroes) · secondary · ghost (stand-alone text links) · danger-ghost (opens a confirm sheet) · danger (inside it). `size` sm 44 / md 48 / lg 56 px. |
| `ButtonLink`, `ButtonAnchor` | Links that look like buttons | Never wrap a `Button` in a `Link` or `<a>` (nested interactive elements). |
| `Input`, `Select` | Form controls | 56 px by default (`size` sm/md for filters). `Input` takes a `prefix` ("KES"). |
| `Field` | Label + control + hint/error | `children(id, control)`: spread `control` on the input to wire `aria-describedby` / `aria-invalid`. |
| `Card` | Grouped content | `padding` none/sm/md/lg. |
| `Sheet` | Dialogs | Bottom sheet with grab handle on phones, 480 px dialog on desktop; short `title` + `caption`. Traps focus, Escape closes, focus returns. |
| `Tabs` | Switching views in place | Underline tabs, 48 px, max 4. Arrow keys / Home / End. |
| `Badge` | Status labels | `tone` neutral/brand/good/warn/bad. |
| `Money` | Every KES amount | Takes **integer cents from the API**; formats with `kes()`. Never compute balances in the browser. |
| `ListItem`, `ListIcon` | Rows in a list card | 40 px tinted icon, title 16/600, caption, amount right; `to` makes the whole row a link. |
| `Skeleton`, `SkeletonList` | Loading | Use in place of spinners for lists, so content arrives without layout shift. |
| `EmptyState` | Nothing here yet | Say why it's empty and what to do. |
| `ErrorState` | Load failed | Try again + Go home + ref. **Never show an empty state when a query failed.** |
| `Alert` | Inline messages | `tone` bad (role=alert)/warn/good/brand (role=status). |
| `Avatar` (colour from name), `GroupAvatar`, `Stat`, `SectionTitle`, `Progress`, `Spinner`, `PageLoader` | | |

## Every screen handles four states

```tsx
const q = useQuery(...);
if (q.isPending) return <Card><SkeletonList /></Card>;
if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} /></Card>;
if (!q.data.items.length) return <Card><EmptyState title="…">…</EmptyState></Card>;
return <Card className="divide-y divide-line">{q.data.items.map(...)}</Card>;
```
