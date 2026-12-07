# Secrets and key management (SCRUM-10 / BL-006)

No secret lives in code, config or git. Secrets come from environment variables set in the
host's secret store (Render environment for staging/demo, the production platform's secret
manager later). gitleaks checks every push and pull request over the full history (CI job
`secrets`), and the same check runs before each commit with `pre-commit install`.

## Inventory

| Secret | Used for | Where it lives | Rotate | If it leaks |
|---|---|---|---|---|
| `APP_SECRET` | Root secret. Derives: the session/OTP token key, the M-Pesa callback URL key, the KYC webhook signature key, PII key version 1 and (unless pinned) the national ID hash key | Host secret store. On Render `generateValue: true`, so nobody has seen it | Yearly, on staff departure, or on suspicion | Sessions and OTPs can be forged, callbacks spoofed. Rotate at once (procedure below) |
| `PII_ENC_KEYS` | National ID encryption keys, version 2 and up | Host secret store | Yearly, or at once on suspicion | Encrypted national IDs readable by whoever also has the database. Add a new version and re-encrypt |
| `PII_HASH_KEY` | Keyed hash for national ID duplicate checks. Optional: defaults to a key derived from `APP_SECRET` | Host secret store | Only with a planned re-hash (not online, see below) | Hashes can be brute-forced against the 8-digit ID space |
| `DATABASE_URL` | PostgreSQL connection, includes the password | Host secret store (Render injects it from the database) | Quarterly and on staff departure, through the database provider | Full data access. Rotate the password and review `audit_log` |
| `METRICS_TOKEN` | Bearer token for `/metrics` | Host secret store and Prometheus (as a mounted file) | Yearly | Business counts readable. Low impact |
| Daraja consumer key/secret, STK passkey, B2C initiator password | M-Pesa (BL-030/043, not live yet) | Host secret store, never in code | Per Safaricom guidance, and on staff departure | Payments can be initiated in our name. Revoke in the Daraja portal |
| SMS/email provider API key | Notifications (BL-071, not live yet) | Host secret store | Yearly | Messages sent in our name. Revoke at provider |
| KYC partner API key and webhook secret | Identity checks (BL-013, not live yet) | Host secret store | Yearly | KYC results forged. Revoke at partner |
| Alertmanager receiver URLs (Slack webhook, paging gateway) | Alert delivery (SCRUM-9) | Mounted as files (`*_file` settings) | On staff departure | Alert spam. Regenerate the webhook |
| Render / GitHub tokens, deploy hooks | CI/CD | GitHub Actions secrets, Render dashboard | Yearly and on staff departure | Code or deploy tampering. Revoke in the provider |

Not secrets, and fine to commit: `DEMO_MODE`, `NODE_ENV`, `PORT`, `PII_ENC_ACTIVE`,
`PII_REENCRYPT_BATCH`, the demo persona PIN (1357, demo mode only), the local placeholders
`dev-only-secret-change-me` (used only when `NODE_ENV` is not `production`), `test-secret`,
`local-compose-only` and the `postgres` password of local and CI databases. `.gitleaks.toml`
allows exactly these.

## PII encryption key rotation

### Design

National IDs are encrypted with AES-256-GCM (`apps/api/src/security.ts`). Every ciphertext
starts with one byte naming the key version that sealed it:

```
| version (1 byte) | IV (12 bytes) | auth tag (16 bytes) | ciphertext |
```

The app holds a keyring (`config.pii`):

- **Version 1** is derived from `APP_SECRET`, as before this change, so existing data keeps working with no migration.
- **`PII_ENC_KEYS`** adds versions 2 to 255: `"2:<base64 32 bytes>,3:<base64 32 bytes>"`.
- **`PII_ENC_ACTIVE`** chooses the version used for new data. It defaults to the highest configured.

Decryption picks the key by the version byte, so old and new keys work side by side. An
unknown version or a wrong key is refused (GCM authentication), never decrypted to garbage.
A malformed keyring stops the app at start-up.

A scheduled job (`reencryptPii`, every minute with the other jobs) re-encrypts rows that are
not on the active version, `PII_REENCRYPT_BATCH` rows (default 500) at a time, using
`FOR UPDATE SKIP LOCKED` so several instances can share the work. `/metrics` reports
`walletpro_pii_rows_on_old_key` (should reach 0) and `walletpro_pii_active_key_version`.

### Rotating the key (yearly, or now if a key may have leaked)

1. **Generate** a key: `node apps/api/dist/keys.js generate` (or `npm run keys -w apps/api -- generate`).
   Paste it straight into the secret store as a new entry in `PII_ENC_KEYS`, e.g.
   `PII_ENC_KEYS=2:<old>,3:<new>`.
2. **Deploy it without using it** when more than one instance runs: set `PII_ENC_ACTIVE` to the
   current version, deploy, then remove `PII_ENC_ACTIVE` (or set it to the new version) and
   deploy again. Every instance can then read the new version before any instance writes it.
   With a single instance this is one deploy.
3. **Re-encrypt.** The job does it on its own. To finish immediately, run
   `node apps/api/dist/keys.js rotate`. Check with `keys.js status` or the metric
   `walletpro_pii_rows_on_old_key` reaching 0.
4. **Retire** the old version: remove it from `PII_ENC_KEYS` and deploy. (Version 1 cannot be
   removed from the list; it goes away when `APP_SECRET` is rotated, see below.)
5. **Record** the rotation date and new version in the operations log.

Back up the database before step 4. A backup taken earlier still needs the old key to read
its national IDs, so keep retired keys in the secret store's archive for as long as backups
are kept.

### Rotating APP_SECRET

`APP_SECRET` derives several keys, so its rotation has an order:

1. Make sure no PII is on version 1: add a `PII_ENC_KEYS` key if there is none, and wait for
   `walletpro_pii_rows_on_old_key` to reach 0.
2. Pin the national ID hash key so duplicate checks keep matching: in a shell that has the
   current `APP_SECRET`, compute `sha256("pii-hash:" + APP_SECRET)` as base64 and store it as
   `PII_HASH_KEY`. Deploy.
3. Change `APP_SECRET` and deploy. Effects: everyone is signed out and pending OTPs stop
   working (acceptable). The M-Pesa callback URL key changes, so **register the new callback
   URL with Daraja in the same change window**, and give the KYC partner the new webhook
   secret (both need the real integrations, BL-030 and BL-013).

### Rotating the national ID hash key

The hash is a lookup key, so it cannot change online without a re-hash. The planned design:
add a `national_id_hash_v2` column, fill it from the decrypted IDs in the same batched job,
check both columns during the switch, then drop the old one. It is not built because
nothing requires it yet: the hash key leaking alone exposes no ID unless the attacker also
has the database, and the key can be pinned independently of `APP_SECRET` (step 2 above).
