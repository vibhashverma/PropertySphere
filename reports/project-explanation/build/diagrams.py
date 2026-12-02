"""Generates all SVG diagrams for the explanation PDF. ER boxes/FKs come from the real database; the rest mirror the code."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from svg import Svg

OUT = Path(__file__).resolve().parent.parent / "diagrams"
OUT.mkdir(exist_ok=True)


def save(name: str, s: Svg):
    (OUT / f"{name}.svg").write_text(s.render(), encoding="utf-8")


# --------------------------------------------------------------------------------------------- architecture
def architecture():
    s = Svg(940, 560, "PropertySphere architecture")
    s.box("browser", 370, 14, 200, 44, "Browser", color="grey")
    s.box("web", 340, 100, 260, 64, "Next.js web app", ["App Router · TypeScript · TanStack Query", "proxies /api/v1/* (no CORS)"], "blue")
    s.box("api", 340, 228, 260, 84, "Express business API", ["authN/authZ · state machines · transactions", "owns ALL business rules", "OpenAPI + Swagger UI"], "green")
    s.box("fast", 20, 236, 220, 68, "FastAPI analytics", ["stateless · owns no data", "occupancy · yield · arrears", "valuation · geo search"], "purple")
    s.box("sbx", 700, 232, 220, 92, "Integration adapters", ["SANDBOX / simulated:", "payments · e-signature · email", "local-disk documents", "(no map-tile provider)"], "red", dashed=True)
    s.box("pg", 320, 410, 300, 92, "PostgreSQL — system of record", ["25 tables · constraints · GiST exclusion", "jobs queue · audit_logs · webhook_events", "(Redis is NOT used)"], "blue")
    s.box("worker", 700, 420, 220, 76, "Worker process", ["notify · lease sweep · reminders", "reconcile · retry / backoff / dead-letter"], "amber")
    s.arrow("browser", "web", "HTTPS", both=True)
    s.arrow("web", "api", "REST /api/v1 + JWT", both=True)
    s.arrow("api", "fast", "retry-safe calls", both=True, label_dy=-8)
    s.arrow("sbx", "api", "HMAC webhooks", dashed=True, both=True, label_dy=-8)
    s.arrow("api", "pg", "SQL / transactions", both=True, label_dx=52)
    s.arrow("worker", "pg", "claim SKIP LOCKED", both=True)
    s.arrow("api", "worker", "jobs (DB outbox)", dashed=True, label_dx=40)
    s.text(470, 538, "Solid = runtime calls · dashed = asynchronous / simulated. FastAPI never touches the database.", 11, fill="#475569")
    save("architecture", s)


# --------------------------------------------------------------------------------------------- data flow
def dataflow():
    W, H = 1100, 640
    s = Svg(W, H, "Lease activation: browser to database and back")
    lanes = [("Browser", 90), ("Next.js", 320), ("Express API", 570), ("PostgreSQL", 830), ("Worker", 1020)]
    for name, x in lanes:
        s.box(f"l{x}", x - 55, 10, 110, 30, name, color="grey", title_size=12)
        s.line(x, 40, x, H - 10, "#94a3b8", dashed=True)
    steps = [
        (90, 320, "1  POST /api/v1/leases/{id}/activate  + Bearer JWT", 80),
        (320, 570, "2  rewrite → Express (x-request-id assigned)", 108),
        (570, 830, "3  authenticate: SELECT users (active? role?)", 136),
        (570, 830, "4  requireManage: property ownership / assignment", 164),
        (570, 830, "5  BEGIN; SELECT unit FOR UPDATE; SELECT lease FOR UPDATE", 192),
        (570, 570, "6  checks: signed · approved · not ended · no overlap", 226),
        (570, 830, "7  UPDATE lease→active; INSERT rent_schedules, deposit", 258),
        (570, 830, "8  reject overlapping applications; INSERT jobs (notify) — outbox", 288),
        (570, 830, "9  COMMIT  (GiST exclusion constraint = final guard)", 318),
        (570, 320, "10  201 {lease, replay:false}", 352),
        (320, 90, "11  JSON → UI toast + refetch", 380),
        (1020, 830, "12  later: claim job (SKIP LOCKED) → INSERT notification", 440),
        (900, 900, "13  sandbox email adapter → mark delivered (retry on failure)", 474),
        (90, 320, "14  tenant opens Alerts → GET /notifications", 520),
    ]
    for x1, x2, label, y in steps:
        if x1 == x2:
            s.raw(f'<rect x="{x1 - 200}" y="{y - 14}" width="400" height="20" rx="4" fill="#fef3c7" stroke="#b45309"/>')
            s.text(x1, y, label, 10.5)
            continue
        s.line(x1, y, x2, y, "#1d4ed8" if x2 > x1 else "#15803d", arrow=True)
        s.text((x1 + x2) / 2, y - 6, label, 10.5)
    s.raw(f'<rect x="140" y="584" width="{W - 280}" height="22" fill="white"/>')
    s.text(W / 2, 600, "On any failed check the transaction rolls back, nothing is written, and the rejection is audited (lease.activation_rejected).", 11, fill="#475569")
    save("dataflow", s)


# --------------------------------------------------------------------------------------------- ER (from the real database)
def er():
    env = os.environ.copy()
    env["PGPASSWORD"] = env.get("PGPASSWORD", "ps_dev_pw_change_me")
    q = """select json_agg(json_build_object('t', c.relname, 'ref', r.relname)) from pg_constraint k
           join pg_class c on c.oid=k.conrelid join pg_class r on r.oid=k.confrelid join pg_namespace n on n.oid=c.relnamespace
           where k.contype='f' and n.nspname='public'"""
    out = subprocess.run(["psql", "-U", "propertysphere", "-h", "localhost", "-d", "propertysphere", "-Atc", q], capture_output=True, text=True, env=env, check=True).stdout.strip()
    fks = {(d["t"], d["ref"]) for d in json.loads(out)}
    cw, ch, gx, gy = 196, 96, 36, 40
    grid = {
        "users": (0, 1, ["id PK", "email (unique, lower)", "role", "active"]),
        "refresh_tokens": (0, 0, ["id PK", "user_id FK", "token_hash", "revoked_at"]),
        "notifications": (0, 2, ["id PK", "user_id FK", "dedupe_key (unique)", "email_status"]),
        "properties": (1, 1, ["id PK", "owner_id FK", "city · lat/lng", "status"]),
        "property_brokers": (1, 0, ["property_id FK", "broker_id FK"]),
        "property_facility_managers": (2, 0, ["property_id FK", "manager_id FK"]),
        "units": (2, 1, ["id PK", "property_id FK", "unit_number (unique/prop)", "amenities[]"]),
        "listings": (3, 1, ["id PK", "unit_id FK", "monthly_rent · status", "1 published / unit"]),
        "inquiries": (4, 0, ["id PK", "listing_id FK", "tenant_id FK?"]),
        "visits": (3, 0, ["id PK", "listing_id FK", "tenant_id FK", "open-visit unique"]),
        "applications": (2, 2, ["id PK", "unit_id · applicant_id FK", "status · idempotency_key", "1 open / applicant+unit"]),
        "leases": (3, 2, ["id PK", "unit_id · tenant_id FK", "application_id FK (unique)", "EXCLUDE overlap WHERE active"]),
        "lease_history": (4, 2, ["lease_id FK", "from → to · reason", "actor_id · at"]),
        "rent_schedules": (3, 3, ["id PK", "lease_id FK", "due_date · amount", "paid_amount · status"]),
        "payments": (2, 3, ["id PK", "lease_id · schedule_id FK", "applied_amount", "idempotency_key"]),
        "deposits": (4, 3, ["lease_id FK (unique)", "amount · status"]),
        "maintenance_requests": (1, 3, ["id PK", "unit_id · tenant_id FK", "status · assigned_to", "cost · resolution"]),
        "documents": (0, 3, ["id PK", "uploader_id FK", "entity_type + entity_id", "storage_key"]),
        "jobs": (4, 4, ["id PK", "type · status", "attempts · run_at", "dedupe_key (unique)"]),
        "audit_logs": (2, 4, ["id PK", "actor_id · action", "entity · request_id", "detail jsonb"]),
        "webhook_events": (3, 4, ["provider+event_id PK", "payload jsonb"]),
    }
    s = Svg(5 * (cw + gx) + 20, 5 * (ch + gy) + 40, "Entity relationship diagram")
    for name, (c, r, cols) in grid.items():
        x, y = 14 + c * (cw + gx), 14 + r * (ch + gy)
        color = "amber" if name in ("jobs", "audit_logs", "webhook_events", "notifications") else "green" if name in ("leases", "applications", "rent_schedules", "payments", "deposits") else "blue"
        s.box(name, x, y, cw, ch, name, cols, color, title_size=12.5)
    drawn = 0
    for (t, ref) in sorted(fks):
        if t in grid and ref in grid and t != ref and ref != "users":  # references to users (created_by, tenant, applicant...) are listed in the boxes, not drawn
            s.arrow(t, ref, color="#64748b", bend=14 if (hash((t, ref)) % 2) else -14, width=1.1)
            drawn += 1
    s.text(s.w / 2, s.h - 12, f"{len(grid)} of the 25 domain tables shown; {drawn} foreign keys drawn from pg_constraint (references to users are listed in the boxes). Green = rental lifecycle, amber = platform support.", 11, fill="#475569")
    save("er", s)


# --------------------------------------------------------------------------------------------- state machines
def fsm(name, title, nodes, edges, w, h, note="", nw=140):
    s = Svg(w, h, title)
    for key, (x, y, label, color) in nodes.items():
        s.box(key, x, y, nw, 38, label, color=color, title_size=12)
    for a, b, label, kw in edges:
        s.arrow(a, b, label, **kw)
    if note:
        s.text(w / 2, h - 10, note, 10.5, fill="#475569")
    save(name, s)


GREY = {"color": "#94a3b8"}


def state_machines():
    fsm("fsm_application", "Application states", {
        "submitted": (20, 90, "submitted", "blue"), "under_review": (290, 90, "under_review", "amber"), "approved": (580, 20, "approved", "green"),
        "rejected": (580, 160, "rejected", "red"), "withdrawn": (290, 230, "withdrawn", "grey")},
        [("submitted", "under_review", "start review", {}), ("under_review", "approved", "approve", {"label_dy": -8}), ("under_review", "rejected", "reject + reason", {"label_dy": 14}),
         ("submitted", "withdrawn", "", {"bend": 20, **GREY}), ("under_review", "withdrawn", "", GREY), ("approved", "withdrawn", "", {"bend": -50, **GREY}),
         ("approved", "rejected", "auto-reject: unit leased", {"dashed": True, "color": "#b91c1c", "label_dx": 105, "label_dy": 0})],
        860, 300, "Approval alone never creates a tenancy: a lease must still be prepared, signed and activated.")
    fsm("fsm_lease", "Lease states", {
        "draft": (20, 60, "draft", "blue"), "pending": (280, 60, "pending_signature", "amber"), "active": (560, 60, "active", "green"),
        "expired": (820, 10, "expired", "grey"), "terminated": (820, 110, "terminated", "red")},
        [("draft", "pending", "send for signature", {"label_dy": -8}), ("pending", "active", "activate", {"label_dy": -8}), ("active", "expired", "end date passes", {"label_dy": -6}),
         ("active", "terminated", "terminate", {"label_dy": 12}), ("draft", "terminated", "terminate", {"bend": 45, "label_dy": 10, **GREY}), ("pending", "terminated", "", {"bend": 30, **GREY})],
        980, 190, "Activation needs: signed contract + approved application + term not ended + no overlapping active lease (row locks + DB exclusion constraint).")
    fsm("fsm_signature", "E-signature request states (sandbox)", {
        "sent": (60, 50, "sent", "amber"), "signed": (400, 10, "signed", "green"), "declined": (400, 100, "declined", "red")},
        [("sent", "signed", "provider event", {"label_dy": -8}), ("sent", "declined", "provider event", {"label_dy": 12}), ("declined", "sent", "re-send = new attempt", {"dashed": True, "color": "#1d4ed8", "bend": 55, "label_dx": -10})],
        640, 190, "Events are accepted only while the request is sent; a late event cannot overturn a decline.")
    fsm("fsm_payment", "Payment states", {
        "pending": (20, 110, "pending", "amber"), "succeeded": (400, 10, "succeeded", "green"), "expired": (400, 110, "failed: expired", "red"),
        "pf": (400, 210, "failed: provider/mismatch", "red")},
        [("pending", "succeeded", "webhook ok + amount matches", {"label_dy": -10, "label_dx": -20}), ("pending", "expired", "reconciler TTL", {"label_dy": -8}), ("pending", "pf", "provider failed / wrong amount", {"label_dy": 22, "label_dx": -10}),
         ("expired", "succeeded", "late settlement (audited)", {"dashed": True, "color": "#15803d", "bend": -60, "label_dx": 105, "label_dy": 0})],
        760, 280, "Credit is clamped to what is still owed; any excess is audited as payment.overpayment.", nw=170)
    fsm("fsm_maintenance", "Maintenance states", {
        "open": (10, 60, "open", "blue"), "assigned": (200, 60, "assigned", "amber"), "in_progress": (390, 60, "in_progress", "amber"),
        "resolved": (580, 60, "resolved", "green"), "closed": (770, 60, "closed", "grey")},
        [("open", "assigned", "assign to FM", {"label_dy": -8}), ("assigned", "in_progress", "start", {"label_dy": -8}), ("in_progress", "resolved", "resolve (+cost)", {"label_dy": -8}),
         ("resolved", "closed", "close", {"label_dy": -8}), ("resolved", "in_progress", "re-open work", {"bend": 50, "label_dy": 24, **GREY})],
        940, 170, "Only the assigned facility manager (or a property manager) advances work; the tenant may close a resolved request.", nw=130)
    fsm("fsm_job", "Background job states", {
        "queued": (20, 110, "queued", "blue"), "running": (320, 110, "running", "amber"), "succeeded": (640, 20, "succeeded", "green"), "dead": (640, 200, "dead", "red")},
        [("queued", "running", "claim (SKIP LOCKED)", {"label_dy": 16}), ("running", "succeeded", "ok", {"label_dy": -6}), ("running", "dead", "attempts exhausted", {"label_dy": 14, "label_dx": 20}),
         ("running", "queued", "fail: backoff / stale-lock recovery", {"bend": -60, "label_dy": -4}), ("dead", "queued", "admin retry", {"dashed": True, "color": "#1d4ed8", "bend": -70, "label_dx": 0, "label_dy": 0})],
        860, 300, "Enqueue is idempotent (dedupe_key) and happens in the same transaction as the business change.")


# --------------------------------------------------------------------------------------------- topology
def topology():
    s = Svg(940, 380, "Docker Compose topology (written, not yet run)")
    s.box("net", 10, 10, 920, 360, "", color="white", dashed=True)
    s.box("internet", 20, 150, 110, 50, "Internet", color="grey")
    s.box("caddy", 170, 140, 130, 70, "Caddy", ["HTTPS · HSTS", "(prod overlay)"], "amber")
    s.box("web", 340, 140, 130, 70, "web", ["Next standalone", "non-root"], "blue")
    s.box("api", 510, 70, 130, 70, "api", ["Express · /ready", "read-only fs"], "green")
    s.box("worker", 510, 230, 130, 70, "worker", ["jobs · /ready", "read-only fs"], "amber")
    s.box("analytics", 690, 70, 130, 70, "analytics", ["FastAPI", "stateless"], "purple")
    s.box("pg", 690, 230, 130, 70, "postgres 18", ["volume: pgdata", "NO published port"], "blue")
    s.box("vol", 850, 70, 70, 70, "storage", ["volume"], "grey")
    s.arrow("internet", "caddy", ":80/:443"); s.arrow("caddy", "web", "")
    s.arrow("web", "api", "/api/v1"); s.arrow("api", "analytics", ""); s.arrow("api", "pg", ""); s.arrow("worker", "pg", ""); s.arrow("api", "vol", "")
    s.text(560, 345, "frontend network: caddy · web · api      backend network (internal: true): api · worker · analytics · postgres", 11, fill="#475569")
    s.text(470, 30, "Validated statically (hadolint, compose-spec schema). Never built or run: Docker is not installed on the dev machine.", 11, fill="#b91c1c")
    save("topology", s)


if __name__ == "__main__":
    architecture(); dataflow(); er(); state_machines(); topology()
    print("diagrams:", sorted(p.name for p in OUT.glob("*.svg")))
