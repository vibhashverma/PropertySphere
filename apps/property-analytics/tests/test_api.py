from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from app import calc
from app.main import app

c = TestClient(app, raise_server_exceptions=False)


# ---- correctness (known values) ----
def test_haversine_known_distances():
    # London -> Paris ≈ 343.5 km; one degree of latitude ≈ 111.19 km
    assert calc.haversine_km(51.5074, -0.1278, 48.8566, 2.3522) == pytest.approx(343.5, rel=0.005)
    assert calc.haversine_km(0, 0, 1, 0) == pytest.approx(111.19, rel=0.001)
    assert calc.haversine_km(10, 20, 10, 20) == 0
    assert calc.haversine_km(0, 179.9, 0, -179.9) == pytest.approx(22.24, rel=0.01)  # across antimeridian


def test_occupancy_merges_overlap_and_clips():
    r = c.post("/v1/analytics/occupancy", json={
        "unit_ids": ["a", "b"], "period_start": "2027-01-01", "period_end": "2027-01-10",
        "leases": [{"unit_id": "a", "start_date": "2026-12-01", "end_date": "2027-01-05"},
                   {"unit_id": "a", "start_date": "2027-01-03", "end_date": "2027-01-07"},  # overlaps -> merged
                   {"unit_id": "zzz", "start_date": "2027-01-01", "end_date": "2027-01-10"}]})  # unknown unit ignored
    j = r.json()
    assert r.status_code == 200
    assert j["occupied_unit_days"] == 7 and j["available_unit_days"] == 20
    assert j["occupancy_rate_pct"] == "35.00" and j["per_unit"]["a"] == "70.00" and j["per_unit"]["b"] == "0.00"


def test_rental_yield_decimal_exact():
    r = c.post("/v1/analytics/rental-yield", json={"monthly_rent": "1500.00", "property_value": "300000", "annual_operating_costs": "3600", "vacancy_rate_pct": "5"})
    j = r.json()
    assert j["effective_annual_rent"] == "17100.00" and j["gross_yield_pct"] == "5.70"
    assert j["net_operating_income"] == "13500.00" and j["net_yield_pct"] == "4.50"


def test_arrears_aging():
    r = c.post("/v1/analytics/arrears", json={"as_of": "2027-06-01", "installments": [
        {"due_date": "2027-05-15", "amount": "1000", "paid_amount": "400"},   # 17d -> 600
        {"due_date": "2027-03-01", "amount": "1000"},                         # 92d -> 90+
        {"due_date": "2027-06-01", "amount": "1000"},                         # not yet overdue
        {"due_date": "2027-02-01", "amount": "1000", "paid_amount": "1000"}]})  # paid
    j = r.json()
    assert j["total_arrears"] == "1600.00" and j["overdue_installments"] == 2
    assert j["aging"]["1-30"] == "600.00" and j["aging"]["90+"] == "1000.00"


def test_maintenance_cost_totals():
    r = c.post("/v1/analytics/maintenance-cost", json={"requests": [
        {"unit_id": "u1", "category": "plumbing", "cost": "45.50"}, {"unit_id": "u1", "category": "hvac", "cost": "200"}, {"unit_id": "u2", "category": "plumbing", "cost": "10.25"}]})
    j = r.json()
    assert j["total_cost"] == "255.75" and j["by_category"]["plumbing"] == "55.75" and j["average_cost"] == "85.25"
    assert c.post("/v1/analytics/maintenance-cost", json={"requests": []}).json()["average_cost"] == "0.00"


def test_valuation_is_labelled_estimate():
    j = c.post("/v1/analytics/valuation-estimate", json={"monthly_rent": "2000", "annual_operating_costs": "4800", "vacancy_rate_pct": "5", "cap_rate_pct": "6"}).json()
    assert j["net_operating_income"] == "18000.00" and j["estimated_value"] == "300000.00"
    assert "ESTIMATE" in j["disclaimer"] and "Not a professional" in j["disclaimer"]
    assert c.post("/v1/analytics/valuation-estimate", json={"monthly_rent": "100", "annual_operating_costs": "99999"}).json()["estimated_value"] == "0.00"


# ---- geospatial ----
PTS = [{"id": "near", "lat": 30.27, "lng": -97.74, "monthly_rent": "1000", "bedrooms": 2},
       {"id": "mid", "lat": 30.35, "lng": -97.70, "monthly_rent": "2000", "bedrooms": 3},
       {"id": "far", "lat": 40.71, "lng": -74.0, "monthly_rent": "3000", "bedrooms": 1}]


def test_nearby_radius_sort_and_filters():
    j = c.post("/v1/geo/nearby", json={"lat": 30.26, "lng": -97.74, "radius_km": 20, "points": PTS}).json()
    assert [r["id"] for r in j["results"]] == ["near", "mid"]
    assert j["results"][0]["distance_km"] == pytest.approx(1.1, abs=0.2)
    j = c.post("/v1/geo/nearby", json={"lat": 30.26, "lng": -97.74, "radius_km": 20, "points": PTS, "min_rent": "1500"}).json()
    assert [r["id"] for r in j["results"]] == ["mid"]
    j = c.post("/v1/geo/nearby", json={"lat": 30.26, "lng": -97.74, "radius_km": 20, "points": PTS, "limit": 1}).json()
    assert j["total_matches"] == 2 and len(j["results"]) == 1


def test_nearby_antimeridian_and_pole():
    pts = [{"id": "w", "lat": 0, "lng": -179.95}, {"id": "e", "lat": 0, "lng": 179.95}]
    j = c.post("/v1/geo/nearby", json={"lat": 0, "lng": 179.99, "radius_km": 20, "points": pts}).json()
    assert {r["id"] for r in j["results"]} == {"w", "e"}
    j = c.post("/v1/geo/nearby", json={"lat": 89.9, "lng": 0, "radius_km": 50, "points": [{"id": "p", "lat": 89.9, "lng": 180}]}).json()
    assert [r["id"] for r in j["results"]] == ["p"]


def test_nearby_matches_bruteforce():
    import random
    rnd = random.Random(1)
    pts = [{"id": str(i), "lat": rnd.uniform(0, 20), "lng": ((rnd.uniform(160, 200) + 180) % 360) - 180} for i in range(3000)]
    j = c.post("/v1/geo/nearby", json={"lat": 10, "lng": 180, "radius_km": 450, "points": pts, "limit": 500}).json()
    brute = {p["id"] for p in pts if calc.haversine_km(10, 180, p["lat"], p["lng"]) <= 450}
    assert len(brute) > 50
    assert {r["id"] for r in j["results"]} == brute  # prefilter must never drop a true match


def test_distance_and_area_stats():
    assert c.post("/v1/geo/distance", json={"from_lat": 0, "from_lng": 0, "to_lat": 1, "to_lng": 0}).json()["distance_km"] == pytest.approx(111.195, abs=0.01)
    j = c.post("/v1/geo/area-stats", json={"points": PTS, "cell_degrees": 0.5}).json()
    assert sum(x["count"] for x in j["cells"]) == 3
    austin = max(j["cells"], key=lambda x: x["count"])
    assert austin["count"] == 2 and austin["avg_rent"] == "1500.00"


# ---- validation / failure paths ----
@pytest.mark.parametrize("path,body", [
    ("/v1/geo/nearby", {"lat": 91, "lng": 0, "radius_km": 5, "points": []}),
    ("/v1/geo/nearby", {"lat": 0, "lng": 0, "radius_km": -1, "points": []}),
    ("/v1/geo/nearby", {"lat": 0, "lng": 0, "radius_km": 5, "points": [{"id": "x", "lat": 0, "lng": 181}]}),
    ("/v1/analytics/rental-yield", {"monthly_rent": "-5", "property_value": "100"}),
    ("/v1/analytics/rental-yield", {"monthly_rent": "5", "property_value": "0"}),
    ("/v1/analytics/occupancy", {"unit_ids": ["a"], "leases": [], "period_start": "2027-02-01", "period_end": "2027-01-01"}),
    ("/v1/analytics/occupancy", {"unit_ids": ["a", "a"], "leases": [], "period_start": "2027-01-01", "period_end": "2027-01-02"}),
    ("/v1/analytics/arrears", {"as_of": "not-a-date", "installments": []}),
    ("/v1/analytics/valuation-estimate", {"monthly_rent": "1", "cap_rate_pct": "0"}),
])
def test_invalid_input_returns_safe_422(path, body):
    r = c.post(path, json=body)
    assert r.status_code == 422
    e = r.json()["error"]
    assert e["code"] == "validation_error" and "Traceback" not in r.text


def test_malformed_json_and_health_and_request_id():
    assert c.post("/v1/geo/distance", content="{bad", headers={"content-type": "application/json"}).status_code == 422
    r = c.get("/health", headers={"x-request-id": "abc"})
    assert r.json() == {"status": "ok"} and r.headers["x-request-id"] == "abc"
    assert c.get("/ready").status_code == 200
