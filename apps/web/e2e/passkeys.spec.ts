import { expect, test } from '@playwright/test';
import { PIN } from './helpers';

// Biometric sign-in (spec I4, Profile → Security) with Chrome's virtual authenticator standing in
// for Face ID / fingerprint. WebAuthn refuses IP addresses as the site, so this test uses localhost.
// Read-only for other tests: it adds a passkey to Faith only.

test('Turn on biometrics in Profile, then sign in with them', async ({ page, baseURL }) => {
  const site = baseURL!.replace('127.0.0.1', 'localhost');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await page.goto(`${site}/signin`);
  await page.getByLabel('Phone number or email').fill('0700000006');
  await page.getByLabel('Passcode').fill(PIN);
  await expect(page).not.toHaveURL(/signin/);

  await page.goto(`${site}/profile`);
  const security = page.getByRole('region', { name: 'Security' });
  await security.getByRole('button', { name: 'Turn on' }).click();
  await expect(security.getByText(/Biometrics on · added/)).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/welcome|signin/);
  // The sign-in screen offers biometrics and opens the device prompt once by itself.
  await page.goto(`${site}/signin`);
  await expect(page).not.toHaveURL(/signin/, { timeout: 15000 });
  await page.goto(`${site}/profile`);
  await expect(page.getByRole('heading', { name: 'Faith', exact: false })).toBeVisible();

  // Turning it off removes the passkey.
  await page.getByRole('region', { name: 'Security' }).getByRole('button', { name: /Turn off biometrics/ }).click();
  await expect(page.getByRole('region', { name: 'Security' }).getByText(/Biometrics on · added/)).toHaveCount(0);
});
