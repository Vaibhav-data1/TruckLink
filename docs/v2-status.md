# TruckLink V2 development status

This branch is an academic prototype. No real payment, payout, FASTag recharge, insurance policy, KYC or emergency dispatch is performed.

## Implemented interfaces
- Opt-in foreground speech assistance in Hindi and English, new-load announcement and trip meter.
- Participant-only trip meter, indicative ETA, driver rating aggregate, feedback, dispute intake and internal PDF.
- Capacity/type validation and return-load suggestions based on exact normalized location names.
- Demo staged advance and pre-arrival payment, manual settlement; demo FASTag, coverage and claim records, verification request.
- OTP trip start, regeneration and attempt limit. Private document authorization.
- Driver earnings estimates; trip, driver service and rating UI.

## Verification
Run from backend: `pip install -r requirements.txt httpx pytest`, then `python -m pytest -q`.
Run from frontend: `npm ci`, `npm test`, `npm run build`.
GitHub Actions workflow runs these checks. A committed workflow is not proof of passing tests.

## Release gates
- Actual-distance charging requires independently validated mileage, gap reconciliation, payment authorization and idempotent transaction ledger. GPS preview is not authoritative.
- No automatic real or sandbox payout, automatic adjustment, or automatic charging yet.
- Phone/email OTP authentication requires safe delivery or isolated demo accounts; never expose a code for arbitrary existing identities.
- Offline GPS queue, verified route ETA, full Hindi translation, admin authorization and dispute/claim resolution, multi-stop navigation, automated document storage, stronger security and broader tests remain unfinished.
- Demo receipts can be generated on demand immediately after loading verification; they are not official documents.
- Do not deploy or merge before regression tests, security review and explicit release approval.
