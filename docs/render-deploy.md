# Render deployment runbook

## Academic staging (not a live freight service)

The root Dockerfile builds the frontend and backend into one same-origin image. The root render.yaml defines one free Docker web service in Singapore and the dedicated free PostgreSQL database. The application uses port 10000 or Render's PORT, runs as an unprivileged user and checks database connectivity at /health. Render injects DATABASE_URL and a generated JWT_SECRET; no credentials are committed. Auto-deploy and Blueprint auto-sync are disabled for controlled staging updates.

The existing TruckLink frontend/backend services on Render are not part of this Blueprint and must remain unchanged until an explicitly approved migration. The dedicated staging database is already provisioned. Adopt only that named database in the Blueprint review, not production resources. The free database is temporary and expires on the date displayed in Render; it is not durable production infrastructure.

1. Confirm all checks for the target commit.
2. Review the Blueprint plan in Render; it should capture trucklink-v2-staging-db and create trucklink-v2-staging only.
3. Approve the reviewed plan in Render. Inspect the deploy logs and wait for the service to report Live.
4. Verify /health and run the synthetic smoke script, using the actual staging URL. Do not use existing production URLs.

```powershell
$env:STAGING_URL="https://trucklink-v2-staging.onrender.com"
python backend/scripts/render_smoke.py
```

Public staging permits synthetic accounts only, provides displayed test codes without SMS/email and accepts generated demo PDFs only. Never enter personal addresses, actual cargo data or payment details. A publicly accessible demo identity is not a verified private account. No real money is moved.

## Persistence and recovery

New uploaded PDFs (outside public staging) and generated PDFs are stored with their booking in the database. For a legacy database, preserve the original upload directory before switching services. From backend, point DATABASE_URL and DOCUMENT_DIR at the original accessible resources, then run:

```powershell
python -m scripts.migrate_legacy_documents
$env:APPLY_LEGACY_PDF_MIGRATION="1"
python -m scripts.migrate_legacy_documents
```

The first command is a dry run; inspect missing/invalid files before applying. The script does not delete files. It cannot recover a file that has already been lost on an ephemeral disk. Back up the database before migration, reconcile any duplicate payment stages, and restore to a separate database for validation before cutover. For PostgreSQL use a protected pg_dump custom-format archive and pg_restore to a fresh database; do not store the archive or database URL in Git. The render-parity CI job automates an isolated Docker/PostgreSQL deployment and recovery drill.

## Routing and mileage

Set TRUCKLINK_PRIVATE_OSRM_URL only after an operator-controlled HTTP(S) OSRM service with the required road-region dataset is available. Use OSRM's car profile for an indicative ETA, not certified truck restrictions or a toll estimate. Do not forward private live GPS to a public routing endpoint. Configure geographic extract updates, access restrictions, service monitoring, and validate known trips before enabling routing. Without a real router the UI continues to display clearly labelled indicative GPS estimates. Browser telemetry and odometer confirmation do not certify distance; suspicious or incomplete evidence goes to manual sandbox review. Trusted vehicle hardware, independent calibration and road trials are required for real charging.

## Production gates

This staging package is not a public commercial launch. Disable all synthetic OTP modes in production, configure a strong secret, restrict origins, verify identity with real providers, provide a persistent database with backups, establish privacy/retention policies, independently validate security and mileage, and integrate authorized financial/insurance providers. Keep the main branch and existing deployment unchanged until approved.
