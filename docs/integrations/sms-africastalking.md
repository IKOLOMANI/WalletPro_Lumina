# SMS (Africa's Talking) and the outbox sender

`message_outbox` is the source of truth for SMS and email. With no provider configured, rows are
written as `sent` by the simulator (the demo SMS inbox reads them). With a provider, rows start
`queued`; the outbox worker (`apps/api/src/messaging.ts`, polls every `OUTBOX_POLL_MS`, default
3000) sends them, retries transient failures with backoff (1, 2, 4 … minutes, up to
`OUTBOX_MAX_ATTEMPTS`, default 6) and records `sent` → `delivered` / `failed` from delivery reports.
OTP messages expire with the code and are never sent late. Message bodies are never logged.

| Variable | Purpose |
|---|---|
| `AT_USERNAME` | Africa's Talking app username (`sandbox` uses the sandbox host). With `DEMO_MODE=true` only `sandbox` is accepted; a live username stops start-up. |
| `AT_API_KEY` | API key for that app |
| `AT_SENDER_ID` | Registered alphanumeric sender ID or shortcode (optional; AT default otherwise) |
| `AT_DLR_KEY` | Secret you choose; register `<public URL>/api/sms/delivery?key=<AT_DLR_KEY>` as the delivery report callback |

Email has no provider yet and stays simulated.

**Duplicates after a crash.** A row left in `sending` for 10 minutes (the worker died mid-send) is
re-queued. If Africa's Talking had already accepted it, the member gets that message twice. That is
acceptable for notifications; OTP messages are protected by their expiry.
