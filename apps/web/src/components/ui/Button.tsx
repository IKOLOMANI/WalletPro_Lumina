import { Loader2 } from 'lucide-react';
import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'good' | 'mpesa';
export type ButtonSize = 'sm' | 'md' | 'lg';

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize; block?: boolean };

const base =
  'relative inline-flex items-center justify-center gap-2 rounded-control font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100 aria-disabled:opacity-50';
const sizes: Record<ButtonSize, string> = {
  // Small buttons keep their look but get an invisible 44 px hit area (WCAG 2.5.5).
  sm: 'h-control-sm px-3 text-sm after:absolute after:-inset-y-1 after:inset-x-0 after:content-[""]',
  md: 'h-control-md px-4 text-[15px]',
  lg: 'h-control-lg px-5 text-base',
};
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-brand-fg hover:opacity-90',
  secondary: 'bg-muted text-ink hover:bg-line',
  ghost: 'text-brand hover:bg-brand-soft',
  danger: 'bg-bad-soft text-bad hover:opacity-90',
  good: 'bg-good text-white hover:opacity-90',
  mpesa: 'bg-mpesa text-white hover:opacity-90',
};

/** Class names for anything that should look like a button. */
export function buttonClass({ variant = 'primary', size = 'md', block }: StyleProps = {}, className?: string) {
  return cx(base, sizes[size], variants[variant], block && 'w-full', className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & StyleProps & { loading?: boolean };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, block, loading, className, children, disabled, ...rest }, ref) => (
    <button ref={ref} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size, block }, className)} {...rest}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  ),
);
Button.displayName = 'Button';

/** An in-app link styled as a button. Use instead of wrapping a <Button> in a <Link>. */
export const ButtonLink = forwardRef<HTMLAnchorElement, LinkProps & StyleProps>(({ variant, size, block, className, ...rest }, ref) => (
  <Link ref={ref} className={buttonClass({ variant, size, block }, className)} {...rest} />
));
ButtonLink.displayName = 'ButtonLink';

/** A plain anchor (downloads, API exports) styled as a button. */
export const ButtonAnchor = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement> & StyleProps>(
  ({ variant, size, block, className, ...rest }, ref) => <a ref={ref} className={buttonClass({ variant, size, block }, className)} {...rest} />,
);
ButtonAnchor.displayName = 'ButtonAnchor';
