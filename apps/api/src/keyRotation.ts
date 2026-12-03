import { config, type PiiKeyring } from './config.js';
import { pool, q, tx } from './db.js';
import { decryptPii, encryptPii } from './security.js';

/**
 * BL-006: re-encrypt PII sealed with an older key version under the active key.
 *
 * Runs in small batches from the job scheduler (and the `keys rotate` command), so adding a new
 * key to PII_ENC_KEYS is all it takes to rotate: within a few runs every row is on the new key
 * and walletpro_pii_rows_on_old_key drops to 0, after which the old key can be retired.
 * Rows are locked with SKIP LOCKED, so several API instances can run it at once.
 */
export async function reencryptPii(keyring: PiiKeyring = config.pii, batch = config.piiReencryptBatch): Promise<{ reencrypted: number }> {
  return tx(null, async (c) => {
    const rows = await q(
      c,
      `select id, national_id_enc from users
        where national_id_enc is not null and get_byte(national_id_enc, 0) <> $1
        limit $2 for update skip locked`,
      [keyring.active, batch],
    );
    for (const r of rows) {
      await q(c, `update users set national_id_enc = $2 where id = $1`, [r.id, encryptPii(decryptPii(r.national_id_enc, keyring), keyring)]);
    }
    return { reencrypted: rows.length };
  });
}

/** Rows per key version, e.g. { "1": 120, "2": 4000 }. */
export async function piiKeyStatus(): Promise<Record<string, number>> {
  const rows = await q(pool, `select get_byte(national_id_enc, 0) as version, count(*)::int as n from users where national_id_enc is not null group by 1 order by 1`);
  return Object.fromEntries(rows.map((r) => [String(r.version), r.n]));
}
