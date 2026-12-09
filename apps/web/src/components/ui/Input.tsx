import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes } from 'react';
import { cx } from './cx';

export type ControlSize = 'sm' | 'md' | 'lg';
const heights: Record<ControlSize, string> = { sm: 'h-control-sm text-sm', md: 'h-control-md text-[15px]', lg: 'h-control-lg text-base' };

const control =
  'w-full rounded-control border border-line bg-surface text-ink placeholder:text-sub/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 aria-[invalid=true]:border-bad aria-[invalid=true]:ring-bad/20 disabled:opacity-60';

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> & {
  /** Height: "lg" (default) for forms, "sm" for compact filters. */
  size?: ControlSize;
  /** Fixed text shown inside the field before the value, e.g. "KES" or "+254". */
  prefix?: string;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, prefix, size = 'lg', ...rest }, ref) => (
  <div className="relative">
    {prefix && (
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-sub" aria-hidden>
        {prefix}
      </span>
    )}
    <input ref={ref} className={cx(control, heights[size], 'px-3.5', prefix && 'pl-12', className)} {...rest} />
  </div>
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { size?: ControlSize }>(({ className, children, size = 'lg', ...rest }, ref) => (
  <select ref={ref} className={cx(control, heights[size], 'px-3', className)} {...rest}>
    {children}
  </select>
));
Select.displayName = 'Select';
