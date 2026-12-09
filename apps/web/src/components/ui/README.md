# UI components

Every screen builds from these components. Import them from `@/components/ui`.

## Tokens

Colour, radius, control heights, shadow and font are CSS variables in `src/styles/tokens.css`.
`tailwind.config.ts` maps them to Tailwind names (`bg-brand`, `rounded-control`, `rounded-card`,
`h-control-md`, `shadow-card` …). Change a value in `tokens.css` and every screen follows. Don't
write raw colours, radii or heights in screens; if a token is missing, add it to `tokens.css`.
Dark mode overrides the colour tokens under `prefers-color-scheme: dark`.

## Components

| Component | Use for | Notes |
|---|---|---|
| `Button` | Actions | `variant` primary/secondary/ghost/danger/good/mpesa, `size` sm/md/lg, `loading`, `block`. `sm` keeps a 44 px hit area. |
| `ButtonLink`, `ButtonAnchor` | Links that look like buttons | Never wrap a `Button` in a `Link` or `<a>` (nested interactive elements). |
| `Input`, `Select` | Form controls | `size` sm/md/lg. `Input` takes a `prefix` ("KES", "+254"). |
| `Field` | Label + control + hint/error | `children(id, control)`: spread `control` on the input to wire `aria-describedby` / `aria-invalid`. |
| `Card` | Grouped content | `padding` none/sm/md/lg. |
| `Sheet` | Dialogs | Bottom sheet on phones, dialog on desktop. Traps focus, Escape closes, focus returns. |
| `Tabs` | Switching views in place | Arrow keys / Home / End; only the selected tab is in the Tab order. |
| `Badge` | Status labels | `tone` neutral/brand/good/warn/bad. |
| `Money` | Every KES amount | Takes **integer cents from the API**; formats with `kes()`. Never compute balances in the browser. |
| `ListItem` | Rows in a list card | `leading`, `title`, `meta`, `trailing`; `to` makes the row a link. At least 56 px tall. |
| `Skeleton`, `SkeletonList` | Loading | Use in place of spinners for lists, so content arrives without layout shift. |
| `EmptyState` | Nothing here yet | Say why it's empty and what to do. |
| `ErrorState` | Load failed | With `onRetry`. **Never show an empty state when a query failed.** |
| `Alert` | Inline messages | `tone` bad (role=alert)/warn/good/brand (role=status). |
| `Avatar`, `Stat`, `SectionTitle`, `Progress`, `Spinner`, `PageLoader` | | |

## Every screen handles four states

```tsx
const q = useQuery(...);
if (q.isPending) return <Card><SkeletonList /></Card>;
if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} /></Card>;
if (!q.data.items.length) return <Card><EmptyState title="…">…</EmptyState></Card>;
return <Card className="divide-y divide-line">{q.data.items.map(...)}</Card>;
```
