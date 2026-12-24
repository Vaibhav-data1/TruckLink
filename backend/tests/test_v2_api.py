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
        patcher = patch.object(main, "DOCUMENT_DIR", main.Path(self.tmp.name) / "uploads")
        patcher.start()
        self.addCleanup(patcher.stop)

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


    def test_local_otp_and_admin_authorization(self):
        owner = self.register("customer", "owner")
        self.assertEqual(self.client.get("/api/admin/review", headers=owner).status_code,403)
        with patch.dict(os.environ, {"ENABLE_LOCAL_LOGIN_OTP":"true"}):
            for identifier in ("owner@example.com","9876543210"):
                challenge = self.client.post("/api/auth/demo-otp/request",json={"identifier":identifier,"password":"test-password"})
                self.assertEqual(challenge.status_code,200,challenge.text)
                data = challenge.json()
                payload = {"challenge_id":data["challenge_id"],"code":data["demo_code"]}
                self.assertEqual(self.client.post("/api/auth/demo-otp/verify",json=payload).status_code,200)
                self.assertEqual(self.client.post("/api/auth/demo-otp/verify",json=payload).status_code,401)
        uid = self.client.get("/api/auth/me",headers=owner).json()["id"]
        with patch.dict(os.environ, {"TRUCKLINK_ADMIN_USER_IDS":str(uid),"TRUCKLINK_ADMIN_EMAILS":"owner@example.com"}):
            self.assertEqual(self.client.get("/api/admin/review",headers=owner).status_code,200)

    def test_auto_advance_and_uncertain_distance_requires_review(self):
        owner = self.register("customer", "owner")
        driver = self.register("driver", "driver")
        response = self.client.post("/api/bookings",headers=owner,json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120})
        base = "/api/bookings/"+str(response.json()["id"])
        self.assertEqual(self.client.post(base+"/accept",headers=driver).status_code,200)
        self.assertEqual(self.client.post(base+"/demo-autopay",headers=owner,json={"enabled":True}).status_code,200)
        self.assertEqual(self.client.post(base+"/demo-autopay",headers=owner,json={"enabled":True}).status_code,200)
        self.assertEqual(self.client.get(base,headers=owner).json()["paid"],2700)
        with patch.object(main,"DEMO_OTP",True):
            for stage in ("start","delivery"):
                code = self.client.post(base+"/otp",headers=owner,json={"kind":stage}).json()["demo_code"]
                response = self.client.post(base+"/verify-otp",headers=driver,json={"kind":stage,"code":code})
                self.assertEqual(response.status_code,200,response.text)
        self.assertTrue(self.client.get(base+"/demo-autopay",headers=owner).json()["review_required"])
        self.assertEqual(len(self.client.get(base+"/documents",headers=owner).json()),2)


    def test_synthetic_passwordless_and_market_isolation(self):
        real = self.register("customer","real")
        job = self.client.post("/api/bookings",headers=real,json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120}).json()
        with patch.dict(os.environ, {"ENABLE_LOCAL_LOGIN_OTP":"true"}):
            identity = self.client.post("/api/auth/demo-account",json={"role":"driver"}).json()
            for identifier in (identity["email"],identity["phone"]):
                challenge = self.client.post("/api/auth/demo-otp/request",json={"identifier":identifier})
                self.assertEqual(challenge.status_code,200,challenge.text)
                data=challenge.json()
                verified=self.client.post("/api/auth/demo-otp/verify",json={"challenge_id":data["challenge_id"],"code":data["demo_code"]})
                self.assertEqual(verified.status_code,200,verified.text)
                driver={"Authorization":"Bearer "+verified.json()["token"]}
                self.assertEqual(self.client.get("/api/bookings",headers=driver).json(),[])
                self.assertEqual(self.client.get("/api/bookings/"+str(job["id"]),headers=driver).status_code,404)
                self.assertEqual(self.client.post("/api/bookings/"+str(job["id"])+"/accept",headers=driver).status_code,404)
            self.assertEqual(self.client.post("/api/auth/demo-otp/request",json={"identifier":"real@example.com"}).status_code,401)

    def test_payment_stage_unique_and_generated_pdf_survives_filesystem_loss(self):
        from sqlalchemy.exc import IntegrityError
        owner=self.register("customer","owner")
        driver=self.register("driver","driver")
        job=self.client.post("/api/bookings",headers=owner,json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120}).json()
        base="/api/bookings/"+str(job["id"])
        self.assertEqual(self.client.post(base+"/accept",headers=driver).status_code,200)
        self.assertEqual(self.client.post(base+"/payment?kind=deposit",headers=owner).status_code,200)
        self.assertEqual(self.client.post(base+"/payment?kind=deposit",headers=owner).status_code,409)
        with patch.object(main,"DEMO_OTP",True):
            code=self.client.post(base+"/otp",headers=owner,json={"kind":"start"}).json()["demo_code"]
            self.assertEqual(self.client.post(base+"/verify-otp",headers=driver,json={"kind":"start","code":code}).status_code,200)
        docs=self.client.get(base+"/documents",headers=owner).json()
        self.assertEqual(len(docs),1)
        with patch.object(main,"DOCUMENT_DIR",main.Path(self.tmp.name)/"missing"):
            self.assertEqual(self.client.get(docs[0]["download_url"],headers=owner).content[:5],b"%PDF-")


    def test_concurrent_advance_is_recorded_once(self):
        from concurrent.futures import ThreadPoolExecutor
        owner=self.register("customer","owner")
        driver=self.register("driver","driver")
        job=self.client.post("/api/bookings",headers=owner,json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120}).json()
        base="/api/bookings/"+str(job["id"])
        self.assertEqual(self.client.post(base+"/accept",headers=driver).status_code,200)
        def advance(_):
            return self.client.post(base+"/payment?kind=deposit",headers=owner).status_code
        with ThreadPoolExecutor(max_workers=4) as pool:
            results=list(pool.map(advance,range(4)))
        self.assertEqual(results.count(200),1,results)
        self.assertEqual(results.count(409),3,results)
        self.assertEqual(self.client.get(base,headers=owner).json()["paid"],2700)


    def test_odometer_requires_two_party_confirmation(self):
        owner=self.register("customer","owner")
        driver=self.register("driver","driver")
        job=self.client.post("/api/bookings",headers=owner,json={"pickup":"Dabra","destination":"Gwalior","goods_type":"Boxes","weight_kg":500,"distance_km":120}).json()
        base="/api/bookings/"+str(job["id"])
        self.assertEqual(self.client.post(base+"/accept",headers=driver).status_code,200)
        self.assertEqual(self.client.post(base+"/odometer",headers=driver,json={"stage":"start","reading_km":5000}).status_code,200)
        self.assertEqual(self.client.post(base+"/odometer/confirm",headers=owner,json={"stage":"start"}).status_code,200)
        self.assertEqual(self.client.post(base+"/odometer",headers=driver,json={"stage":"start","reading_km":5100}).status_code,409)
        with patch.object(main,"DEMO_OTP",True):
            code=self.client.post(base+"/otp",headers=owner,json={"kind":"start"}).json()["demo_code"]
            self.assertEqual(self.client.post(base+"/verify-otp",headers=driver,json={"kind":"start","code":code}).status_code,200)
        self.assertEqual(self.client.post(base+"/odometer",headers=driver,json={"stage":"end","reading_km":4999}).status_code,409)
        self.assertEqual(self.client.post(base+"/odometer",headers=driver,json={"stage":"end","reading_km":5123}).status_code,200)
        self.assertEqual(self.client.post(base+"/odometer/confirm",headers=owner,json={"stage":"end"}).status_code,200)
        result=self.client.get(base+"/odometer",headers=driver).json()
        self.assertEqual(result["distance_km"],123)
        self.assertTrue(result["end_confirmed"])
