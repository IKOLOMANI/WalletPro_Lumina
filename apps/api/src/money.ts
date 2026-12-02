import { z } from 'zod';

/** KES amount from the client (up to 2 decimals) -> integer cents. */
export const kesAmount = (min = 1, max = 10_000_000) =>
  z
    .number({ invalid_type_error: 'Enter an amount' })
    .min(min, `Minimum is KES ${min.toLocaleString('en-KE')}`)
    .max(max, `Maximum is KES ${max.toLocaleString('en-KE')}`)
    .refine((v) => Math.round(v * 100) === Math.round(v * 100 * 1000) / 1000, 'Use at most 2 decimal places')
    .transform((v) => Math.round(v * 100));

export const SEATS = ['chairperson', 'treasurer', 'secretary'] as const;
export type Seat = (typeof SEATS)[number];
