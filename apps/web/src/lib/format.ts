/** Amounts arrive as integer cents. */
export function kes(cents: number | null | undefined, opts: { sign?: boolean; decimals?: boolean } = {}) {
  const v = (cents ?? 0) / 100;
  const s = Math.abs(v).toLocaleString('en-KE', {
    minimumFractionDigits: opts.decimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  const sign = opts.sign ? (v > 0 ? '+' : v < 0 ? '−' : '') : v < 0 ? '−' : '';
  return `${sign}KES ${s}`;
}

const TZ = 'Africa/Nairobi';

export function date(d: string | Date | null | undefined) {
  if (!d) return '';
  const dt = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : new Date(d);
  return dt.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
}

export function dateTime(d: string | Date | null | undefined) {
  if (!d) return '';
  return new Date(d).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

/** Relative to the app clock (which may be fast-forwarded in the demo). */
export function timeLeft(until: string | Date, now: Date = new Date()) {
  const ms = new Date(until).getTime() - now.getTime();
  if (ms <= 0) return 'expired';
  const h = Math.floor(ms / 3600000);
  if (h >= 48) return `${Math.floor(h / 24)} days left`;
  if (h >= 1) return `${h} h left`;
  return `${Math.max(1, Math.floor(ms / 60000))} min left`;
}

export function pct(bps: number | null | undefined) {
  return `${((bps ?? 0) / 100).toLocaleString('en-KE', { maximumFractionDigits: 2 })}%`;
}

/** Kenyan phone for display: "0712 345 678" (system.md §3). Accepts +254… or 07…/01…. */
export function phone(p: string | null | undefined) {
  if (!p) return '';
  const local = p.replace(/\s+/g, '').replace(/^\+?254/, '0');
  return /^0\d{9}$/.test(local) ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : p;
}

export const SEAT_LABEL: Record<string, string> = { chairperson: 'Chairperson', treasurer: 'Treasurer', secretary: 'Secretary' };

export function initials(name?: string | null) {
  return (name ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export const KIND_LABEL: Record<string, string> = {
  contribution: 'Contribution',
  savings_deposit: 'Deposit',
  savings_withdrawal: 'Withdrawal',
  payout: 'Payout',
  payout_refund: 'Refund',
  member_transfer: 'Sent to member',
  pot_transfer: 'Pot transfer',
  loan_disbursement: 'Loan disbursed',
  loan_repayment: 'Loan repayment',
  savings_offset: 'Wallet offset',
  interest_credit: 'Interest',
  reversal: 'Reversal',
  adjustment: 'Adjustment',
};

/** "Good morning / afternoon / evening" by Nairobi time (system.md §3). */
export function greeting(now: Date = new Date()) {
  const h = Number(now.toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: TZ }));
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Day header for grouped lists: "Today, 9 Dec", "Yesterday", "Mon 7 Dec". */
export function dayLabel(d: string | Date, now: Date = new Date()) {
  const key = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: TZ });
  const dt = new Date(d);
  const yest = new Date(now.getTime() - 86400000);
  const short = dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
  if (key(dt) === key(now)) return `Today, ${short}`;
  if (key(dt) === key(yest)) return 'Yesterday';
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ }).replace(',', '');
}

/** "14:31" in Nairobi time. */
export function time(d: string | Date) {
  return new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

/** Masked or full phone for display: "+254700***003" → "0700 ••• 003". */
export function maskedPhone(p: string | null | undefined) {
  if (!p) return '';
  const local = p.replace(/\s+/g, '').replace(/^\+?254/, '0');
  const m = /^(0\d{3})\*+(\d{3})$/.exec(local);
  return m ? `${m[1]} ••• ${m[2]}` : phone(p);
}

/** "Expires in 2 days" / "Expires in 5 hours" (relative to the app clock); urgent under 12 h. */
export function expiresIn(until: string | Date, now: Date = new Date()) {
  const ms = new Date(until).getTime() - now.getTime();
  if (ms <= 0) return { text: 'Expired', urgent: true };
  const h = Math.floor(ms / 3600000);
  const text = h >= 48 ? `Expires in ${Math.floor(h / 24)} days` : h >= 1 ? `Expires in ${h} hour${h === 1 ? '' : 's'}` : `Expires in ${Math.max(1, Math.floor(ms / 60000))} min`;
  return { text, urgent: h < 12 };
}

/** Money input as the user types: "5000" → "5,000", keeps up to 2 decimals. Parse with Number(v.replace(/,/g, '')). */
export function formatAmountInput(v: string) {
  const clean = v.replace(/[^\d.]/g, '');
  const [int = '', ...rest] = clean.split('.');
  const dec = rest.join('').slice(0, 2);
  const grouped = int.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return clean.includes('.') ? `${grouped || '0'}.${dec}` : grouped;
}

/** Mask full or partly masked Kenyan numbers inside free text: "+254700***003" → "0700 ••• 003". */
export function maskPhonesIn(text: string) {
  return text.replace(/\+?254(\d{3})\*+(\d{3})/g, (_, a, b) => `0${a} ••• ${b}`);
}

/** "15/01/2027" → "2027-01-15", or '' while incomplete or not a real date. */
export function dmyToIso(v: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
  if (!m) return '';
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** "2027-01-15" → "15/01/2027". */
export const isoToDmy = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** Type digits, get "dd/mm/yyyy" as you go. */
export function formatDmyInput(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}
