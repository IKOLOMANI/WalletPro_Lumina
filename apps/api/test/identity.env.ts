// Loaded before the app config in identity.test.ts: passkeys configured as in production
// (fixed relying party and origin). Each test file runs in its own process.
process.env.WEBAUTHN_RP_ID = 'localhost';
process.env.WEBAUTHN_ORIGINS = 'http://localhost:3000, http://localhost:5173';
