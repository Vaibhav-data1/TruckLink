import json
import os
import unittest
from unittest.mock import patch, MagicMock
from app import main

class RoutingTests(unittest.TestCase):
    def test_unconfigured(self):
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":""}):
            self.assertIsNone(main.road_estimate(1,2,3,4))

    def test_configured_response(self):
        response=MagicMock()
        response.__enter__.return_value.read.return_value=json.dumps({"routes":[{"distance":12000,"duration":900}]}).encode()
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":"http://router.internal"}), patch("urllib.request.urlopen",return_value=response) as request:
            self.assertEqual(main.road_estimate(1,2,3,4),(12,15))
            self.assertIn("2,1;4,3",request.call_args.args[0])

    def test_router_unreachable(self):
        with patch.dict(os.environ, {"TRUCKLINK_PRIVATE_OSRM_URL":"http://router.internal"}), patch("urllib.request.urlopen",side_effect=OSError):
            self.assertIsNone(main.road_estimate(1,2,3,4))
