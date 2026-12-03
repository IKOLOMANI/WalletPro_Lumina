import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, ok, one, pool, setup, teardown } from './helpers.js';
import { tx } from '../src/db.js';
import { post, systemAccount } from '../src/ledger.js';

/**
 * SCRUM-55: group history reads each group account's newest entries from its index and merges
 * them. Check the merge across the wallet and a pot, and that paging visits every entry once.
 */
before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

describe('SCRUM-55 group history paging', () => {
  test('pages merge wallet and pot entries newest first and cover every entry exactly once', async () => {
    const g = await activeGroup(0);
    const wallet = (await one(pool, `select wallet_account_id from groups where id = $1`, [g.id])).wallet_account_id;
    const pot = (await one(pool, `insert into accounts (kind, name, owner_group_id) values ('group_pot','Pot',$1) returning id`, [g.id])).id;
    // 60 entries, alternating between wallet and pot in uneven runs.
    for (let i = 0; i < 40; i++) {
      await tx(null, async (c) =>
        post(c, { kind: 'adjustment', key: `h-in-${i}`, description: `in ${i}`, groupId: g.id, lines: [{ accountId: await systemAccount(c, 'SUSPENSE'), amount: -1000 }, { accountId: wallet, amount: 1000 }] }),
      );
      if (i % 2 === 0) {
        await tx(null, async (c) => post(c, { kind: 'pot_transfer', key: `h-pot-${i}`, description: `pot ${i}`, groupId: g.id, lines: [{ accountId: wallet, amount: -100 }, { accountId: pot, amount: 100 }] }));
      }
    }
    const expected = (
      await pool.query(`select e.id from ledger_entries e join accounts a on a.id = e.account_id where a.owner_group_id = $1 order by e.id desc`, [g.id])
    ).rows.map((r) => String(r.id));
    assert.equal(expected.length, 80); // 40 wallet credits + 20 x (wallet debit + pot credit)

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await ok(g.chair, 'GET', `/api/groups/${g.id}/transactions${cursor ? `?before=${cursor}` : ''}`);
      assert.ok(page.items.length <= 25);
      seen.push(...page.items.map((i: any) => String(i.cursor)));
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, expected);

    const accounts = new Set((await ok(g.chair, 'GET', `/api/groups/${g.id}/transactions`)).items.map((i: any) => i.account_kind));
    assert.deepEqual([...accounts].sort(), ['group_pot', 'group_wallet']);
  });
});
