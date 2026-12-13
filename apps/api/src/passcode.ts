/**
 * The 4-digit passcode (the API calls it `pin`). The same rule as the web app's
 * apps/web/src/lib/passcode.ts, so a code the screen accepts is never refused here and the
 * server still refuses easy codes from any client.
 */
const EASY = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '2345', '3456', '4567', '5678', '6789', '0123', '4321', '3210', '9876', '1212', '6969', '1122', '2580', '0852']);

export const WEAK_PASSCODE_MESSAGE = 'Choose a harder passcode. Avoid repeated or sequential digits, and your birth year.';

/** Why a new passcode is too easy, or null if it's fine. */
export function weakPasscode(code: string, birthYear?: string | null): string | null {
  if (!/^\d{4}$/.test(code)) return 'Use 4 numbers.';
  const steps = [1, 2, 3].map((i) => Number(code[i]) - Number(code[i - 1]));
  const sequential = steps.every((s) => s === 1) || steps.every((s) => s === -1);
  if (EASY.has(code) || sequential || /^(\d)\1{3}$/.test(code) || (birthYear && code === birthYear)) return WEAK_PASSCODE_MESSAGE;
  return null;
}

export function birthYearOf(dob: Date | string | null | undefined): string | null {
  if (!dob) return null;
  return typeof dob === 'string' ? dob.slice(0, 4) : String(dob.getFullYear());
}
