"""Pure calculation helpers; not a payment provider or verified odometer."""
from decimal import Decimal, ROUND_HALF_UP
from math import radians, sin, cos, asin, sqrt, isfinite

def distance_metres(lat1, lon1, lat2, lon2):
    if not all(isfinite(v) for v in (lat1, lon1, lat2, lon2)):
        raise ValueError("Non-finite coordinates")
    if max(abs(lat1), abs(lat2)) > 90 or max(abs(lon1), abs(lon2)) > 180:
        raise ValueError("Invalid coordinates")
    a = sin(radians(lat2-lat1)/2)**2 + cos(radians(lat1))*cos(radians(lat2))*sin(radians(lon2-lon1)/2)**2
    return 12742000 * asin(sqrt(min(1, max(0, a))))

def staged_fare(estimated_km, actual_km, rate_rupees, minimum_rupees=500, rounding_km=100):
    """Return integer paise. Negative adjustment represents a refund."""
    estimated, actual, rate, minimum, step = map(lambda x: Decimal(str(x)), (estimated_km, actual_km, rate_rupees, minimum_rupees, rounding_km))
    if not all(x.is_finite() for x in (estimated, actual, rate, minimum, step)):
        raise ValueError("Non-finite fare input")
    if estimated <= 0 or actual < 0 or rate <= 0 or minimum < 0 or step <= 0:
        raise ValueError("Invalid fare input")
    def paise(value):
        return int((value*100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    estimate = paise(max(minimum, estimated*rate))
    advance_km = (estimated // step)*step
    advance = min(estimate, paise(max(minimum, advance_km*rate)))
    final = paise(max(minimum, actual*rate))
    return {"estimate_paise": estimate, "advance_paise": advance,
            "remaining_paise": estimate-advance, "final_paise": final,
            "adjustment_paise": final-estimate}
