# property-analytics (Assessments 05 & 06)

Stateless FastAPI service. **Owns no data**: the Express API (system of record) sends records, this service computes and returns results.
Money = `Decimal`, returned as exact strings. OpenAPI/Swagger at `/docs`, `/openapi.json`.

## Run (Windows, no Docker)
```
cd apps/property-analytics
python -m venv .venv && .venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn app.main:app --port 8000
.venv\Scripts\python -m pytest          # 20 tests
.venv\Scripts\python benchmark.py       # correctness + performance benchmark
```

## Endpoints
| Method | Path | Purpose |
|---|---|---|
| POST | /v1/analytics/occupancy | occupied / available unit-days, per-unit % (overlaps merged, leases clipped) |
| POST | /v1/analytics/rental-yield | gross & net yield, NOI |
| POST | /v1/analytics/arrears | total arrears + aging buckets |
| POST | /v1/analytics/maintenance-cost | totals by category and unit |
| POST | /v1/analytics/valuation-estimate | income-approach **estimate** (NOI / cap rate), not an appraisal |
| POST | /v1/geo/nearby | radius search + rent/bedroom/type filters, sorted by distance |
| POST | /v1/geo/distance | point-to-point distance |
| POST | /v1/geo/area-stats | grid-cell counts, centroid, avg/min/max rent |
| GET | /health, /ready | probes |

Sample I/O: `evidence/assessment-05-analytics/`, `evidence/assessment-06-geospatial/`.

## Design decisions
- **Geospatial approach: documented approximation, not PostGIS.** Haversine on a spherical Earth (R=6371.0088 km), ~0.3–0.5% error vs. the WGS84 ellipsoid; fine for rental search, not for surveying. A bounding-box prefilter (handles poles and antimeridian) cuts trig work; a test proves it never drops a true match.
- Area analytics use fixed lat/lng grid cells (cell area shrinks away from the equator).
- Validation: Pydantic bounds (lat/lng, positive radius ≤ 500 km, money ≥ 0 with 2 dp, ≤ 50,000 items) → uniform 422 `{error:{code,message,details}}`; unhandled errors return a generic 500 (details only in logs).
- Valuation is explicitly labelled an estimate in every response.

## Benchmark (measured on the dev machine, see evidence/…/benchmark.txt)
100k points, 300 km radius: brute force 205 ms vs prefilter 20 ms (≈10×), identical result sets. Occupancy 500 units/50k leases: 38 ms.

## How Express uses it
`apps/property-api/src/modules/analytics.ts` authorizes the caller (owner / assigned broker / admin; facility managers and tenants get 404), reads the authoritative rows from PostgreSQL, and POSTs them here via `src/lib/analyticsClient.ts` (3 s timeout, 2 retries with backoff on network/5xx — safe because every call is a pure computation; 4xx is never retried; failures become a generic 503). Set `ANALYTICS_URL` (default `http://localhost:8000`).
