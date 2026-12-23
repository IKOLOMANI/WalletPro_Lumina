/**
 * Group account number routes (SCRUM-105). Members only; contract in docs/api/group-account-number.md.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { bankPayInDetails } from '../bank.js';
import { groupByAccountNumber } from '../groupNumber.js';
import { me, parse } from '../http.js';
import { requireMember } from './groups.js';

export default async function groupNumberRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };

  // Resolve a typed account number to one of MY groups: for "pay a group by number". Never reveals other groups.
  app.get('/api/groups/lookup', { config: user }, async (req) => {
    const u = me(req);
    const { accountNumber } = parse(z.object({ accountNumber: z.string().trim().min(1, 'Enter the group account number').max(30) }), req.query);
    const g = await groupByAccountNumber(pool, u.id, accountNumber);
    return { group: { id: g.id, name: g.name, status: g.status, accountNumber: g.account_number } };
  });

  // Where to send a bank transfer for this group: the same bank details as wallets, with the group's number as the reference.
  app.get('/api/groups/:id/payin', { config: user }, async (req) => {
    const u = me(req);
    const g = await requireMember(pool, (req.params as any).id, u.id);
    // `accountNumber` is the BANK's account number (from bankPayInDetails). The group's own number is a separate
    // field so it can never overwrite the bank account: it is the payment reference.
    return { ...bankPayInDetails(g.account_number, 'group'), groupName: g.name, groupAccountNumber: g.account_number };
  });
}
