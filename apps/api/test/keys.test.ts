import './keys.env.js';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { ok, one, pool, q, setup, teardown, user } from './helpers.js';
import { config, loadPiiKeyring } from '../src/config.js';
import { decryptPii, encryptPii, piiKeyVersion } from '../src/security.js';
import { piiKeyStatus, reencryptPii } from '../src/keyRotation.js';
import { runJobs } from '../src/jobs.js';

/** SCRUM-10 / BL-006: versioned PII encryption keys rotate without losing data. */
let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

const b64 = (s: string) => createHash('sha256').update(s).digest('base64');

async function metric(name: string): Promise<number> {
  const r = await app.inject({ method: 'GET', url: '/metrics' });
  return Number(r.body.match(new RegExp(`^${name} (\\d+)$`, 'm'))?.[1]);
}

describe('SCRUM-10 PII keyring', () => {
  test('version 1 is derived from APP_SECRET; extra keys come from PII_ENC_KEYS and the highest is active', () => {
    const only = loadPiiKeyring('s');
    assert.deepEqual([...only.keys.keys()], [1]);
    assert.equal(only.active, 1);
    const k = loadPiiKeyring('s', `2:${b64('a')}, 3:${b64('b')}`);
    assert.deepEqual([...k.keys.keys()], [1, 2, 3]);
    assert.equal(k.active, 3);
    // A new key can be deployed everywhere before it is used for new data.
    assert.equal(loadPiiKeyring('s', `2:${b64('a')},3:${b64('b')}`, '2').active, 2);
  });

  test('misconfigured keys stop the app at start-up instead of corrupting data', () => {
    assert.throws(() => loadPiiKeyring('s', `1:${b64('a')}`), /2\.\.255/);
    assert.throws(() => loadPiiKeyring('s', `2:${randomBytes(16).toString('base64')}`), /32 bytes/);
    assert.throws(() => loadPiiKeyring('s', `2:${b64('a')},2:${b64('b')}`), /twice/);
    assert.throws(() => loadPiiKeyring('s', 'not-a-key'), /look like/);
    assert.throws(() => loadPiiKeyring('s', `2:${b64('a')}`, '3'), /not a configured key version/);
  });

  test('new data uses the active key; data under an older key still decrypts', () => {
    const v1 = loadPiiKeyring('s');
    const both = loadPiiKeyring('s', `2:${b64('a')}`);
    const old = encryptPii('12345678', v1);
    assert.equal(piiKeyVersion(old), 1);
    assert.equal(piiKeyVersion(encryptPii('12345678', both)), 2);
    assert.equal(decryptPii(old, both), '12345678');
  });

  test('an unknown version or a tampered ciphertext is refused, never decrypted to garbage', () => {
    const both = loadPiiKeyring('s', `2:${b64('a')}`);
    const blob = encryptPii('12345678', both);
    assert.throws(() => decryptPii(blob, loadPiiKeyring('s')), /version 2 is not configured/);
    const tampered = Buffer.from(blob);
    tampered[tampered.length - 1] ^= 1;
    assert.throws(() => decryptPii(tampered, both));
    // The same version number with a different key (e.g. APP_SECRET rotated too early).
    assert.throws(() => decryptPii(encryptPii('x', loadPiiKeyring('old')), loadPiiKeyring('new')));
  });
});

describe('SCRUM-10 key rotation', () => {
  test('the scheduled job moves every row to the new key, in batches, and the ops console still reads them', async () => {
    assert.equal(config.pii.active, 2);
    const reviewer = await user({ roles: ['ops'] });
    const people = [await user({ kyc: 'in_review' }), await user(), await user()];
    // Put them back on the legacy key, as data written before rotation would be.
    const ids: Record<string, string> = {};
    for (const p of people) {
      const r = await one(pool, `select national_id_enc from users where id = $1`, [p.id]);
      ids[p.id] = decryptPii(r.national_id_enc);
      await q(pool, `update users set national_id_enc = $2 where id = $1`, [p.id, encryptPii(ids[p.id], config.pii, 1)]);
    }
    const onOld = await metric('walletpro_pii_rows_on_old_key');
    assert.ok(onOld >= 3);
    assert.equal(await metric('walletpro_pii_active_key_version'), 2);

    // Legacy rows keep working before re-encryption...
    assert.equal((await ok(reviewer, 'GET', `/api/ops/kyc/${people[0].id}/national-id`)).nationalId, ids[people[0].id]);

    // ...a batch moves only part of them...
    assert.equal((await reencryptPii(config.pii, 2)).reencrypted, 2);
    assert.equal(await metric('walletpro_pii_rows_on_old_key'), onOld - 2);

    // ...and the scheduler finishes the job.
    await runJobs();
    assert.equal(await metric('walletpro_pii_rows_on_old_key'), 0);
    assert.deepEqual(Object.keys(await piiKeyStatus()), ['2']);
    for (const p of people) {
      const r = await one(pool, `select national_id_enc from users where id = $1`, [p.id]);
      assert.equal(piiKeyVersion(r.national_id_enc), 2);
      assert.equal(decryptPii(r.national_id_enc), ids[p.id]);
    }
    assert.equal((await ok(reviewer, 'GET', `/api/ops/kyc/${people[0].id}/national-id`)).nationalId, ids[people[0].id]);
    // Nothing left to do: the job is a no-op.
    assert.equal((await reencryptPii()).reencrypted, 0);
  });

  test('after rotation the old key can be retired: data decrypts with only the new key', async () => {
    const newOnly = { active: 2, keys: new Map([[2, config.pii.keys.get(2)!]]) };
    const rows = await pool.query(`select national_id_enc from users where national_id_enc is not null`);
    for (const r of rows.rows) assert.match(decryptPii(r.national_id_enc, newOnly), /^\d+$/);
  });
});
