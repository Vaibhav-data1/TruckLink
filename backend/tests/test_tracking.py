import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from pydantic import ValidationError

TEST_DIR = tempfile.TemporaryDirectory(prefix="trucklink-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(TEST_DIR.name) / 'app.db'}"

from app import main


class TrackingTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False})
        main.migrate_database(self.engine)
        self.db = Session(self.engine, expire_on_commit=False)

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def user(self, role="customer", suffix="one"):
        user = main.User(
            name=f"Test {suffix}",
            email=f"{suffix}-{role}@example.test",
            phone="1234567890",
            role=role,
            password_hash="unused",
        )
        self.db.add(user)
        self.db.flush()
        if role == "driver":
            self.db.add(main.Truck(driver_id=user.id, vehicle_type="truck", registration="TEST", capacity_kg=5000))
        self.db.commit()
        return user

    def booking(self, customer=None, driver=None, status="in_transit", consent=True):
        customer = customer or self.user(suffix="customer")
        booking = main.FreightRequest(
            customer_id=customer.id,
            driver_id=driver.id if driver else None,
            pickup="Pune",
            destination="Mumbai",
            goods_type="Furniture",
            weight_kg=300,
            description="",
            distance_km=150,
            fare=4050,
            vehicle_type="truck",
            status=status,
            location_sharing_consent=consent,
        )
        self.db.add(booking)
        self.db.commit()
        self.db.refresh(booking)
        return booking

    def test_tracking_numbers_are_generated_once_and_unique(self):
        customer = self.user()
        first = self.booking(customer=customer, status="open", consent=False)
        second = self.booking(customer=customer, status="open", consent=False)
        self.assertRegex(first.tracking_number, r"^TL-\d{4}-[A-F0-9]{8}$")
        self.assertNotEqual(first.tracking_number, second.tracking_number)
        original = first.tracking_number
        self.assertEqual(main.booking_view(first, self.db)["tracking_number"], original)
        self.assertEqual(self.db.get(main.FreightRequest, first.id).tracking_number, original)
        second.tracking_number = original
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()

    def test_migration_backfills_legacy_bookings_and_is_idempotent(self):
        legacy_engine = create_engine("sqlite://")
        with legacy_engine.begin() as connection:
            connection.execute(text("""
                CREATE TABLE freight_requests (
                    id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, driver_id INTEGER,
                    pickup VARCHAR(200) NOT NULL, destination VARCHAR(200) NOT NULL,
                    goods_type VARCHAR(100) NOT NULL, weight_kg FLOAT NOT NULL,
                    description TEXT NOT NULL, distance_km FLOAT NOT NULL, fare FLOAT NOT NULL,
                    vehicle_type VARCHAR(20) NOT NULL, status VARCHAR(24) NOT NULL,
                    otp_hash VARCHAR(128), otp_kind VARCHAR(12), otp_expires_at DATETIME,
                    created_at DATETIME NOT NULL
                )
            """))
            connection.execute(text("""
                CREATE TABLE locations (
                    id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL, driver_id INTEGER NOT NULL,
                    latitude FLOAT NOT NULL, longitude FLOAT NOT NULL, recorded_at DATETIME NOT NULL
                )
            """))
            connection.execute(text("""
                INSERT INTO freight_requests (
                    id, customer_id, pickup, destination, goods_type, weight_kg, description,
                    distance_km, fare, vehicle_type, status, created_at
                ) VALUES (1, 4, 'Pune', 'Mumbai', 'Furniture', 300, '', 150, 4050, 'truck', 'open', :created)
            """), {"created": datetime.now(timezone.utc).isoformat()})

        main.migrate_database(legacy_engine)
        main.migrate_database(legacy_engine)
        with legacy_engine.connect() as connection:
            booking = connection.execute(text(
                "SELECT tracking_number, location_sharing_consent FROM freight_requests WHERE id = 1"
            )).one()
            location_columns = {row["name"] for row in main.inspect(connection).get_columns("locations")}
            tracking_column = {row["name"] for row in main.inspect(connection).get_columns("freight_requests")}
        self.assertRegex(booking.tracking_number, r"^TL-\d{4}-[A-F0-9]{8}$")
        self.assertFalse(booking.location_sharing_consent)
        self.assertTrue({"accuracy", "speed", "heading"}.issubset(location_columns))
        self.assertIn("tracking_number", tracking_column)
        legacy_engine.dispose()

    def test_location_input_rejects_out_of_range_coordinates_and_metadata(self):
        for values in (
            {"latitude": 90.01, "longitude": 0},
            {"latitude": 0, "longitude": -180.01},
            {"latitude": 0, "longitude": 0, "accuracy": -1},
            {"latitude": 0, "longitude": 0, "speed": -0.1},
            {"latitude": 0, "longitude": 0, "heading": 360},
        ):
            with self.subTest(values=values):
                with self.assertRaises(ValidationError):
                    main.LocationInput(**values)

    def test_only_assigned_driver_with_consent_can_post_active_trip_location(self):
        assigned_driver = self.user(role="driver", suffix="assigned")
        other_driver = self.user(role="driver", suffix="other")
        booking = self.booking(driver=assigned_driver)
        payload = main.LocationInput(latitude=18.5204, longitude=73.8567, accuracy=5.5, speed=8, heading=90)

        with self.assertRaises(main.HTTPException) as unauthorized:
            main.add_location(booking.id, payload, other_driver, self.db)
        self.assertEqual(unauthorized.exception.status_code, 404)

        booking.location_sharing_consent = False
        self.db.commit()
        with self.assertRaises(main.HTTPException) as no_consent:
            main.add_location(booking.id, payload, assigned_driver, self.db)
        self.assertEqual(no_consent.exception.status_code, 409)

        booking.location_sharing_consent = True
        booking.status = "accepted"
        self.db.commit()
        with self.assertRaises(main.HTTPException) as inactive:
            main.add_location(booking.id, payload, assigned_driver, self.db)
        self.assertEqual(inactive.exception.status_code, 409)

        booking.status = "in_transit"
        self.db.commit()
        result = main.add_location(booking.id, payload, assigned_driver, self.db)
        self.assertEqual(result["location"]["accuracy"], 5.5)
        self.assertEqual(result["location"]["speed"], 8)
        self.assertEqual(result["location"]["heading"], 90)

    def test_location_and_tracking_number_are_private_to_booking_participants(self):
        owner = self.user(suffix="owner")
        assigned_driver = self.user(role="driver", suffix="assigned")
        outsider = self.user(suffix="outsider")
        booking = self.booking(customer=owner, driver=assigned_driver)

        for call in (
            lambda: main.latest_location(booking.id, outsider, self.db),
            lambda: main.location_history(booking.id, user=outsider, db=self.db),
            lambda: main.lookup_tracking_number(booking.tracking_number, outsider, self.db),
        ):
            with self.subTest(call=call):
                with self.assertRaises(main.HTTPException) as denied:
                    call()
                self.assertEqual(denied.exception.status_code, 404)

        self.assertEqual(
            main.lookup_tracking_number(booking.tracking_number, owner, self.db)["id"],
            booking.id,
        )

    def test_live_delayed_offline_waiting_and_completed_statuses(self):
        booking = self.booking()
        now = datetime.now(timezone.utc)
        self.assertEqual(main.tracking_status(booking, None, now)[0], "WAITING FOR GPS")
        location = main.Location(
            booking_id=booking.id, driver_id=booking.driver_id,
            latitude=18.5, longitude=73.8, recorded_at=now - timedelta(seconds=10),
        )
        self.assertEqual(main.tracking_status(booking, location, now)[0], "LIVE")
        location.recorded_at = now - timedelta(seconds=11)
        self.assertEqual(main.tracking_status(booking, location, now)[0], "DELAYED")
        location.recorded_at = now - timedelta(seconds=31)
        self.assertEqual(main.tracking_status(booking, location, now)[0], "OFFLINE")
        booking.status = "delivered"
        self.assertEqual(main.tracking_status(booking, location, now)[0], "TRIP COMPLETED")

    def test_history_is_authorized_bounded_and_chronological(self):
        driver = self.user(role="driver", suffix="history")
        owner = self.user(suffix="history")
        booking = self.booking(customer=owner, driver=driver)
        for latitude in (18.5, 18.6, 18.7):
            self.db.add(main.Location(
                booking_id=booking.id, driver_id=driver.id,
                latitude=latitude, longitude=73.8, recorded_at=datetime.now(timezone.utc),
            ))
        self.db.commit()
        result = main.location_history(booking.id, limit=2, user=owner, db=self.db)
        self.assertEqual(len(result["locations"]), 2)
        self.assertLess(result["locations"][0]["id"], result["locations"][1]["id"])
        with self.assertRaises(main.HTTPException) as invalid_limit:
            main.location_history(booking.id, limit=501, user=owner, db=self.db)
        self.assertEqual(invalid_limit.exception.status_code, 422)

    def test_existing_create_accept_otp_and_trip_completion_workflow(self):
        customer = self.user(suffix="workflow")
        driver = self.user(role="driver", suffix="workflow")
        request = main.BookingInput(
            pickup="Pune", destination="Mumbai", goods_type="Boxes", weight_kg=200,
            distance_km=150, vehicle_type="truck",
        )
        created = main.create_booking(request, customer, self.db)
        self.assertEqual(created["status"], "open")
        self.assertTrue(created["tracking_number"])

        accepted = main.accept_booking(created["id"], driver, self.db)
        self.assertEqual(accepted["status"], "accepted")
        start_code = main.issue_otp(created["id"], main.OtpInput(kind="start"), customer, self.db)["demo_code"]
        loaded = main.verify_otp(created["id"], main.VerifyOtpInput(kind="start", code=start_code), driver, self.db)
        self.assertEqual(loaded["status"], "in_transit")
        self.assertIsNotNone(loaded["started_at"])
        delivered_code = main.issue_otp(created["id"], main.OtpInput(kind="delivery"), customer, self.db)["demo_code"]
        delivered = main.verify_otp(created["id"], main.VerifyOtpInput(kind="delivery", code=delivered_code), driver, self.db)
        self.assertEqual(delivered["status"], "completed")
        self.assertFalse(delivered["location_sharing_consent"])


if __name__ == "__main__":
    unittest.main()
