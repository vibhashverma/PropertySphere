"""Pure calculation functions (no I/O). All money uses Decimal; results quantized to cents.

ASSUMPTIONS (also returned in API responses):
- Occupancy = occupied unit-days / available unit-days over [start, end] inclusive; leases are clipped to the period.
  Overlapping leases on one unit are merged so a unit-day is never counted twice.
- Gross yield = annual rent / property value; net yield = (annual rent - annual operating costs) / property value.
- Valuation is an income-approach ESTIMATE: value = NOI / cap rate. It is NOT a professional appraisal.
- Distances use the haversine formula on a spherical Earth (R = 6371.0088 km): ~0.3-0.5% error vs. the WGS84 ellipsoid.
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
EARTH_RADIUS_KM = 6371.0088


def money(x: Decimal) -> Decimal:
    return x.quantize(CENT, rounding=ROUND_HALF_UP)


def pct(num: Decimal, den: Decimal) -> Decimal:
    return Decimal(0) if den == 0 else (num / den * 100).quantize(CENT, rounding=ROUND_HALF_UP)


def occupancy(unit_ids: list[str], leases: list[tuple[str, date, date]], start: date, end: date):
    days = (end - start).days + 1
    by_unit: dict[str, list[tuple[date, date]]] = defaultdict(list)
    for uid, s, e in leases:
        s2, e2 = max(s, start), min(e, end)
        if s2 <= e2:
            by_unit[uid].append((s2, e2))
    per_unit = {}
    for uid in unit_ids:
        occ = 0
        cur_s = cur_e = None
        for s, e in sorted(by_unit.get(uid, [])):  # merge overlaps
            if cur_e is None or s > cur_e:
                if cur_e is not None:
                    occ += (cur_e - cur_s).days + 1
                cur_s, cur_e = s, e
            elif e > cur_e:
                cur_e = e
        if cur_e is not None:
            occ += (cur_e - cur_s).days + 1
        per_unit[uid] = occ
    total_occ = sum(per_unit.values())
    total_avail = days * len(unit_ids)
    return {
        "period_days": days, "occupied_unit_days": total_occ, "available_unit_days": total_avail,
        "occupancy_rate_pct": pct(Decimal(total_occ), Decimal(total_avail)),
        "per_unit": {u: pct(Decimal(d), Decimal(days)) for u, d in per_unit.items()},
    }


def rental_yield(monthly_rent: Decimal, property_value: Decimal, annual_costs: Decimal, vacancy_rate_pct: Decimal):
    annual_rent = monthly_rent * 12 * (1 - vacancy_rate_pct / 100)
    return {
        "effective_annual_rent": money(annual_rent),
        "gross_yield_pct": pct(annual_rent, property_value),
        "net_yield_pct": pct(annual_rent - annual_costs, property_value),
        "net_operating_income": money(annual_rent - annual_costs),
    }


def arrears(items: list[tuple[date, Decimal, Decimal]], as_of: date):
    buckets = {"1-30": Decimal(0), "31-60": Decimal(0), "61-90": Decimal(0), "90+": Decimal(0)}
    total = Decimal(0)
    overdue_count = 0
    for due, amount, paid in items:
        owed = amount - paid
        if due >= as_of or owed <= 0:
            continue
        age = (as_of - due).days
        key = "1-30" if age <= 30 else "31-60" if age <= 60 else "61-90" if age <= 90 else "90+"
        buckets[key] += owed
        total += owed
        overdue_count += 1
    return {"total_arrears": money(total), "overdue_installments": overdue_count, "aging": {k: money(v) for k, v in buckets.items()}}


def maintenance_cost(items: list[tuple[str, str, Decimal]]):
    by_cat: dict[str, Decimal] = defaultdict(Decimal)
    by_unit: dict[str, Decimal] = defaultdict(Decimal)
    total = Decimal(0)
    for unit, cat, cost in items:
        by_cat[cat] += cost
        by_unit[unit] += cost
        total += cost
    n = len(items)
    return {
        "total_cost": money(total), "request_count": n,
        "average_cost": money(total / n) if n else Decimal("0.00"),
        "by_category": {k: money(v) for k, v in sorted(by_cat.items())},
        "by_unit": {k: money(v) for k, v in sorted(by_unit.items())},
    }


def valuation(annual_rent: Decimal, vacancy_pct: Decimal, annual_costs: Decimal, cap_rate_pct: Decimal):
    noi = annual_rent * (1 - vacancy_pct / 100) - annual_costs
    est = noi / (cap_rate_pct / 100) if noi > 0 else Decimal(0)
    return {"net_operating_income": money(noi), "estimated_value": money(est)}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def bbox(lat: float, lng: float, radius_km: float):
    """Cheap pre-filter box that fully contains the search circle (handles poles; antimeridian handled by caller via wrap flag)."""
    dlat = math.degrees(radius_km / EARTH_RADIUS_KM)
    min_lat, max_lat = lat - dlat, lat + dlat
    if min_lat <= -90 or max_lat >= 90:
        return -90.0, 90.0, -180.0, 180.0
    dlng = math.degrees(math.asin(min(1.0, math.sin(radius_km / EARTH_RADIUS_KM) / math.cos(math.radians(lat)))))
    return min_lat, max_lat, lng - dlng, lng + dlng


def lng_in_box(lng: float, lo: float, hi: float) -> bool:
    if hi - lo >= 360:
        return True
    for shift in (-360, 0, 360):  # antimeridian wrap
        if lo <= lng + shift <= hi:
            return True
    return False
