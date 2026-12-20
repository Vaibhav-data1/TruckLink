# TruckLink — Smart Freight & Logistics Platform

TruckLink is an academic freight-booking platform with customer and driver accounts, booking and OTP verification, simulated payments, protected trip documents, offline PDF storage, and opt-in trip tracking.

## Project information

- **College:** ITM GOI, Gwalior
- **Branch / section:** CSE (Data Science), DS-A
- **Semester / batch:** 3rd semester, 2025–2029
- **Guide:** Amla Vaidhya Ma'am
- **Team:** Harshit Yadav (0905CD251035), Devraj Singh Rathore (0905CD251025), Dushyant Singh Sikarwar (0905CD251028)
- **Presentation responsibilities:** Harshit — architecture, backend and database; Devraj — frontend and user experience; Dushyant — GPS tracking, maps and testing

## Features

- Customer freight requests and a driver load marketplace.
- Booking status workflow with demo OTP verification and simulated payments.
- Unique `TL-YYYY-XXXXXXXX` tracking number assigned once per booking.
- Assigned-driver-only GPS sharing, with explicit consent and browser GPS permission.
- Three-second GPS upload and customer polling while the trip is in transit.
- Leaflet map with animated truck marker, last-known status, accuracy, route history, follow and recenter controls.
- Authenticated booking-participant tracking lookup and bounded location history.
- Optional, isolated simulated Pune-to-Mumbai demo route; disabled unless explicitly enabled in development.
- Protected PDF uploads/downloads and IndexedDB offline document storage.
- Installable PWA shell. Private API responses are never service-worker cached.

## Run locally

Requirements: Python 3.10+ and Node.js 20.19+ (or 22.12+).

```bash
# Terminal 1: API
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2: frontend
cd frontend
npm install
VITE_API_URL=http://localhost:8000 npm run dev -- --host 127.0.0.1
```

Open the Vite URL (normally `http://localhost:5173`). Browser location is permitted on localhost; deployed tracking requires HTTPS. The backend creates or migrates the database on startup. By default SQLite uses `trucklink.db` in the backend working directory. Configure `DATABASE_URL` to use PostgreSQL.

To enable the separate simulated route in local development, set `VITE_DEMO_TRACKING=true` before starting Vite. Production builds force this UI off regardless of that flag.

## Database upgrade

Back up the existing SQLite file or PostgreSQL database before deployment. The API startup migration adds the tracking number and consent columns to `freight_requests`, GPS metadata columns to `locations`, backfills tracking numbers for existing bookings, and creates a unique tracking-number index. It is idempotent and runs before the API accepts traffic. See [Deployment](docs/DEPLOYMENT.md#database-migration).

## Verify

```bash
cd backend && python -m unittest discover -s tests -v
cd frontend && npm test && npm run lint && npm run build
```

See [Testing](docs/TESTING.md) for coverage and [PBL demo guide](docs/PBL_DEMO_GUIDE.md) for the presentation flow.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Tracking system](docs/TRACKING_SYSTEM.md)
- [API reference](docs/API_REFERENCE.md)
- [Testing](docs/TESTING.md)
- [Deployment](docs/DEPLOYMENT.md)
- [PBL demo guide](docs/PBL_DEMO_GUIDE.md)

## Important limitations

TruckLink is an academic demonstration, not a production dispatch or payment service. Payments and OTP delivery are simulated. Browser geolocation requires explicit permission and HTTPS outside localhost. Mobile browsers and operating systems can pause background tabs, suspend GPS callbacks, or throttle timers; three-second updates are a foreground best effort, not a guaranteed background tracking SLA. Location sharing stops when the app observes trip completion/cancellation, driver logout, consent withdrawal, or a closed tracking page. The demo route is synthetic and clearly labelled; it is not saved to real bookings or GPS history.