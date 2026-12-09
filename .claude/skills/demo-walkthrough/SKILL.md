---
name: demo-walkthrough
description: Start WalletPro Lumina on localhost (Windows, local PostgreSQL) and walk the user through the demo step by step. Use when the user asks to run the app locally, open it on localhost, start the demo, or be walked through the demo.
---

# Run WalletPro locally and walk through the demo

## 1. Make sure the app is running on http://localhost:3001

Check first: `curl -s -m 3 -o /dev/null -w "%{http_code}" http://localhost:3001/`. If it returns 200, skip to step 2.

Otherwise:

1. **PostgreSQL**: PostgreSQL 18 is installed as a Windows service (binaries in
   `C:/Program Files/PostgreSQL/18/bin`, not on PATH) and listens on 127.0.0.1:5432 with
   password authentication.
2. **Credentials**: `DATABASE_URL` and `PORT=3001` live in the repo-root `.env`, which git ignores.
   Never print `.env`, and never echo the password or the connection string in commands or output.
   If `.env` is missing, ask the user to create it. A `@` in the password must be written as `%40`
   in the URL. Commands the user types must start with `!` as the very first character, with no
   space before it.
3. **Database**: create `walletpro` if it doesn't exist (`createdb.exe -h 127.0.0.1 -U postgres walletpro`,
   with the password supplied via `PGPASSWORD` from `.env`, never written out in the command).
4. **Dependencies and web build**: if `node_modules` or `apps/web/dist` is missing, run `npm install`
   and then `npm run build -w apps/web` from the repo root.
5. **Start the server** (in the background), from `apps/api`:
   `npx tsx watch --env-file=../../.env src/index.ts`
   `watch` must come before `--env-file`, or tsx treats `watch` as a file name.
   On first start it runs the migrations and seeds the demo data.
6. Poll until `/` and `/api/demo/personas` both return 200, then tell the user to open
   http://localhost:3001. Mention that the server also listens on the machine's network address,
   so devices on the same Wi-Fi can reach it.

## 2. Walk through the demo

Read `docs/DEMO.md`. It is the source of truth, so follow its current contents rather than
remembering them. Present it to the user as a guided walkthrough:

- **Before you start**: PIN **1357** for every user; what the black **Demo** button does (switch
  user, simulated SMS inbox, clock fast-forward); narrow the browser window or use a phone;
  **Demo → Reset demo data** (tap twice) restores the starting state if anything goes wrong.
- **A table of the demo users** and their roles.
- **Each section of DEMO.md as numbered steps**: bold the user to switch to and the buttons to tap,
  and say in one plain clause why each step matters (transparency, three-official approval,
  quorum, holds and expiry, the order a repayment is applied in, and so on).
- **The warning not to fast-forward the clock before the loan vote in section 3**, made prominent.
- **Finish with what is real and what is simulated**, then offer to help if a step looks wrong.

Write it for a non-technical reader: plain words, no internal names, and spell out terms such as
KYC and STR the first time they appear.
