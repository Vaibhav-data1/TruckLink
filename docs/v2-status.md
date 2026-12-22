# TruckLink V2 — prototype operation

## Setup and verification

Backend: `pip install -r requirements.txt httpx pytest` then `python -m pytest -q` from backend.
Frontend: `npm ci`, `npm test`, `npm run build` from frontend. The GitHub Actions workflow runs these checks.
Use a strong unique JWT_SECRET, restricted CORS_ORIGINS, HTTPS and persistent DOCUMENT_DIR. Never expose local demo OTP to production. Database migrations add nullable fields and new tables without replacing existing bookings.

Optional settings:
- ENABLE_LOCAL_LOGIN_OTP=true: local sandbox only. Requires existing account password plus a five-minute single-use code returned in the UI; no SMS or email delivery. Duplicate phone identities are refused.
- TRUCKLINK_ADMIN_USER_IDS and TRUCKLINK_ADMIN_EMAILS: comma-separated existing account IDs and matching email addresses. Both must match; no public self-assignment of administrator privileges.
- TRUCKLINK_PRIVATE_OSRM_URL: optional operator-controlled OSRM instance, not a public routing server. Set only with appropriate privacy notice and permissions. Coordinates are optional; without a working router, ETA falls back to indicative GPS estimates.
- DEMO_OTP=true: academic trip code display, not message delivery.

## Trip flow

Customer creates request with estimated distance, optional coordinate pairs and optional intermediate stops. Driver must have matching vehicle type and sufficient registered capacity. Return-load candidates use 30 km straight-line proximity when coordinates exist, otherwise normalized place names. Drivers can explicitly open stop addresses in external navigation. Start OTP activates trip; GPS requires driver consent. Foreground updates normally occur every three seconds. In-memory retry queue retains up to 1200 fixes for one hour, drains bounded batches and clears on stop; it does not survive reload. Server stores capture and receipt timestamps and rejects out-of-window samples. Location samples remain device-reported, not independently trusted.

Loading and delivery OTP verification generate stored internal PDFs immediately as part of the request. These can be saved offline by authenticated users; no official e-way bill, tax invoice or government authorization is issued. Delivery PDF records completed status. If storage fails, the transition can fail; persistent storage and retry monitoring are necessary for a real service guarantee.

## Sandbox finance

Explicit customer consent before starting enables automatic demo advance, estimated pre-arrival balance and final adjustment/payout. The final ledger uses observed mileage only when quality and endpoint coverage checks pass. A gap, missing data, or long replay delay requires review. Configured administrators may record independently reviewed distance with a reason, producing a simulated adjustment and payout. All amounts are demo records; no real bank transfer, mandate, insurance policy or FASTag balance is created. Final settlement uses an atomic claim; advance/pre-arrival concurrency and production-grade integer ledger migration need additional work. Vehicle rates are configured server-side. Negative adjustment represents demo refund.

## Reviews and support

Driver ratings aggregate completed trip feedback. Private disputes, demo claims and demo verification requests have administrator review interfaces; decisions and mileage review notes are recorded. Emergency link calls 112 using the device dialer; no dispatch promise. In-app foreground arrival notifications require browser permission. Hindi speech and navigation translations exist, but full localization is unfinished.

## Release gates

- Validate latest CI run, mobile browsers, document persistence, route service and road trials.
- GPS spoofing cannot be ruled out with browser fixes; authoritative billing requires trusted mileage and reconciliation.
- Harden authentication (rate limits across workers, production identity verification and secure secret provisioning), concurrent payments, uploads, admin audit, offline account security and routing provider privacy.
- Actual payment, payout, insurer, FASTag and government services require authorized integrations and credentials.
- No production deployment or merge until release gates are satisfied.
