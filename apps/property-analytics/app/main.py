"""PropertySphere analytics + geospatial service (stateless).

Boundary: this service OWNS no data. The Express API (system of record) sends the records to analyse;
results are computed and returned. Nothing is persisted here, so there is no duplicated business data.
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import date
from decimal import Decimal
from functools import wraps
from typing import Annotated

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from . import calc

log = logging.getLogger("analytics")
app = FastAPI(title="PropertySphere Analytics & Geospatial", version="1.0.0")

def _plain(x):
    if isinstance(x, Decimal):
        return str(x)  # money stays an exact string on the wire, never a float
    if isinstance(x, dict):
        return {k: _plain(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_plain(v) for v in x]
    return x


def exact(fn):
    @wraps(fn)
    def inner(*a, **k):
        return JSONResponse(_plain(fn(*a, **k)))
    return inner


Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
Pct = Annotated[Decimal, Field(ge=0, le=100)]
Lat = Annotated[float, Field(ge=-90, le=90)]
Lng = Annotated[float, Field(ge=-180, le=180)]
MAX_ITEMS = 50_000


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    t = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    log.info('{"rid":"%s","path":"%s","status":%d,"ms":%.1f}', rid, request.url.path, response.status_code, (time.perf_counter() - t) * 1000)
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"error": {"code": "validation_error", "message": "Invalid input", "details": details}})


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.exception("unhandled")  # details stay in logs, never in the response
    return JSONResponse(status_code=500, content={"error": {"code": "internal", "message": "Internal server error"}})


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    return {"status": "ready"}  # stateless: no dependencies to check


# ---------------------------------------------------------------- analytics
class LeaseSpan(BaseModel):
    unit_id: str = Field(min_length=1, max_length=64)
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def _order(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date must not be before start_date")
        return self


class OccupancyIn(BaseModel):
    unit_ids: list[str] = Field(min_length=1, max_length=MAX_ITEMS)
    leases: list[LeaseSpan] = Field(max_length=MAX_ITEMS)
    period_start: date
    period_end: date

    @model_validator(mode="after")
    def _check(self):
        if self.period_end < self.period_start:
            raise ValueError("period_end must not be before period_start")
        if len(set(self.unit_ids)) != len(self.unit_ids):
            raise ValueError("unit_ids must be unique")
        return self


@app.post("/v1/analytics/occupancy")
@exact
def occupancy(b: OccupancyIn):
    known = set(b.unit_ids)
    leases = [(l.unit_id, l.start_date, l.end_date) for l in b.leases if l.unit_id in known]
    return {"assumptions": "Leases clipped to period; overlapping leases on one unit merged; inclusive day counts.",
            **calc.occupancy(b.unit_ids, leases, b.period_start, b.period_end)}


class YieldIn(BaseModel):
    monthly_rent: Money
    property_value: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]
    annual_operating_costs: Money = Decimal(0)
    vacancy_rate_pct: Pct = Decimal(0)


@app.post("/v1/analytics/rental-yield")
@exact
def rental_yield(b: YieldIn):
    return {"assumptions": "effective annual rent = monthly_rent x 12 x (1 - vacancy). Gross = rent/value; net deducts operating costs.",
            **calc.rental_yield(b.monthly_rent, b.property_value, b.annual_operating_costs, b.vacancy_rate_pct)}


class Installment(BaseModel):
    due_date: date
    amount: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]
    paid_amount: Money = Decimal(0)


class ArrearsIn(BaseModel):
    as_of: date
    installments: list[Installment] = Field(max_length=MAX_ITEMS)


@app.post("/v1/analytics/arrears")
@exact
def arrears(b: ArrearsIn):
    return {"assumptions": "An installment is in arrears when due_date < as_of and paid < amount. Aging by days past due.",
            **calc.arrears([(i.due_date, i.amount, i.paid_amount) for i in b.installments], b.as_of)}


class MaintItem(BaseModel):
    unit_id: str = Field(min_length=1, max_length=64)
    category: str = Field(min_length=1, max_length=60)
    cost: Money


class MaintIn(BaseModel):
    requests: list[MaintItem] = Field(max_length=MAX_ITEMS)


@app.post("/v1/analytics/maintenance-cost")
@exact
def maintenance_cost(b: MaintIn):
    return {"assumptions": "Only requests with a recorded cost should be sent (resolved work orders).",
            **calc.maintenance_cost([(r.unit_id, r.category, r.cost) for r in b.requests])}


class ValuationIn(BaseModel):
    monthly_rent: Money
    annual_operating_costs: Money = Decimal(0)
    vacancy_rate_pct: Pct = Decimal(5)
    cap_rate_pct: Annotated[Decimal, Field(gt=0, le=30)] = Decimal(6)


@app.post("/v1/analytics/valuation-estimate")
@exact
def valuation(b: ValuationIn):
    return {"disclaimer": "ESTIMATE ONLY based on the stated assumptions (income approach: NOI / cap rate). Not a professional valuation or appraisal.",
            "assumptions": {"vacancy_rate_pct": b.vacancy_rate_pct, "cap_rate_pct": b.cap_rate_pct},
            **calc.valuation(b.monthly_rent * 12, b.vacancy_rate_pct, b.annual_operating_costs, b.cap_rate_pct)}


# ---------------------------------------------------------------- geospatial
class Point(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    lat: Lat
    lng: Lng
    monthly_rent: Money | None = None
    bedrooms: int | None = Field(default=None, ge=0, le=50)
    property_type: str | None = Field(default=None, max_length=40)


class NearbyIn(BaseModel):
    lat: Lat
    lng: Lng
    radius_km: Annotated[float, Field(gt=0, le=500)]
    points: list[Point] = Field(max_length=MAX_ITEMS)
    min_rent: Money | None = None
    max_rent: Money | None = None
    min_bedrooms: int | None = Field(default=None, ge=0)
    property_type: str | None = None
    limit: int = Field(default=50, ge=1, le=500)


@app.post("/v1/geo/nearby")
@exact
def nearby(b: NearbyIn):
    min_lat, max_lat, lo, hi = calc.bbox(b.lat, b.lng, b.radius_km)
    out = []
    for p in b.points:
        if not (min_lat <= p.lat <= max_lat and calc.lng_in_box(p.lng, lo, hi)):
            continue  # bounding-box prefilter avoids trig for most points
        if b.min_rent is not None and (p.monthly_rent is None or p.monthly_rent < b.min_rent):
            continue
        if b.max_rent is not None and (p.monthly_rent is None or p.monthly_rent > b.max_rent):
            continue
        if b.min_bedrooms is not None and (p.bedrooms is None or p.bedrooms < b.min_bedrooms):
            continue
        if b.property_type and p.property_type != b.property_type:
            continue
        d = calc.haversine_km(b.lat, b.lng, p.lat, p.lng)
        if d <= b.radius_km:
            out.append({"id": p.id, "distance_km": round(d, 3), "lat": p.lat, "lng": p.lng})
    out.sort(key=lambda r: (r["distance_km"], r["id"]))
    return {"method": "haversine (spherical approximation, ~0.5% error) with bounding-box prefilter",
            "total_matches": len(out), "results": out[: b.limit]}


class DistanceIn(BaseModel):
    from_lat: Lat
    from_lng: Lng
    to_lat: Lat
    to_lng: Lng


@app.post("/v1/geo/distance")
def distance(b: DistanceIn):
    d = calc.haversine_km(b.from_lat, b.from_lng, b.to_lat, b.to_lng)
    return {"distance_km": round(d, 3), "method": "haversine (spherical approximation)"}


class AreaIn(BaseModel):
    points: list[Point] = Field(min_length=1, max_length=MAX_ITEMS)
    cell_degrees: Annotated[float, Field(gt=0, le=10)] = 0.05  # ~5.5 km at the equator


@app.post("/v1/geo/area-stats")
@exact
def area_stats(b: AreaIn):
    cells: dict[tuple[int, int], list[Point]] = {}
    for p in b.points:
        cells.setdefault((int(p.lat // b.cell_degrees), int(p.lng // b.cell_degrees)), []).append(p)
    out = []
    for (r, c), pts in sorted(cells.items()):
        rents = [p.monthly_rent for p in pts if p.monthly_rent is not None]
        out.append({
            "cell": {"south": round(r * b.cell_degrees, 6), "west": round(c * b.cell_degrees, 6), "size_degrees": b.cell_degrees},
            "count": len(pts),
            "centroid": {"lat": round(sum(p.lat for p in pts) / len(pts), 6), "lng": round(sum(p.lng for p in pts) / len(pts), 6)},
            "avg_rent": calc.money(sum(rents, Decimal(0)) / len(rents)) if rents else None,
            "min_rent": min(rents) if rents else None, "max_rent": max(rents) if rents else None,
        })
    return {"method": "fixed lat/lng grid cells (approximation; cell area shrinks away from the equator)", "cells": out}
