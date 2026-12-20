# PBL demonstration guide

## Project details

- **Project:** TruckLink
- **Subtitle:** Smart Freight & Logistics Platform
- **College:** ITM GOI, Gwalior
- **Branch:** CSE (Data Science)
- **Section:** DS-A
- **Semester:** 3rd
- **Batch:** 2025–2029
- **Guide:** Amla Vaidhya Ma'am

| Presenter | ID | Presentation responsibility |
|---|---|---|
| Harshit Yadav | 0905CD251035 | Architecture, backend and database |
| Devraj Singh Rathore | 0905CD251025 | Frontend and user experience |
| Dushyant Singh Sikarwar | 0905CD251028 | GPS tracking, maps and testing |

## Start the application

1. Start the backend from `backend/` with `uvicorn app.main:app --reload --host 127.0.0.1 --port 8000`.
2. Start the frontend from `frontend/` with `VITE_API_URL=http://localhost:8000 npm run dev -- --host 127.0.0.1`.
3. For the synthetic presentation route, set `VITE_DEMO_TRACKING=true` before starting Vite. It is visibly labelled and does not create backend GPS data.
4. Open the Vite URL on the demo laptop. For real GPS, use the driver's phone on the same HTTPS-accessible deployment; localhost GPS works only on the same device.

## Present the real booking workflow

1. Register a **customer** account and create a freight request (record its tracking number).
2. In a separate browser/profile, register a **driver** account and accept the open request.
3. As the customer, create the loading verification code and share the displayed demo code with the driver.
4. As the driver, submit the code. Start the trip after loading verification.
5. On the driver's trip page, read the disclosure and select **Consent & start live tracking**. Allow location access in the browser. Ensure the phone has a GPS fix and internet access.
6. On the customer's trip detail page, show the tracking number, live status, server update time, accuracy, map and travelled route. Updates are sent/polled every 3 seconds while the page is active.
7. Withdraw consent to demonstrate watcher cleanup, or issue/verify the delivery code to stop tracking on completion.
8. Demonstrate authenticated tracking-number lookup and the preserved booking/payment/document workflow if time permits.

## Present simulated movement without GPS

1. Enable `VITE_DEMO_TRACKING=true` in the local development environment and restart Vite.
2. Sign in, open the dashboard, and select **Open demo route**.
3. The **DEMO TRACKING** route advances one fixed Pune-to-Mumbai coordinate every 3 seconds; the Leaflet truck marker animates along the route.
4. Explain that this booking is an isolated fixture. It never requests device GPS, posts to the real location endpoint, or writes records to a user's booking.

## Suggested presentation split

- **Harshit:** FastAPI endpoints, SQLAlchemy entities, backward-compatible startup migration, unique tracking IDs and participant authorization.
- **Devraj:** Existing customer/driver workflows, responsive dashboard, map controls, booking lookup and offline documents.
- **Dushyant:** Browser permission/consent lifecycle, 3-second GPS and polling cycle, freshness states, route history, failure cleanup and demo route.

## Demo checklist

- Use HTTPS for a phone or another non-localhost device.
- Allow location only after the driver has reviewed the explicit sharing disclosure.
- Avoid locking the phone during the 3-second foreground demonstration; background location is not guaranteed by browsers.
- Use the `DEMO TRACKING` page if device GPS is unavailable, and clearly state it is simulated.
- OTP and payment are academic simulations; no SMS, bank, card or wallet operation occurs.
