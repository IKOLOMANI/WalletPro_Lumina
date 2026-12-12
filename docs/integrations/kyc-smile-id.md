# KYC partner (Smile ID)

`apps/api/src/kyc.ts` defines a `KycProvider` adapter. With no `SMILE_*` variables the simulated
partner runs as before. With them, `/api/kyc/submit` uploads the ID details, ID photo and selfie
to Smile ID (Biometric KYC, or Document Verification with `SMILE_JOB_TYPE=6`). The result callback
must carry the URL key and a valid Smile ID signature, and the decision is re-read from Smile ID's
signed `job_status` before it is applied. A job polls checks whose callback never came. Results map
to passed / failed (with a reason the member can act on) / manual review / partner error (attempt
not counted). Images and ID numbers are never stored in plain text or logged.

| Variable | Purpose |
|---|---|
| `SMILE_PARTNER_ID` | Smile ID partner ID |
| `SMILE_API_KEY` | Smile ID API key (signs requests, verifies callbacks) |
| `SMILE_ENV` | `sandbox` (default) or `production`; production refuses `DEMO_MODE=true` |
| `SMILE_JOB_TYPE` | `1` Biometric KYC (default) or `6` Document Verification |
| `SMILE_ID_TYPE` | ID type sent to Smile ID (default `NATIONAL_ID`) |
| `PUBLIC_BASE_URL` | Public https origin; the callback is `<PUBLIC_BASE_URL>/api/kyc/smile-id/callback?key=…` (built by the server) |
