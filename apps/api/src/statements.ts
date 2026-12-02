/**
 * M-Pesa statement import for reconciliation (SCRUM-51 / BL-071).
 *
 * Takes the organisation statement exported from the M-Pesa org portal (CSV) and records each
 * completed customer payment and B2C payout in partner_statement_lines, keyed by the reference
 * the ledger uses, so the daily reconciliation compares like with like:
 *   - STK / paybill / till payments: the M-Pesa receipt (what the ledger stores), or, for a
 *     payment the status query settled before the receipt was known, that request's checkout id
 *   - B2C payouts: our payout reference (OriginatorConversationID), found via the M-Pesa receipt
 * Unmatched lines keep the M-Pesa receipt, so reconciliation raises them as missing in the ledger.
 * Re-importing the same statement is harmless: lines are unique by reference.
 */
import type pg from 'pg';
import { maybe, one, q, tx } from './db.js';
import { AppError } from './http.js';

export type StatementRow = {
  receipt: string;
  completedAt: Date | null;
  details: string;
  status: string;
  paidIn: number; // cents
  withdrawn: number; // cents
  reasonType: string;
  otherParty: string;
};

/** RFC 4180-ish CSV: quoted fields, doubled quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

/** "1,500.00" / "-1500" / "" -> cents (absolute value). */
function cents(v: string | undefined): number {
  const t = (v ?? '').replace(/[,\s]/g, '').replace(/^-/, '');
  if (t === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new AppError(400, 'BAD_STATEMENT', `Unreadable amount "${v}"`);
  const [w, f = ''] = t.split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
}

/** Statement times are Nairobi local ("2026-12-02 14:03:11" or "02-12-2026 14:03:11"). */
function nairobiTime(v: string | undefined): Date | null {
  const t = (v ?? '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}+03:00`);
  m = t.match(/^(\d{2})[-/](\d{2})[-/](\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] ?? '00'}+03:00`);
  return null;
}

/** Org-portal exports start with a few lines about the account; the table starts at "Receipt No.". */
export function parseMpesaStatement(text: string): StatementRow[] {
  const rows = parseCsv(text);
  const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');
  const hi = rows.findIndex((r) => r.some((c) => norm(c) === 'receiptno'));
  if (hi < 0) throw new AppError(400, 'BAD_STATEMENT', 'This does not look like an M-Pesa statement: no "Receipt No." column.');
  const header = rows[hi].map(norm);
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const idx = {
    receipt: col('receiptno'),
    completed: col('completiontime'),
    details: col('details'),
    status: col('transactionstatus'),
    paidIn: col('paidin'),
    withdrawn: col('withdrawn', 'withdrawen'),
    reason: col('reasontype'),
    other: col('otherpartyinfo'),
  };
  for (const k of ['receipt', 'completed', 'status', 'paidIn', 'withdrawn'] as const) {
    if (idx[k] < 0) throw new AppError(400, 'BAD_STATEMENT', `The statement is missing the ${k} column.`);
  }
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  return rows
    .slice(hi + 1)
    .filter((r) => /^[A-Z0-9]{8,12}$/.test(get(r, idx.receipt)))
    .map((r) => ({
      receipt: get(r, idx.receipt),
      completedAt: nairobiTime(get(r, idx.completed)),
      details: get(r, idx.details),
      status: get(r, idx.status),
      paidIn: cents(get(r, idx.paidIn)),
      withdrawn: cents(get(r, idx.withdrawn)),
      reasonType: get(r, idx.reason),
      otherParty: get(r, idx.other),
    }));
}

type Kind = 'c2b' | 'b2c' | 'fee' | 'other';

/** What a statement line is, from its reason type and direction. */
export function classify(r: StatementRow): Kind {
  const reason = `${r.reasonType} ${r.details}`.toLowerCase();
  if (/charge|fee|commission/.test(reason)) return 'fee';
  if (r.withdrawn > 0 && /business payment|salary payment|promotion payment|b2c|to customer/.test(reason)) return 'b2c';
  if (r.paidIn > 0 && !/transfer|settle|working account|utility account|revers/.test(reason)) return 'c2b';
  return 'other';
}

/** 2547XXXXXXXX from "254712345678 - JANE DOE" (null when masked or absent). */
function partyPhone(info: string): { full: string | null; last3: string | null } {
  const m = info.match(/(?:\+?254|0)([17][\d*]{8})/);
  if (!m) return { full: null, last3: null };
  const digits = m[1];
  return { full: /^\d{9}$/.test(digits) ? `+254${digits}` : null, last3: /\d{3}$/.test(digits) ? digits.slice(-3) : null };
}

/**
 * The ledger reference this M-Pesa receipt reconciles against. `why` says why there is none, and is
 * kept on the statement line so operations can see it next to the reconciliation exception.
 */
async function ledgerRef(c: pg.PoolClient, r: StatementRow, kind: 'c2b' | 'b2c'): Promise<{ ref: string | null; why?: string }> {
  if (await maybe(c, `select 1 from ledger_transactions where external_ref = $1 limit 1`, [r.receipt])) return { ref: r.receipt };
  if (kind === 'b2c') {
    const p = await maybe(c, `select partner_ref from payouts where mpesa_receipt = $1`, [r.receipt]);
    return p ? { ref: p.partner_ref } : { ref: null, why: 'no payout with this M-Pesa receipt' };
  }
  const stk = await maybe(c, `select t.external_ref from mpesa_stk_requests s join ledger_transactions t on t.id = s.ledger_txn_id where s.receipt = $1`, [r.receipt]);
  if (stk) return { ref: stk.external_ref };
  // Settled by the status query before the receipt was known: match one request by amount, time and payer.
  if (!r.completedAt) return { ref: null, why: 'no ledger entry, and no completion time to match on' };
  const phone = partyPhone(r.otherParty);
  const cands = await q(
    c,
    `select s.id, s.phone, t.external_ref from mpesa_stk_requests s join ledger_transactions t on t.id = s.ledger_txn_id
      where s.status = 'succeeded' and s.receipt is null and s.resolved_by = 'status_query' and s.amount = $1
        and s.created_at between $2::timestamptz - interval '30 minutes' and $2::timestamptz + interval '5 minutes'
      for update of s`,
    [r.paidIn, r.completedAt.toISOString()],
  );
  const match = cands.filter((s) => (phone.full ? s.phone === phone.full : phone.last3 ? s.phone.endsWith(phone.last3) : true));
  if (match.length === 0) return { ref: null, why: 'no ledger entry or matching M-Pesa request' };
  if (match.length > 1) return { ref: null, why: `${match.length} status-query payments match on amount, time and payer; match by hand` };
  // `receipt is null` here too: a late callback may have set it since the select.
  const set = await q(c, `update mpesa_stk_requests set receipt = $2 where id = $1 and receipt is null returning id`, [match[0].id, r.receipt]);
  if (!set.length) return { ref: null, why: 'the matching request already has another receipt' };
  return { ref: match[0].external_ref };
}

export type ImportSummary = { importId: string; rows: number; inserted: number; duplicates: number; matchedToLedger: number; unmatched: number; skipped: number; fees: number };

export async function importMpesaStatement(csv: string, opts: { fileName?: string | null; actorId: string | null }): Promise<ImportSummary> {
  const rows = parseMpesaStatement(csv);
  if (rows.length === 0) throw new AppError(400, 'BAD_STATEMENT', 'The statement has no transactions.');
  return tx(opts.actorId, async (c) => {
    let inserted = 0, duplicates = 0, skipped = 0, fees = 0, matched = 0, unmatched = 0;
    const pending: { channel: string; key: string; amount: number; at: Date | null; receipt: string; note: string }[] = [];
    for (const r of rows) {
      const kind = classify(r);
      if (r.status.toLowerCase() !== 'completed' || kind === 'other') { skipped++; continue; }
      if (kind === 'fee') { fees += r.withdrawn; skipped++; continue; }
      const { ref, why } = await ledgerRef(c, r, kind);
      ref ? matched++ : unmatched++;
      pending.push({
        channel: kind === 'c2b' ? 'mpesa_c2b' : 'mpesa_b2c',
        key: ref ?? r.receipt,
        amount: kind === 'c2b' ? r.paidIn : -r.withdrawn,
        at: r.completedAt,
        receipt: r.receipt,
        note: `${r.reasonType || r.details}${why ? ` | unmatched: ${why}` : ''}`.slice(0, 300),
      });
    }
    // reduce, not Math.min(...times): a big statement would overflow the call stack.
    const times = rows.map((r) => r.completedAt?.getTime()).filter((t): t is number => !!t);
    const first = times.reduce((a, b) => Math.min(a, b), Infinity);
    const last = times.reduce((a, b) => Math.max(a, b), -Infinity);
    const imp = await one(
      c,
      `insert into statement_imports (source, file_name, imported_by, rows_total, inserted, duplicates, skipped, fees, period_from, period_to)
       values ('mpesa_org_portal_csv', $1, $2, $3, 0, 0, $4, $5, $6, $7) returning id`,
      [opts.fileName ?? null, opts.actorId, rows.length, skipped, fees, times.length ? new Date(first) : null, times.length ? new Date(last) : null],
    );
    for (const p of pending) {
      const ins = await q(
        c,
        `insert into partner_statement_lines (channel, receipt, amount, occurred_at, note, source, import_id, mpesa_receipt)
         values ($1,$2,$3,coalesce($4, app_now()),$5,'mpesa_statement',$6,$7) on conflict (receipt) do nothing returning id`,
        [p.channel, p.key, p.amount, p.at, p.note, imp.id, p.receipt],
      );
      ins.length ? inserted++ : duplicates++;
    }
    await q(c, `update statement_imports set inserted = $2, duplicates = $3 where id = $1`, [imp.id, inserted, duplicates]);
    return { importId: imp.id, rows: rows.length, inserted, duplicates, matchedToLedger: matched, unmatched, skipped, fees };
  });
}
