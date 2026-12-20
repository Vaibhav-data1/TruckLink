# Tracking system

## Real trip lifecycle

The tracking view and GPS watcher are tied to the selected booking, signed-in driver, `in_transit` state, and persisted driver consent. Opening an active booking does not silently enable location sharing. The driver selects **Consent & start live tracking**; the browser then requests device geolocation permission.

While enabled:

- `navigator.geolocation.watchPosition` maintains the latest browser-provided fix with high accuracy requested and `maximumAge: 0`.
- A single 3,000 ms interval submits the most recent fix to the existing `POST /api/bookings/{booking_id}/location` endpoint.
- Each request includes latitude, longitude and any available accuracy, speed and heading.
- An in-flight guard prevents overlapping submissions. Network errors are surfaced and retried on a later tick; the last known point is not relabelled as current when the server timestamp ages.
- GPS errors clear the unsent fix. Permission denial stops the watcher and timer and explains how to restore permission.
- Cleanup clears the timer, calls `clearWatch`, and aborts an in-progress request when the tracking view is stopped or unmounted.

The server rejects coordinates outside latitude `[-90, 90]` and longitude `[-180, 180]`; accuracy must be nonnegative and at most 100,000 m, speed between 0 and 1,000 m/s, and heading in `[0, 360)`. The server assigns `recorded_at`; clients cannot backdate or fabricate server timestamps.

## Customer view and freshness

Customer polling runs immediately on opening a trip, then every 3 seconds only while it is in transit. Requests are serialized. A bounded history request (maximum 500 points) loads the route; newly received point IDs extend that route. The map instance persists across point updates, and marker animation interpolates between the previous and latest fix.

Status is based on server timestamps:

| Status | Meaning |
|---|---|
| `LIVE` | Last GPS fix is no more than 10 seconds old |
| `DELAYED` | Fix is more than 10 and no more than 30 seconds old |
| `OFFLINE` | Fix is more than 30 seconds old |
| `WAITING FOR GPS` | No fix has been recorded |
| `TRIP COMPLETED` | Booking is delivered, completed, or cancelled |

For delayed/offline states, the map and coordinate panel explicitly identify a **last known** location. They do not label it as current. Accuracy may be absent on browsers/devices that do not provide it.

The detail view shows the persistent tracking number, pickup/destination, last update time, accuracy, status, route, follow toggle and recenter control. `GET /api/tracking/{tracking_number}` requires authentication and rejects anyone who is not the booking customer or assigned driver.

## Consent and stop conditions

Consent is stored per booking so the API can reject location posts that the driver has not authorized. The driver can withdraw consent at any time using **Stop sharing my location**. The API also clears consent when delivery or cancellation ends tracking. Client cleanup runs on logout and when the active tracking view unmounts. No request is accepted outside the active `in_transit` state.

## Demonstration mode

`VITE_DEMO_TRACKING=true` exposes a separate fixture in development only; production builds always disable it. The fixture has its own demo tracking number, pickup/destination and fixed Pune-to-Mumbai route. Its position advances every 3 seconds in the browser to demonstrate marker animation without a moving vehicle. It does not use device GPS, post to `/api/bookings/{id}/location`, or persist simulated records. The fixture is expressly labelled **DEMO TRACKING**.

## Browser and network limits

Geolocation requires user permission and a secure context: HTTPS in deployment or localhost during development. A browser may reduce timer precision, stop `watchPosition`, suspend a background tab, or terminate a mobile PWA under battery/memory pressure. The 3-second cycle is therefore a foreground best effort, not a background guarantee. Reopening the app resumes from current authorized state; stale status is derived from the latest stored server timestamp.
