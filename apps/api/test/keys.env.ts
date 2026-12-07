// Loaded before the app config in keys.test.ts: a second PII key (version 2) is configured
// and active, as after step 2 of the rotation procedure in docs/SECRETS.md. Each test file
// runs in its own process, so this does not affect other tests.
import { createHash } from 'node:crypto';
process.env.PII_ENC_KEYS = `2:${createHash('sha256').update('test-pii-key-v2').digest('base64')}`;
