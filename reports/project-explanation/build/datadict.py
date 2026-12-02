"""Builds the data dictionary from the live database schema (so it cannot drift from the migrations)."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "generated"
OUT.mkdir(exist_ok=True)

PURPOSE = {
    "users": "Accounts. One role per user (owner, broker, tenant, facility_manager, admin); `active` allows immediate revocation.",
    "refresh_tokens": "Hashed rotating refresh tokens (revoked on use; reuse revokes all sessions).",
    "properties": "A building/site owned by one owner; optional coordinates for location search.",
    "property_brokers": "Which brokers are assigned to which property (authorization scope).",
    "property_facility_managers": "Which facility managers operate which property (authorization scope).",
    "units": "Rentable unit inside a property.",
    "listings": "Marketing record for a unit; at most one `published` listing per unit.",
    "listing_history": "Status/price history of listings.",
    "inquiries": "Questions about a listing (anonymous or tenant).",
    "visits": "Site-visit requests; identical open requests are unique.",
    "applications": "Rental applications; one open application per applicant per unit; idempotency key for retries.",
    "application_history": "Every application state change with actor and reason.",
    "leases": "Lease contract; `EXCLUDE` constraint forbids overlapping ACTIVE leases on a unit.",
    "lease_history": "Every lease state change with actor and reason.",
    "rent_schedules": "Monthly installments generated at activation.",
    "deposits": "Security deposit record per lease.",
    "payments": "Payment attempts (sandbox provider); idempotency key; `applied_amount` is what was actually credited.",
    "webhook_events": "Processed provider callbacks (de-duplication by provider + event id).",
    "maintenance_requests": "Tenant maintenance requests with assignment, cost and resolution.",
    "maintenance_history": "Maintenance status changes.",
    "documents": "Document metadata (polymorphic owner: application / lease / maintenance); bytes live in storage.",
    "audit_logs": "Append-only record of important actions with actor and request id.",
    "idempotency_keys": "Reserved generic idempotency store (payments and applications use their own unique keys).",
    "jobs": "PostgreSQL-backed job queue (retry, backoff, dead-letter).",
    "notifications": "In-app notifications created by the worker (de-duplicated).",
    "schema_migrations": "Applied migration files.",
}


def psql(q: str) -> str:
    env = os.environ.copy()
    env["PGPASSWORD"] = env.get("PGPASSWORD", "ps_dev_pw_change_me")
    return subprocess.run(["psql", "-U", "propertysphere", "-h", "localhost", "-d", "propertysphere", "-Atc", q], capture_output=True, text=True, env=env, check=True).stdout.strip()


def main():
    cols = json.loads(psql("""select json_agg(x) from (select c.table_name t, c.column_name n,
        case when c.data_type='USER-DEFINED' then c.udt_name when c.data_type='ARRAY' then replace(c.udt_name,'_','')||'[]' else c.data_type end ty,
        c.is_nullable nul, c.column_default def from information_schema.columns c join information_schema.tables t using(table_schema,table_name)
        where c.table_schema='public' and t.table_type='BASE TABLE' order by c.table_name, c.ordinal_position) x"""))
    cons = json.loads(psql("""select json_agg(x) from (select c.relname t, k.conname n, k.contype ty, pg_get_constraintdef(k.oid) d from pg_constraint k
        join pg_class c on c.oid=k.conrelid join pg_namespace s on s.oid=c.relnamespace where s.nspname='public' order by c.relname, k.contype, k.conname) x"""))
    idx = json.loads(psql("""select json_agg(x) from (select tablename t, indexname n, indexdef d from pg_indexes where schemaname='public'
        and indexname not in (select conname from pg_constraint) order by tablename, indexname) x"""))
    tables = sorted({c["t"] for c in cols})
    fk_cols: dict[tuple[str, str], str] = {}
    pk: set[tuple[str, str]] = set()
    for k in cons:
        d = k["d"]
        if k["ty"] == "f":
            col = d.split("(")[1].split(")")[0]
            ref = d.split("REFERENCES ")[1].split("(")[0]
            fk_cols[(k["t"], col)] = ref
        if k["ty"] == "p":
            for col in d.split("(")[1].split(")")[0].split(", "):
                pk.add((k["t"], col))
    md = []
    for t in tables:
        md.append(f"#### `{t}`\n\n{PURPOSE.get(t, '')}\n")
        md.append("| Column | Type | Null | Notes |\n|---|---|---|---|")
        for c in [x for x in cols if x["t"] == t]:
            notes = []
            if (t, c["n"]) in pk:
                notes.append("PK")
            if (t, c["n"]) in fk_cols:
                notes.append(f"FK → {fk_cols[(t, c['n'])]}")
            if c["def"]:
                notes.append("auto-increment" if str(c["def"]).startswith("nextval") else "default " + str(c["def"]).replace("|", "\\|")[:38])
            md.append(f"| {c['n']} | {c['ty']} | {'yes' if c['nul'] == 'YES' else 'no'} | {'; '.join(notes)} |")
        extra = [f"`{k['d']}`" for k in cons if k["t"] == t and k["ty"] in ("c", "u", "x")]
        extra += [f"`{i['d'].replace('CREATE ', '').replace(' ON public.', ' ON ')}`" for i in idx if i["t"] == t and ("UNIQUE" in i["d"] or "WHERE" in i["d"])]
        extra = list(dict.fromkeys(extra))
        if extra:
            md.append("\n*Constraints & indexes:*\n")
            md += [f"- {e.replace('|', chr(92) + '|')}" for e in extra]
        md.append("")
    (OUT / "data-dictionary.md").write_text("\n".join(md), encoding="utf-8")
    print(f"data dictionary: {len(tables)} tables, {len(cols)} columns")


if __name__ == "__main__":
    main()
