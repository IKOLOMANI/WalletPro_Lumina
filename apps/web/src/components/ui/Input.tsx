import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes } from 'react';
import { cx } from './cx';

export type ControlSize = 'sm' | 'md' | 'lg';
// Forms use lg (56 px, system.md §4 Inputs); compact filters sm/md.
const heights: Record<ControlSize, string> = { sm: 'h-control-sm text-small', md: 'h-control-md text-body', lg: 'h-control-lg text-body' };

const control =
  'w-full rounded-md border-[1.5px] border-line bg-surface text-ink placeholder:text-ink-3 transition focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-500/15 aria-[invalid=true]:border-neg-500 aria-[invalid=true]:ring-neg-500/15 disabled:bg-sunken disabled:text-ink-3';

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> & {
  /** Height: "lg" (default) for forms, "sm"/"md" for compact filters. */
  size?: ControlSize;
  /** Fixed text shown inside the field before the value, e.g. "KES". */
  prefix?: string;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, prefix, size = 'lg', ...rest }, ref) => (
  <div className="relative">
    {prefix && (
      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-body font-bold text-ink-3" aria-hidden>
        {prefix}
      </span>
    )}
    <input ref={ref} className={cx(control, heights[size], 'px-4', prefix && 'pl-14', className)} {...rest} />
  </div>
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: ControlSize }>(({ className, children, size = 'lg', ...rest }, ref) => (
  <select ref={ref} className={cx(control, heights[size], 'px-3.5', className)} {...rest}>
    {children}
  </select>
));
Select.displayName = 'Select';
