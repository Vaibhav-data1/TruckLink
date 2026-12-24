# TruckLink V2 — prototype operation

## Setup and verification

Backend: `pip install -r requirements.txt httpx pytest` then `python -m pytest -q` from backend.
Frontend: `npm ci`, `npm test`, `npm run build` from frontend. The GitHub Actions workflow runs these checks.
Use a strong unique JWT_SECRET, restricted CORS_ORIGINS, HTTPS and persistent DOCUMENT_DIR. Never expose local demo OTP to production. Database migrations add nullable fields and new tables without replacing existing bookings.

Optional settings:
- ENABLE_LOCAL_LOGIN_OTP=true: local sandbox only. Provision disposable synthetic customer/driver identities through the sign-in screen; phone/email OTP works without password for those synthetic identities only. Existing normal accounts require password. Codes are returned in the UI, never sent to real contact details. Synthetic users cannot access normal-market bookings or administer the service.
- TRUCKLINK_ADMIN_USER_IDS and TRUCKLINK_ADMIN_EMAILS: comma-separated existing account IDs and matching email addresses. Both must match; no public self-assignment of administrator privileges.
- TRUCKLINK_PRIVATE_OSRM_URL: optional operator-controlled OSRM instance, not a public routing server. Set only with appropriate privacy notice and permissions. Coordinates are optional; without a working router, ETA falls back to indicative GPS estimates.
- DEMO_OTP=true: academic trip code display, not message delivery.

## Trip flow

Customer creates request with estimated distance, optional coordinate pairs and optional intermediate stops. Driver must have matching vehicle type and sufficient registered capacity. Return-load candidates use 30 km straight-line proximity when coordinates exist, otherwise normalized place names. Drivers can explicitly open stop addresses in external navigation. Start OTP activates trip; GPS requires driver consent. Foreground updates normally occur every three seconds. Per-account/booking local retry queue retains up to 1200 fixes for one hour, drains bounded batches and restores on reopening a still-consented trip. Explicit stop/sign-out clears queued fixes. Browser storage is not encrypted against someone with access to the device/browser profile; only use on trusted devices. Server stores capture and receipt timestamps and rejects out-of-window samples. Location samples remain device-reported, not independently trusted.

Loading and delivery OTP verification generate internal PDFs in the same database transaction as the trip transition. Generated files are served from database bytes rather than an ephemeral filesystem. Users can opt in to automatic offline caching for opened bookings. Uploaded legacy PDFs still depend on persistent DOCUMENT_DIR. No official documents are issued; backup and recovery monitoring remain necessary for a real service guarantee.

## Sandbox finance

Explicit customer consent before starting enables automatic demo advance, estimated pre-arrival balance and final adjustment/payout. Final automatic sandbox settlement requires GPS quality and endpoint coverage, booked coordinates within 500 m of first/last fix, reasonable straight-line coverage, positive start/end odometer difference confirmed by both parties, and GPS agreement within the greater of 2 km or 5%. A gap, missing data, disagreement or long replay delay requires review. This is corroborated demo evidence, not certified mileage or spoof-proof telemetry. Configured administrators may record independently reviewed distance with a reason, producing a simulated adjustment and payout. All amounts are demo records; no real bank transfer, mandate, insurance policy or FASTag balance is created. Final settlement uses an atomic claim. A unique database index on booking and payment stage plus serialized booking writers protects duplicate advances and pre-arrival stages. Existing duplicate stages must be reconciled before migration; migration intentionally fails rather than silently deleting ledger records. Legacy money fields remain floats; a production-grade integer ledger migration is still required. Vehicle rates are configured server-side. Negative adjustment represents demo refund.

## Reviews and support

Driver ratings aggregate completed trip feedback. Private disputes, demo claims and demo verification requests have administrator review interfaces; decisions and mileage review notes are recorded. Emergency link calls 112 using the device dialer; no dispatch promise. In-app foreground arrival notifications require browser permission. Hindi speech and major static screens, forms, labels and guidance are translated. Some dynamic status/notification text, backend validation errors and user-provided content remain untranslated.

## Security and verification

- `TRUCKLINK_ENV=production` refuses startup with a weak/default secret, wildcard origin or enabled demo OTP. This is a configuration guard, not production approval. Existing application configuration is not changed by this branch.
- API responses use no-store and common protective headers; auth endpoints have process-local bounded rate limiting. Distributed upstream throttling and token revocation are still required.
- CI builds and runs an isolated staging backend with fresh SQLite and the production frontend bundle, tests Chromium login and freight creation, checks API lifecycle and PDFs, and performs 200 local health requests at concurrency 10. This is a temporary staging environment, not a deployed public URL or production capacity test.
- Security job runs pip-audit, Bandit and npm audit. Fixing scan findings is mandatory; an automated scan does not replace penetration testing. Road client permits only HTTP(S), refuses redirects, and is validated against an isolated HTTP routing fixture. A real operator-owned OSRM data service remains unconfigured.
- Verify the head commit checks in PR #4 before any merge or public deployment.

## Release gates

- Validate latest CI run, mobile browsers, document persistence, route service and road trials.
- GPS spoofing cannot be ruled out with browser fixes; authoritative billing requires trusted mileage and reconciliation.
- Harden authentication (rate limits across workers, production identity verification and secure secret provisioning), concurrent payments, uploads, admin audit, offline account security and routing provider privacy.
- Actual payment, payout, insurer, FASTag and government services require authorized integrations and credentials.
- No production deployment or merge until release gates are satisfied.
