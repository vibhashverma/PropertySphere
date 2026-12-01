"""Correctness + small performance benchmark. Run: python benchmark.py  (results printed, not fabricated)."""
import random
import time
from datetime import date

from app import calc

rnd = random.Random(42)
N = 100_000
pts = [(rnd.uniform(-60, 60), rnd.uniform(-180, 180)) for _ in range(N)]
lat, lng, radius = 30.0, -97.0, 300.0

t = time.perf_counter()
brute = {i for i, (a, b) in enumerate(pts) if calc.haversine_km(lat, lng, a, b) <= radius}
t_brute = time.perf_counter() - t

t = time.perf_counter()
min_lat, max_lat, lo, hi = calc.bbox(lat, lng, radius)
fast = {i for i, (a, b) in enumerate(pts) if min_lat <= a <= max_lat and calc.lng_in_box(b, lo, hi) and calc.haversine_km(lat, lng, a, b) <= radius}
t_fast = time.perf_counter() - t

print(f"points={N} radius_km={radius} matches={len(fast)}")
print(f"correctness: bbox-prefilter == brute-force -> {fast == brute}")
print(f"brute-force haversine: {t_brute*1000:.0f} ms | bbox prefilter + haversine: {t_fast*1000:.0f} ms | speedup x{t_brute/t_fast:.1f}")

leases = [(f"u{i % 500}", date(2027, 1, 1 + (i % 20)), date(2027, 6, 1 + (i % 20))) for i in range(50_000)]
t = time.perf_counter()
calc.occupancy([f"u{i}" for i in range(500)], leases, date(2027, 1, 1), date(2027, 12, 31))
print(f"occupancy: 500 units / 50,000 leases -> {(time.perf_counter()-t)*1000:.0f} ms")
