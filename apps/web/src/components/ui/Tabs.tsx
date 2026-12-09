import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx';

type TabItem<T extends string> = { value: T; label: string; count?: number };

/**
 * Segmented tabs. Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern);
 * only the selected tab is in the Tab order.
 */
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: TabItem<T>[]; label?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const last = items.length - 1;
    const next = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <div className="flex min-w-max gap-1 rounded-control bg-muted p-1" role="tablist" aria-label={label}>
        {items.map((item, i) => {
          const selected = value === item.value;
          return (
            <button
              key={item.value}
              ref={(el) => (refs.current[i] = el)}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(item.value)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cx(
                'relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[""]',
                selected ? 'bg-surface text-ink shadow-sm' : 'text-sub hover:text-ink',
              )}
            >
              {item.label}
              {!!item.count && <span className="rounded-full bg-brand px-1.5 text-[11px] font-bold text-brand-fg">{item.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
