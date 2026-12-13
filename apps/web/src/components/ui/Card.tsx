import { forwardRef, type HTMLAttributes } from 'react';
import { cx } from './cx';

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Inner padding: 16 px for list cards, 20 px for request cards. Lists edge to edge use "none". */
  padding?: 'none' | 'sm' | 'md' | 'lg';
};

const pads = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-5' };

/** Surface card: radius lg, elevation e1, no border (system.md §4 Card / list). */
export const Card = forwardRef<HTMLDivElement, CardProps>(({ className, padding = 'none', ...rest }, ref) => (
  <div ref={ref} className={cx('rounded-lg bg-surface shadow-e1', pads[padding], className)} {...rest} />
));
Card.displayName = 'Card';
