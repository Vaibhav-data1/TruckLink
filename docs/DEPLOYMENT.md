# Deployment

## Render deployment

Deploy the backend and frontend as separate Render services so the frontend can be served as a static site and the API can use a persistent database.

### Backend web service

- Runtime: Python.
- Root directory: `backend`.
- Build command: `pip install -r requirements.txt`.
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
- Configure `DATABASE_URL` with the Render PostgreSQL internal URL.
- Set a long, random `JWT_SECRET`; do not use the code's local-development fallback.
- Set `CORS_ORIGINS` to the exact HTTPS frontend origin(s), comma-separated. For the current production site, include `https://trucklink-1-7lcz.onrender.com`.
- Set `DOCUMENT_DIR` to a mounted persistent disk path if uploaded PDFs must survive service replacement/redeploy.
- `DEMO_OTP` controls whether the development OTP is returned in API output. Disable it in a deployment where codes should not be exposed.

### Frontend static site

- Root directory: `frontend`.
- Build command: `npm install && npm run build`.
- Publish directory: `dist`.
- Set `VITE_API_URL` to `https://trucklink-96g9.onrender.com`. If omitted, production builds use this backend URL; local builds continue to use `http://localhost:8000`.
- Do not set `VITE_DEMO_TRACKING` in production. Even if configured, the frontend checks `import.meta.env.PROD` and hides the demo mode.
- Configure the static site's SPA fallback so non-asset navigation paths serve `index.html`.

The service worker caches the application shell and static Vite assets only. It bypasses `/api/` completely, so authenticated tracking data and document responses are not stored in Cache Storage. Its versioned cache is replaced on activation so newly deployed clients do not retain older shell caches. PDFs explicitly saved offline by a user remain in IndexedDB.

## Database migration

1. Take a database backup before deployment.
2. Deploy the version containing `migrate_database`.
3. On startup, the API calls `create_all`, adds any missing tracking/consent/accuracy/speed/heading columns, fills tracking numbers on existing bookings, and creates the unique index.
4. Confirm service health at `/health` and run the backend test suite against a test database.

The migration is idempotent and retains existing booking and GPS rows. SQLite adds a nullable tracking-number column to an existing table, fills existing rows, and enforces uniqueness with an index; new ORM-created booking rows receive a generated ID. For SQLite deployments, keep the database file on persistent storage—ephemeral Render filesystems lose it on replacement. PostgreSQL is preferred for deployed multi-user demos.

## HTTPS and GPS

Browser geolocation requires a secure context. Use HTTPS on Render and allow the permission prompt for the driver site. Localhost is permitted for development. Do not expect continuous updates while a phone is locked or the browser is backgrounded; mobile browser/OS power management can pause location callbacks and throttle timers. The customer sees stale state as the actual server timestamp ages.

## Operational configuration

| Variable | Purpose | Local default / production guidance |
|---|---|---|
| `DATABASE_URL` | SQLAlchemy database | SQLite local file; Render PostgreSQL URL in deployed service |
| `JWT_SECRET` | Signed session tokens | Local development fallback only; set secret in production |
| `CORS_ORIGINS` | Allowed web origins | Local configuration may use `*`; production must list frontend origin |
| `DOCUMENT_DIR` | Uploaded PDFs | Local `./uploads`; mount persistent storage if needed |
| `DEMO_OTP` | Include demo OTP in response | `true` for local presentation only |
| `VITE_API_URL` | Frontend API origin at build time | Local `http://localhost:8000`; deployed HTTPS backend |
| `VITE_DEMO_TRACKING` | Show synthetic tracking page in dev | Unset by default; production always disabled |

Changes to `VITE_*` variables require a new frontend build.
