import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
from app import main

class RouterFixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if not self.path.startswith("/route/v1/driving/2,1;4,3?"):
            self.send_error(404)
            return
        body=json.dumps({"routes":[{"distance":12000,"duration":900}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self,*args):
        pass

class RoutingTests(unittest.TestCase):
    def test_unconfigured(self):
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":""}):
            self.assertIsNone(main.road_estimate(1,2,3,4))

    def test_configured_response(self):
        server=ThreadingHTTPServer(("127.0.0.1",0),RouterFixture)
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        try:
            with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":f"http://127.0.0.1:{server.server_port}"}):
                self.assertEqual(main.road_estimate(1,2,3,4),(12,15))
                self.assertIsNone(main.road_estimate(2,3,4,5))
        finally:
            server.shutdown()
            server.server_close()
            worker.join()

    def test_router_unreachable(self):
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":"http://127.0.0.1:1"}):
            self.assertIsNone(main.road_estimate(1,2,3,4))

    def test_non_http_scheme(self):
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":"file:///tmp"}):
            self.assertIsNone(main.road_estimate(1,2,3,4))
