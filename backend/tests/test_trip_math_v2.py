import unittest
from app.trip_math import staged_fare, distance_metres

class TripMathTests(unittest.TestCase):
    def test_original_example(self):
        self.assertEqual(staged_fare(120, 130, 20), {
            "estimate_paise": 240000, "advance_paise": 200000,
            "remaining_paise": 40000, "final_paise": 260000,
            "adjustment_paise": 20000})

    def test_refund(self):
        self.assertEqual(staged_fare(120, 110, 20)["adjustment_paise"], -20000)

    def test_short_trip(self):
        self.assertEqual(staged_fare(10, 10, 20)["advance_paise"], 50000)

    def test_distance(self):
        self.assertEqual(distance_metres(0, 0, 0, 0), 0)
        self.assertAlmostEqual(distance_metres(0, 0, 0, 1), 111195, delta=2)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            staged_fare(120, -1, 20)
        with self.assertRaises(ValueError):
            distance_metres(91, 0, 0, 0)
