"""Run against isolated staging only, never an existing public service."""
import concurrent.futures
import os
import time
import statistics
from urllib.request import urlopen

base=os.getenv("STAGING_API","http://127.0.0.1:8000")
if base not in ("http://127.0.0.1:8000","http://localhost:8000"):
    raise SystemExit("This load test is limited to local isolated staging")
def probe(_):
    start=time.perf_counter()
    with urlopen(base+"/health",timeout=5) as r:
        if r.status != 200:
            raise RuntimeError("Health check failed")
    return (time.perf_counter()-start)*1000
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
    timings=list(pool.map(probe,range(200)))
p95=sorted(timings)[189]
print(f"200 requests; concurrency=10; median={statistics.median(timings):.1f}ms; p95={p95:.1f}ms")
assert p95 < 2000, "Local health latency exceeded 2 seconds"
