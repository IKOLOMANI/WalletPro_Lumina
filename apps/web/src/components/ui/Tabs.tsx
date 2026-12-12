import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx';

type TabItem<T extends string> = { value: T; label: string; count?: number };

/**
 * Underline tabs (system.md §4 Tabs): equal width, 48 px tall, active brand-700 with a 3 px
 * indicator, count badge as a gold pill. At most 4 tabs; more than 4 scroll as a stopgap until
 * the screen is rebuilt. Arrow keys, Home and End move between tabs; only the selected tab is
 * in the Tab order.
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
  const fits = items.length <= 4;
  return (
    <div className={cx('border-b border-line', !fits && '-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0')}>
      <div className={cx('flex', !fits && 'min-w-max')} role="tablist" aria-label={label}>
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
                'relative -mb-px flex h-12 items-center justify-center gap-1 whitespace-nowrap border-b-[3px] px-1 text-small transition-colors sm:gap-1.5 sm:px-3 lg:text-body',
                fits && 'flex-1',
                selected ? 'border-brand-600 font-bold text-brand-700' : 'border-transparent font-medium text-ink-3 hover:text-ink',
              )}
            >
              {item.label}
              {!!item.count && <span className="min-w-[20px] rounded-full bg-gold-400 px-1.5 text-xs font-bold leading-5 text-brand-950">{item.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
