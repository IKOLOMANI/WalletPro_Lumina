/**
 * Group account numbers (SCRUM-105): `GRP-482913-1` = prefix, 6 random digits, Luhn check digit.
 * The database assigns and guards the number (migration V022); this is the reading side: validate what
 * a person typed, and find the group, for members only.
 */
import type pg from 'pg';
import { AppError } from './http.js';
import { maybe } from './db.js';

/** The Luhn check digit for a digit string: the same rule as the database function luhn_digit() (V017). */
export function groupCheckDigit(digits: string): number {
  const sum = [...digits].reverse().reduce((s, ch, i) => {
    let d = Number(ch);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } // the digit next to the check digit is doubled
    return s + d;
  }, 0);
  return (10 - (sum % 10)) % 10;
}

/** Accepts `grp 482913 7`, `GRP-482913-1`, `4829137`; returns the canonical form, or null if it is not a valid number. */
export function normaliseGroupAccountNumber(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s_-]+/g, '');
  const m = /^(?:GRP)?(\d{6})(\d)$/.exec(s);
  if (!m) return null;
  return Number(m[2]) === groupCheckDigit(m[1]!) ? `GRP-${m[1]}-${m[2]}` : null;
}

export const invalidGroupNumber = () =>
  new AppError(400, 'INVALID_GROUP_NUMBER', "That group account number isn't right. Check it and try again. It looks like GRP-482913-1.");
export const groupNotFound = () => new AppError(404, 'GROUP_NOT_FOUND', "We couldn't find a group of yours with that account number.");

/**
 * Find an active group of the caller's by account number. A number that is well formed but unknown, or a group
 * the caller isn't in, gets the same 404 (a member-only fact: no hint that the group exists).
 */
export async function groupByAccountNumber(c: pg.PoolClient | pg.Pool, userId: string, raw: string) {
  const number = normaliseGroupAccountNumber(raw);
  if (!number) throw invalidGroupNumber();
  const g = await maybe(
    c,
    `select g.id, g.name, g.status, g.account_number from groups g join group_members m on m.group_id = g.id and m.user_id = $2 and m.status = 'active' where g.account_number = $1`,
    [number, userId],
  );
  if (!g) throw groupNotFound();
  return g as { id: string; name: string; status: string; account_number: string };
}
