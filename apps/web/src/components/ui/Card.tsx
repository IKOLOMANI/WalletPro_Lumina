import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx';

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Inner padding. Lists that run edge to edge use "none". */
  padding?: 'none' | 'sm' | 'md' | 'lg';
};

const pads = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-6' };

export const Card = forwardRef<HTMLDivElement, CardProps>(({ className, padding = 'none', ...rest }, ref) => (
  <div ref={ref} className={cx('rounded-card border border-line bg-surface shadow-card', pads[padding], className)} {...rest} />
));
Card.displayName = 'Card';
