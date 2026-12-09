# Breymar

An admin-operated M-PESA STK Push dashboard. The customer only interacts with the M-PESA prompt on their own phone; the app never requests or stores a PIN. React, Tailwind, Recharts, Express, PostgreSQL, Socket.IO, and the official Safaricom Daraja API.

**Deployment requires your own Daraja credentials, PostgreSQL, a public HTTPS domain, and end-to-end testing with Safaricom. This repository alone does not activate payments.** An accepted STK request is not a payment: only a matching callback independently checked against the Daraja STK query API can change a pending transaction to successful. No UI route can manually mark a payment successful.

## Local setup

1. Install Node 20+ and PostgreSQL. Create a database, e.g. `createdb tizian_pay`.
2. `cp .env.example .env`, and configure the variables below. Set `DATABASE_URL` to your database and use strong random values for `JWT_SECRET` and `CALLBACK_SECRET` (for example, `openssl rand -hex 32`). Set an administrator email and password of at least 12 characters. Never commit `.env`.
3. Run `npm ci`, `npm run migrate`, and `npm run dev`. Open the Vite URL. Vite proxies `/api` and `/socket.io` to Express. For a production-style local run, use `npm run build` and `npm start` (Express serves the built frontend).
4. A local browser can use HTTP in development, but Safaricom requires a publicly accessible HTTPS callback; localhost is not a callback endpoint. Configure a secure tunnel or deploy first, then point `DARAJA_CALLBACK_URL` at it. Do not use production credentials during sandbox testing.

The initial admin is inserted on startup only if its email doesn't already exist. Changing `ADMIN_PASSWORD` later **does not** reset an existing account; use a controlled database operation to replace `password_hash` with a new bcrypt hash. Remove the bootstrap password from the deployment environment after the initial account exists. Protect database access and backups.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL. Railway's PostgreSQL reference is recommended. |
| `DATABASE_SSL` | Set `true` when your provider requires TLS with a trusted certificate. |
| `JWT_SECRET` | Random secret, at least 32 characters; rotating it invalidates sessions. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Initial admin bootstrap; password at least 12 characters. |
| `DARAJA_ENVIRONMENT` | `sandbox` or `production`. |
| `DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET` | Daraja app OAuth credentials. |
| `DARAJA_SHORTCODE`, `DARAJA_PASSKEY` | Your Safaricom Lipa Na M-PESA shortcode and passkey. |
| `DARAJA_TRANSACTION_TYPE` | `CustomerPayBillOnline` (default) or `CustomerBuyGoodsOnline`; use the type and shortcode approved for your Safaricom account. |
| `CALLBACK_SECRET` | Unpredictable random secret, at least 24 characters, used in the callback path. |
| `DARAJA_CALLBACK_URL` | Public HTTPS URL exactly `https://YOUR-DOMAIN/api/callbacks/mpesa/YOUR_CALLBACK_SECRET`. It is sent to Daraja in each STK request. |
| `CALLBACK_ALLOWED_IPS` | Optional comma-separated trusted Safaricom source IPs. Verify current addresses and proxy behavior with Safaricom before enabling; wrong values block payments. |
| `TRUST_PROXY` | Number of trusted reverse proxies (typically `1` on Railway). Only set to match your actual topology; it affects client IPs. |
| `NODE_ENV`, `PORT` | Set `NODE_ENV=production` in deployment; Railway supplies `PORT`. Production cookies require HTTPS. |

Only server code reads these secrets. Do not put them into Vite variables, frontend code, public logs, issue reports, or screenshots. The callback URL itself contains a secret: restrict access to provider request logs and redact the callback path in any proxy/access logs. The example callback URL is a template, not a real endpoint.

## Railway deployment

1. Create a Railway project and add PostgreSQL. Connect this repository to a service and set `DATABASE_URL` to the database's connection reference. The included `railway.json` installs dependencies, builds the client, runs the idempotent migration as a pre-deploy command, starts Express and checks `/api/health`.
2. Generate a public Railway domain (or attach your own HTTPS domain). Set all required environment variables above, including `NODE_ENV=production`, a unique strong `JWT_SECRET`, `CALLBACK_SECRET`, admin bootstrap credentials, and Daraja sandbox values. Set `DARAJA_CALLBACK_URL` to the exact public HTTPS URL with the secret path. Configure `TRUST_PROXY` for your actual proxy topology.
3. Configure your Daraja app and shortcode for STK Push with Safaricom. Ensure the callback is publicly reachable, permitted by any firewall, and registered/approved wherever your Safaricom onboarding requires. The STK request also supplies the URL per transaction. Verify Safaricom's current requirements; a deployment cannot register it automatically.
4. Deploy, check the Railway health status and sign in. Test with genuine sandbox credentials and Safaricom-supported sandbox numbers. Confirm receipt, callback, independent query, UI update and database persistence. Test cancellation/failure and retry behavior. Only then repeat with Safaricom-approved production credentials and transaction type.
5. Set up managed database backups, service monitoring, log retention and alerting for pending transactions and retrying callback events. Restrict access to environment values, database, and logs. Use HTTPS end-to-end where supported. Health responses do not expose configuration.

## Render deployment (testing only)

The Breymar code is on the working branch `arena/d0e5d610-tiziangpt`. A Render service deploying `main` will instead run the older application until this work is merged. In your Render web service settings select the Breymar branch, then set:

- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm run migrate && npm start`
- **Health check path:** `/api/health`

Create/connect a PostgreSQL database, and configure `DATABASE_URL`, `JWT_SECRET`, `CALLBACK_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NODE_ENV=production`, the Daraja settings, and a public HTTPS `DARAJA_CALLBACK_URL` in the service's environment settings as described above. Enter secrets directly in Render, not in the repository or chat. The migration command is idempotent and must finish before the server starts. The full application (frontend, API and Socket.IO) is served by the Render web service itself; the existing Vercel deployment is a separate read-only preview.

Use newly rotated Daraja secrets and sandbox credentials for initial testing. On Render's free tier, web services sleep when idle, and free Postgres databases expire after 30 days and have no backups. Render says not to use free instances for production. Cold starts and outages may delay or prevent callbacks; use an appropriately reliable paid service, backups, monitoring, callback verification and actual end-to-end testing before accepting live payments. See https://render.com/docs/free.

## Payment and callback behavior

* The payment form does not ask for a reference. Daraja requires `AccountReference`, so the server sends the fixed value `BREYMAR` internally; existing transaction records are retained.
* The server validates phone numbers and integer KES amounts, stores a pending transaction, and uses an idempotency key to prevent accidental duplicate requests. A network timeout can occur **after** Safaricom has received the request. In that case the dashboard shows an unknown, pending outcome; check the Daraja portal before starting another payment. No automatic STK initiation retry is performed for ambiguous network errors.
* Daraja OAuth tokens are cached until shortly before expiry; an explicit 401 invalidates the cache and retries authentication. STK passwords use the shortcode, passkey and current Nairobi timestamp.
* Callbacks are durably saved before acknowledgment, deduplicated by payload hash, and retried in a background worker. A matching checkout and merchant ID, Daraja query result, and (for successful payments) receipt, amount, phone and date must agree before finalization. A conditional database update and unique receipt prevent reprocessing. If the query API is unavailable or mismatches the callback, the transaction remains pending and the event is retried every two minutes. Inspect `callback_events` and reconcile with Safaricom if an event remains pending; no receipt can be invented if a callback is lost.
* **Callback security limitation:** Daraja STK callbacks do not provide a verified cryptographic signature in this implementation. The unguessable HTTPS callback path and optional source-IP allowlist reduce exposure; the separate Daraja query verifies the result code, but does not authenticate receipt metadata. Keep the path secret, verify the source-network controls with Safaricom, monitor anomalies, and reconcile receipts with Safaricom settlement records. Do not claim this is cryptographic proof of callback origin. A stolen callback URL could allow forged metadata for a real successful checkout; deployment must assess and mitigate this risk before handling live money.
* A successful callback stores its receipt and actual payment timestamp. Stats use Nairobi time and successful payments only. Failures and customer cancellations are separate. The app stores payment/audit records and exposes notifications to authenticated admins; it does not include external SMS, email, or push notifications.
* CSV exports respect the active filters and neutralize spreadsheet formula injection. Customer history is keyed by normalized phone. Administrator sessions are HTTP-only, SameSite Strict, secure in production, and expire after eight hours. API writes require a custom request header. Socket connections require the session and are disconnected at expiry.

## Tests and operational acceptance

Run `npm test`, `npm run build`, and `npm audit --omit=dev`. The unit tests use mocked HTTP for OAuth, STK initiation, and query; they validate callback parsing, result matching and phone/amount rules. **Mock tests do not prove a real Daraja connection or payment.**

Before live use, run these with your own sandbox and real PostgreSQL:

- Authenticate against Daraja; send an STK push to a supported sandbox number; confirm that acceptance remains pending.
- Complete a payment and independently compare amount, phone, receipt and timestamps with Safaricom. Test failure, insufficient funds, cancellation, timeout and mismatched metadata.
- Send the same callback repeatedly; verify one final result and one audit entry. Test callbacks arriving before the initiation response, query API downtime and worker retries.
- Verify Socket.IO updates without a refresh, expired/unauthorized sessions, filters, CSV and customer history. Restart the service and confirm records remain. Test Android/mobile layouts in a real browser.
- Review dependency audit, secrets, HTTPS, trusted proxy/IP configuration, logs, DB backups and settlement reconciliation. Complete security review before production.

The automated tests do not currently provide a full PostgreSQL/Socket.IO integration suite or live sandbox/production acceptance. Run the above checks before treating this as production-ready.

## Read-only Vercel design preview

`VITE_UI_PREVIEW=true` builds a **design-only** view with empty data, a persistent warning, no backend requests, and payment initiation disabled. It is not authentication and must never be used as a payment deployment. For a working system, build without this flag and serve the frontend and Express together on Railway as described above. A separate Vercel frontend requires a correctly configured same-origin API reverse proxy and a real-time transport supported by the hosting setup; the preview does not provide these.

## Vercel backend preparation (not ready for payments)

`api/index.js` packages the shared Express routes as a Vercel Function. The Vercel API returns a clear 503 when `DB_SCHEMA=breymar`, `DATABASE_URL`, `JWT_SECRET`, or `CALLBACK_SECRET` is missing. In serverless mode **sign-in, STK requests and Daraja callbacks are deliberately disabled**; they return 503. Sign-in remains disabled until a shared rate limiter is implemented and tested. Do not point Safaricom callbacks here or attempt live payments. An always-running interval and in-memory Socket.IO broadcasts cannot be assumed to work across Vercel Function instances. The existing callback verification does not authenticate receipt metadata, and in-memory rate limits do not coordinate across instances. Durable, independently scheduled callback retries, a shared rate limiter, source authentication or reconciliation, and sandbox integration tests are required before these guards can be removed.

A PostgreSQL database is still required. Prefer a dedicated project. If a shared project is explicitly approved, set `DB_SCHEMA=breymar` and use a server-only database role restricted to that schema; never point the default public-schema setup at an unrelated database. This option is currently supported only by the serverless API and migration/bootstrap scripts; the standalone callback worker refuses to start with `DB_SCHEMA` set. The migration enables row-level security and removes public grants on application tables; use an appropriately privileged server-only role, review database/API permissions, and configure backups. Do not put the database URL or Daraja secrets in any `VITE_` variable. Run `npm run migrate` and `npm run bootstrap-admin` in a secure environment with `DB_SCHEMA=breymar`, `DATABASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` set, before testing authentication; the latter creates an admin only if absent. Set Vercel server environment variables privately, and set the non-secret frontend build variable `VITE_SERVERLESS_BACKEND=true` to use dashboard polling instead of Socket.IO. `VITE_UI_PREVIEW=true` continues to show a disconnected design preview.

This is preparatory work, not a production deployment: no actual database connection, live payment, callback retry, or Vercel integration has been verified. The existing callback receiver and retry worker remain available only for the separately hosted server, subject to the callback security limitations above.
