# Testing

## Commands

Install backend dependencies with `pip install -r backend/requirements.txt`, then run:

```bash
cd backend
python -m unittest discover -s tests -v
```

Frontend tests use Node's built-in test runner and need no added test framework:

```bash
cd frontend
npm test
npm run lint
npm run build
```

## Covered behavior

Backend tests exercise:

- Tracking-number format, one-time persistence, and uniqueness.
- Idempotent legacy-schema migration and generated IDs for pre-existing rows.
- Coordinate and optional metadata range validation.
- Assigned-driver, active-trip and consent enforcement on GPS submission.
- Non-participant rejection for location, history and tracking-number lookup.
- LIVE/DELAYED/OFFLINE/WAITING/TRIP COMPLETED timestamp thresholds.
- Bounded chronological history.
- Existing create → accept → OTP → in-transit → delivery verification flow.

Frontend unit tests exercise:

- 3-second polling and GPS update intervals.
- Timestamp freshness thresholds and completed state.
- Latest-fix submission, watcher/timer cleanup and permission denial.
- No fabricated point without a GPS callback, network failure handling, and in-flight request serialization.
- Isolated demo booking fixture and route data.

Lint/build checks validate the React/Vite application and static PWA assets. The automated test suite does not emulate a physical GPS receiver, browser permission UI, service-worker installation on a deployed HTTPS origin, mobile OS background throttling, or a multi-user Render deployment. Validate those deployment-specific behaviors using the manual steps in [PBL demo guide](PBL_DEMO_GUIDE.md).
