"""Run only on the dedicated synthetic Render staging URL or local staging."""
import json
import os
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError

base=os.environ["STAGING_URL"].rstrip("/")
url=urlsplit(base)
if url.scheme != "https" and url.hostname not in {"127.0.0.1","localhost"}:
    raise SystemExit("HTTPS required for nonlocal staging")
if url.hostname not in {"127.0.0.1","localhost","trucklink-v2-staging.onrender.com"}:
    raise SystemExit("Refusing to run against a non-staging host")

def call(path, method="GET", data=None, token=None, expected=200, binary=False):
    headers={"Accept":"application/json"}
    if token:
        headers["Authorization"]="Bearer "+token
    if data is not None:
        headers["Content-Type"]="application/json"
    request=Request(base+path,data=json.dumps(data).encode() if data is not None else None,headers=headers,method=method)
    try:
        with urlopen(request,timeout=60) as res:
            status=res.status
            body=res.read()
    except HTTPError as exc:
        status=exc.code
        body=exc.read()
    assert status==expected, (path,status,expected)
    return body if binary else json.loads(body)

def synthetic(role):
    identity=call("/api/auth/demo-account","POST",{"role":role},expected=201)
    challenge=call("/api/auth/demo-otp/request","POST",{"identifier":identity["email"] if role=="customer" else identity["phone"]})
    return call("/api/auth/demo-otp/verify","POST",{"challenge_id":challenge["challenge_id"],"code":challenge["demo_code"]})["token"]

assert call("/health")["status"]=="ok"
assert call("/api/auth/demo-config")=={"enabled":True,"staging":True}
assert b"html" in call("/",binary=True).lower()
owner=synthetic("customer")
driver=synthetic("driver")
outsider=synthetic("customer")
booking=call("/api/bookings","POST",{"pickup":"Fictional warehouse A","destination":"Fictional depot B","goods_type":"Demo boxes","weight_kg":50,"distance_km":120,"vehicle_type":"truck"},owner,201)
path="/api/bookings/"+str(booking["id"])
call(path,"GET",token=outsider,expected=404)
call(path+"/accept","POST",{},driver)
call(path+"/demo-autopay","POST",{"enabled":True},owner)
for kind in ("start","delivery"):
    code=call(path+"/otp","POST",{"kind":kind},owner)["demo_code"]
    call(path+"/verify-otp","POST",{"kind":kind,"code":code},driver)
docs=call(path+"/documents",token=owner)
assert len(docs)==2
for doc in docs:
    assert call(doc["download_url"],token=owner,binary=True).startswith(b"%PDF-")
    call(doc["download_url"],token=outsider,expected=404)
assert call(path+"/demo-autopay",token=owner)["review_required"]
call("/api/auth/logout","POST",{},driver)
call("/api/auth/me",token=driver,expected=401)
print("PASS: synthetic login (email and phone), isolation, OTP lifecycle, demo advance, durable PDFs, review hold, session revocation")
