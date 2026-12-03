/**
 * BL-006 key operations. Run where the API's environment variables are set:
 *   npm run keys -w apps/api -- <command>      (development)
 *   node apps/api/dist/keys.js <command>       (in the production image)
 *
 *   generate  print a new random 32-byte key for PII_ENC_KEYS or PII_HASH_KEY. Put it straight
 *             into the secret store; it is printed once and not saved anywhere.
 *   status    rows encrypted under each key version, and the active version
 *   rotate    re-encrypt every row onto the active key now, instead of waiting for the job
 */
import { randomBytes } from 'node:crypto';
import { config } from './config.js';
import { pool } from './db.js';
import { piiKeyStatus, reencryptPii } from './keyRotation.js';

async function main(cmd: string | undefined) {
  if (cmd === 'generate') {
    console.log(randomBytes(32).toString('base64'));
    return;
  }
  if (cmd === 'status') {
    console.log(JSON.stringify({ active: config.pii.active, configured: [...config.pii.keys.keys()], rowsByVersion: await piiKeyStatus() }, null, 2));
    return;
  }
  if (cmd === 'rotate') {
    let total = 0;
    for (;;) {
      const { reencrypted } = await reencryptPii();
      total += reencrypted;
      if (reencrypted === 0) break;
    }
    console.log(JSON.stringify({ reencrypted: total, active: config.pii.active, rowsByVersion: await piiKeyStatus() }, null, 2));
    return;
  }
  console.error('usage: keys generate | status | rotate');
  process.exitCode = 2;
}

main(process.argv[2])
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
