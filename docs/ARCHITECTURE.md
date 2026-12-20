# Architecture

TruckLink keeps the existing single FastAPI application and React/Vite client. The API owns booking state, authorization, tracking numbers, timestamps, and real GPS records. The browser owns geolocation permission, the GPS watch lifecycle, polling cadence, map rendering, and the isolated demo route.

```text
Customer browser                           Driver browser
  React dashboard                            React booking detail
  Leaflet + 3s polling                       explicit sharing consent
          |                                          |
          +---------------- HTTPS -------------------+
                             |
                        FastAPI API
              authentication / booking checks
                 |             |             |
         freight_requests   locations     documents
         tracking number    real GPS only  PDF metadata
                 |
             SQLite / PostgreSQL
```

## Existing workflow

Customers create freight requests. Drivers accept available requests. The existing OTP transitions remain: accepted → awaiting loading verification → loading verified → in transit → delivery verification → completed. Deposits and settlement remain simulated. Document access continues to require an authenticated booking participant, and offline PDFs remain in browser IndexedDB.

## Tracking data flow

1. A driver starts a trip. Sharing is still off until the driver explicitly consents.
2. With the active booking selected and consent stored, the driver browser creates one `watchPosition` watcher and one 3,000 ms timer.
3. Each timer tick sends the most recent valid browser GPS fix to `POST /api/bookings/{id}/location`. A pending request prevents overlap. GPS samples are never synthesized in real mode.
4. The API verifies the authenticated driver is assigned to the active booking and has consented, validates the GPS fields, then records a server timestamp.
5. The customer polls `GET /api/bookings/{id}/location` every 3 seconds while the booking is in transit. One bounded history read draws the prior route; new point IDs extend it.
6. Leaflet creates one map instance per mounted tracking view. Marker position and the travelled polyline update without rebuilding the map.
7. Completed, delivered, or cancelled state stops tracking and customer polling. Driver logout clears the local watcher; the app also attempts to revoke server-side consent.

## Schema

| Table | Tracking-related fields |
|---|---|
| `freight_requests` | `tracking_number` (unique, generated once); `location_sharing_consent` (false until the assigned driver opts in) |
| `locations` | booking and driver IDs; latitude/longitude; optional accuracy (metres), speed (metres/second), heading (degrees); server `recorded_at` |

Existing SQLite and PostgreSQL databases are upgraded by an idempotent startup migration. It adds missing columns, fills tracking numbers for legacy rows, then creates the unique index. It does not discard bookings or location history.

## Authorization and privacy

- Tracking lookup requires a valid bearer token and exact booking participation (customer or assigned driver).
- Location history and latest-location reads are limited to booking participants.
- Only the assigned driver can submit real location points, and only during `in_transit` with stored consent.
- Anonymous tracking-number search is not implemented.
- `sw.js` bypasses all `/api/` requests. Offline support caches only the public application shell; saved PDFs remain user-initiated IndexedDB data.
- The demo route exists in a separate frontend fixture and never calls the real booking location endpoint or enters the `locations` table.

## Deployment constraints

Use HTTPS outside localhost. Browser geolocation is permission-gated and may be throttled or suspended by background-tab and mobile power policies. See [Tracking system](TRACKING_SYSTEM.md) and [Deployment](DEPLOYMENT.md).
