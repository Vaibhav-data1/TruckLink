import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app import main


class V2ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        engine = create_engine("sqlite:///" + self.tmp.name + "/test.db", connect_args={"check_same_thread": False})
        main.Base.metadata.create_all(engine)
        self.engine = engine
        factory = sessionmaker(bind=engine, expire_on_commit=False)
        def override():
            with factory() as db:
                yield db
        main.app.dependency_overrides[main.get_db] = override
        self.client = TestClient(main.app)
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(engine.dispose)
        self.addCleanup(main.app.dependency_overrides.clear)

    def register(self, role, name):
        response = self.client.post("/api/auth/register", json={"name": name, "email": name + "@example.com", "phone": "9876543210", "password": "test-password", "role": role, "capacity_kg": 5000})
        self.assertEqual(response.status_code, 201, response.text)
        return {"Authorization": "Bearer " + response.json()["token"]}

    def test_trip(self):
        owner = self.register("customer", "owner")
        driver = self.register("driver", "driver")
        outsider = self.register("customer", "outsider")
        response = self.client.post("/api/bookings", headers=owner, json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120,"vehicle_type":"truck"})
        self.assertEqual(response.status_code, 201, response.text)
        base = "/api/bookings/" + str(response.json()["id"])
        self.assertEqual(self.client.post(base+"/accept",headers=driver).status_code,200)
        advance = self.client.post(base+"/payment?kind=deposit",headers=owner)
        self.assertEqual(advance.status_code,200,advance.text)
        self.assertEqual(advance.json()["amount"],2700)
        with patch.object(main, "DEMO_OTP", True):
            code = self.client.post(base+"/otp",headers=owner,json={"kind":"start"}).json()["demo_code"]
            verified = self.client.post(base+"/verify-otp",headers=driver,json={"kind":"start","code":code})
            self.assertEqual(verified.status_code,200,verified.text)
            self.assertEqual(verified.json()["status"],"in_transit")
            self.assertEqual(self.client.get(base+"/receipt.pdf",headers=owner).content[:5],b"%PDF-")
            self.assertEqual(self.client.get(base+"/receipt.pdf",headers=outsider).status_code,404)
            self.assertEqual(self.client.get(base+"/trip-meter",headers=driver).status_code,200)
            code = self.client.post(base+"/otp",headers=owner,json={"kind":"delivery"}).json()["demo_code"]
            self.assertEqual(self.client.post(base+"/verify-otp",headers=driver,json={"kind":"delivery","code":code}).status_code,200)
        self.assertEqual(self.client.post(base+"/feedback",headers=owner,json={"rating":5}).status_code,201)
        self.assertEqual(self.client.get(base+"/driver-rating",headers=owner).json()["average"],5)
        self.assertEqual(self.client.get(base+"/delivery-proof",headers=outsider).status_code,404)
        self.assertEqual(self.client.post(base+"/disputes",headers=driver,json={"reason":"Test dispute record"}).status_code,201)
        self.assertEqual(self.client.get(base+"/disputes",headers=owner).json(),[])
