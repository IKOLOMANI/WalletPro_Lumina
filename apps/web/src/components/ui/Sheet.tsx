import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

const focusable = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

type SheetProps = {
  open: boolean;
  onClose: () => void;
  /** Short, one line: "Contribute", not "Contribute to Umoja Women Chama". */
  title: string;
  /** Second line under the title, e.g. the group name. */
  caption?: ReactNode;
  children: ReactNode;
  wide?: boolean;
};

/**
 * Bottom sheet on phones (grab handle, radius xl), centred 480 px dialog on larger screens. Moves focus into the sheet on
 * open, keeps Tab inside it, closes on Escape and returns focus to where it was.
 */
export function Sheet({ open, onClose, title, caption, children, wide }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const el = panel.current!;
    // A field with autoFocus has already taken focus by now; otherwise focus the panel.
    if (!el.contains(document.activeElement)) el.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(focusable)].filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      returnTo?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  // Rendered on <body>: a sheet opened from inside the sticky header (Demo button on a phone)
  // would otherwise be positioned against the header, whose backdrop-filter makes it the
  // containing block for position: fixed, and end up off-screen.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <div
        ref={panel}
        tabIndex={-1}
        className={cx(
          'relative max-h-[92vh] w-full overflow-y-auto rounded-t-xl bg-surface px-5 pb-5 pt-3 shadow-e3 outline-none safe-bottom sm:rounded-xl sm:pt-5',
          wide ? 'sm:max-w-2xl' : 'sm:max-w-[480px]',
        )}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-line sm:hidden" aria-hidden />
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0 pt-2">
            <h2 id={titleId} className="truncate text-heading text-ink">
              {title}
            </h2>
            {caption && <p className="text-small text-ink-2">{caption}</p>}
          </div>
          <button type="button" onClick={onClose} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sunken text-ink hover:bg-line" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
