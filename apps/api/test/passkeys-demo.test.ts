import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pool, setup, teardown, user } from './helpers.js';
import { SoftAuthenticator } from './soft-authenticator.js';

/**
 * In demo mode with no WEBAUTHN_* settings (the Render demo), passkeys use the site the app is
 * served from, so they work under whatever URL Render assigns. Behind Render's proxy the scheme
 * comes from X-Forwarded-Proto.
 */
let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

describe('passkeys on the demo site without configuration', () => {
  test('the relying party and origin follow the request', async () => {
    const u = await user();
    const headers = { cookie: u.cookie, host: 'walletpro-lumina-ab12.onrender.com', 'x-forwarded-proto': 'https' };
    const o = JSON.parse((await app.inject({ method: 'POST', url: '/api/auth/passkeys/register/options', headers })).body);
    assert.equal(o.options.rp.id, 'walletpro-lumina-ab12.onrender.com');
    const auth = new SoftAuthenticator('walletpro-lumina-ab12.onrender.com', 'https://walletpro-lumina-ab12.onrender.com');
    const r = await app.inject({ method: 'POST', url: '/api/auth/passkeys/register/verify', headers, payload: { challengeId: o.challengeId, response: auth.register(o.options) } });
    assert.equal(r.statusCode, 200, r.body);

    const lo = JSON.parse((await app.inject({ method: 'POST', url: '/api/auth/passkeys/login/options', headers: { host: headers.host, 'x-forwarded-proto': 'https' }, payload: {} })).body);
    const li = await app.inject({ method: 'POST', url: '/api/auth/passkeys/login/verify', headers: { host: headers.host, 'x-forwarded-proto': 'https' }, payload: { challengeId: lo.challengeId, response: auth.authenticate(lo.options) } });
    assert.equal(li.statusCode, 200, li.body);
  });
});
