process.env.DATABASE_URL ??= 'postgres://postgres@127.0.0.1:5432/walletpro_test';
process.env.DEMO_MODE = 'true';
process.env.PAYOUT_SIM_DELAY_MS = '600000'; // tests settle payouts explicitly
process.env.KYC_SIM_DELAY_MS = '600000';
process.env.APP_SECRET = 'test-secret';
