# API reference

Base URL is the FastAPI origin (default local API: `http://localhost:8000`). Protected endpoints require `Authorization: Bearer <token>` from `/api/auth/login` or `/api/auth/register`. JSON request bodies use `Content-Type: application/json` unless uploading a multipart document.

## Authentication and bookings

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/auth/register` | Public | Create customer or driver account |
| `POST /api/auth/login` | Public | Sign in |
| `GET /api/auth/me` | Signed in | Read profile and driver truck |
| `PATCH /api/auth/me` | Signed in | Update name and phone |
| `POST /api/bookings` | Customer | Create freight request |
| `GET /api/bookings` | Signed in | List own bookings / available and assigned driver jobs |
| `GET /api/bookings/{id}` | Booking access | Booking details and payment history |
| `POST /api/bookings/{id}/accept` | Driver | Accept an open booking |
| `POST /api/bookings/{id}/otp` | Booking customer | Issue start or delivery demo code |
| `POST /api/bookings/{id}/verify-otp` | Assigned driver | Verify start or delivery code |
| `PATCH /api/bookings/{id}/status?status=in_transit` | Assigned driver | Start trip after loading verification |
| `PATCH /api/bookings/{id}/status?status=cancelled` | Customer | Cancel an eligible request |
| `POST /api/bookings/{id}/payment?kind=deposit` | Customer | Record a simulated deposit |
| `POST /api/bookings/{id}/payment?kind=settlement` | Customer | Record a simulated settlement |

Booking responses now include `tracking_number` and `location_sharing_consent` alongside the existing fields. Tracking numbers use `TL-YYYY-XXXXXXXX` and remain fixed for the booking's lifetime.

## Real-time tracking

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/bookings/{id}/location/consent` | Assigned driver | Body `{ "consent": true|false }`; `true` only while `in_transit` |
| `POST /api/bookings/{id}/location` | Consenting assigned driver, in transit | Record GPS fix |
| `GET /api/bookings/{id}/location` | Booking customer or assigned driver | Latest point, tracking number, actual server time, age and freshness status |
| `GET /api/bookings/{id}/location/history?limit=200&after_id=0` | Booking customer or assigned driver | Chronological bounded history; `limit` is 1–500 |
| `GET /api/tracking/{tracking_number}` | Booking customer or assigned driver | Authenticated tracking-number lookup |

Location POST body:

```json
{
  "latitude": 18.5204,
  "longitude": 73.8567,
  "accuracy": 5.5,
  "speed": 8.2,
  "heading": 90
}
```

Only latitude and longitude are required. Optional values are stored as `null` when unavailable. The API validates geographic ranges, uses server-generated timestamps, refuses writes without explicit consent or outside an active trip, and never accepts public tracking-number searches. History and latest-location responses are restricted to participants. An unauthorized or non-participant tracking lookup returns `404`.

Latest-location response shape:

```json
{
  "tracking_number": "TL-2026-7A31C0D9",
  "status": "LIVE",
  "age_seconds": 2.4,
  "server_time": "2026-12-20T17:36:53.607+00:00",
  "location": {
    "id": 12,
    "latitude": 18.5204,
    "longitude": 73.8567,
    "accuracy": 5.5,
    "speed": 8.2,
    "heading": 90
  },
  "recorded_at": "2026-12-20T17:36:51.207+00:00",
  "stale": false
}
```

`location` and `recorded_at` are null if no fix exists. Status values are `LIVE`, `DELAYED`, `OFFLINE`, `WAITING FOR GPS`, or `TRIP COMPLETED`. Status freshness uses the API server's UTC timestamp.

## Documents and health

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/bookings/{id}/documents` | Booking participant | Upload a PDF (maximum 10 MB) |
| `GET /api/bookings/{id}/documents` | Booking participant | List PDF metadata |
| `GET /api/documents/{document_id}` | Booking participant | Download PDF |
| `GET /health` | Public | Health response |

There is deliberately no unauthenticated real-trip tracking endpoint and no demo GPS write endpoint. The demo route is a local frontend fixture, separate from persisted booking locations.
