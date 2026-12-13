import { Loader2 } from 'lucide-react';
import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cx } from './cx';

/**
 * Lumina buttons (docs/design/system.md §4 Button).
 * - primary: the one main action. mpesa: anything that triggers an M-Pesa prompt (the only green button).
 * - accent / on-dark: primary / secondary action on an indigo hero card.
 * - secondary: secondary row. ghost: stand-alone text links ("See all").
 * - danger-ghost: Reject, Cancel… (always opens a confirm sheet). danger: only inside that sheet.
 */
export type ButtonVariant = 'primary' | 'mpesa' | 'accent' | 'on-dark' | 'secondary' | 'ghost' | 'danger-ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize; block?: boolean };

const base =
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md [&_svg]:shrink-0 font-semibold transition duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:pointer-events-none aria-disabled:pointer-events-none';
const sizes: Record<ButtonSize, string> = {
  sm: 'h-control-sm min-w-11 px-4 text-small',
  md: 'h-control-md min-w-12 px-5 text-body',
  lg: 'h-control-lg min-w-12 px-6 text-[17px] font-bold',
};
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800',
  mpesa: 'bg-mpesa text-white shadow-e2 hover:brightness-95',
  accent: 'bg-gold-400 font-bold text-brand-950 hover:bg-gold-500',
  'on-dark': 'bg-white/10 text-white hover:bg-white/15',
  secondary: 'bg-surface text-ink shadow-e1 hover:bg-sunken [&_svg]:text-brand-600',
  ghost: 'px-3 font-bold text-brand-600 hover:bg-brand-50',
  'danger-ghost': 'px-3 font-bold text-neg-700 hover:bg-neg-50',
  danger: 'bg-neg-700 text-white hover:brightness-95',
};
// Disabled is explicit, not an opacity trick; pair it with a helper line saying why.
const disabled: Record<ButtonVariant, string> = {
  primary: 'disabled:bg-sunken disabled:text-ink-3 disabled:shadow-none',
  mpesa: 'disabled:bg-sunken disabled:text-ink-3 disabled:shadow-none',
  accent: 'disabled:bg-white/20 disabled:text-white/70',
  'on-dark': 'disabled:text-white/50',
  secondary: 'disabled:bg-sunken disabled:text-ink-3 disabled:shadow-none',
  ghost: 'disabled:text-ink-3',
  'danger-ghost': 'disabled:text-ink-3',
  danger: 'disabled:bg-sunken disabled:text-ink-3',
};

/** Class names for anything that should look like a button. */
export function buttonClass({ variant = 'primary', size = 'md', block }: StyleProps = {}, className?: string) {
  return cx(base, sizes[size], variants[variant], disabled[variant], block && 'w-full', className);
}

/** The white "M-PESA" chip at the start of M-Pesa buttons. Decorative: the label says M-Pesa. */
function MpesaChip() {
  return (
    <span aria-hidden className="shrink-0 whitespace-nowrap rounded-sm bg-white px-1.5 py-1 text-xs font-extrabold leading-none tracking-wide text-mpesa">
      M-PESA
    </span>
  );
}

// The chip needs room: md and lg M-Pesa buttons only (small ones sit in tight rows).
function Content({ variant, size, loading, children }: { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean; children: ReactNode }) {
  return (
    <>
      {loading ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden /> : variant === 'mpesa' && size !== 'sm' && <MpesaChip />}
      {children}
    </>
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & StyleProps & { loading?: boolean };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ variant, size, block, loading, className, children, disabled, ...rest }, ref) => (
  <button ref={ref} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size, block }, className)} {...rest}>
    <Content variant={variant} size={size} loading={loading}>
      {children}
    </Content>
  </button>
));
Button.displayName = 'Button';

/** An in-app link styled as a button. Use instead of wrapping a <Button> in a <Link>. */
export const ButtonLink = forwardRef<HTMLAnchorElement, LinkProps & StyleProps>(({ variant, size, block, className, children, ...rest }, ref) => (
  <Link ref={ref} className={buttonClass({ variant, size, block }, className)} {...rest}>
    <Content variant={variant} size={size}>{children}</Content>
  </Link>
));
ButtonLink.displayName = 'ButtonLink';

/** A plain anchor (downloads, API exports) styled as a button. */
export const ButtonAnchor = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement> & StyleProps>(({ variant, size, block, className, children, ...rest }, ref) => (
  <a ref={ref} className={buttonClass({ variant, size, block }, className)} {...rest}>
    <Content variant={variant} size={size}>{children}</Content>
  </a>
));
ButtonAnchor.displayName = 'ButtonAnchor';
