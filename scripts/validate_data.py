"""Check data/genshin.json and data/wuwa.json for mistakes.

Usage: python scripts/validate_data.py
Exits non-zero and prints every problem found.
"""
from __future__ import annotations

import re
import sys

from common import ABS_RE, BASES, CATEGORIES, LOCAL_RE, STATUSES, load, to_utc

REQUIRED = ["id", "title", "category", "start", "startBasis", "end", "endBasis", "status", "source"]


def check_time(errors: list[str], where: str, value: str, basis: str) -> None:
    if basis not in BASES:
        errors.append(f"{where}: unknown basis {basis!r} (use one of {sorted(BASES)})")
        return
    if basis == "server_local" and not LOCAL_RE.match(value):
        errors.append(f"{where}: server_local time {value!r} must look like 2026-12-03T10:00 (no offset)")
    if basis != "server_local" and not ABS_RE.match(value):
        errors.append(f"{where}: {basis} time {value!r} needs an offset, e.g. 2026-12-22T11:00+08:00")


def validate(game: str) -> list[str]:
    data = load(game)
    errors: list[str] = []
    servers = data.get("servers", [])
    if not servers:
        errors.append(f"{game}: no servers")
    if data.get("defaultServer") not in {s["id"] for s in servers}:
        errors.append(f"{game}: defaultServer isn't one of the servers")

    for p in data.get("patches", []):
        for key in ("start", "end"):
            if not ABS_RE.match(p.get(key, "")):
                errors.append(f"{game} patch {p.get('version')}: {key} needs an offset")
        if p.get("status") not in STATUSES:
            errors.append(f"{game} patch {p.get('version')}: bad status")

    ids: set[str] = set()
    for rule in data.get("recurring", []):
        rid = rule.get("id", "?")
        ids.add(rid)
        if rule.get("category") not in CATEGORIES:
            errors.append(f"{game} recurring {rid}: bad category")
        sched = rule.get("schedule", {})
        if sched.get("type") not in {"monthly", "interval", "patch"}:
            errors.append(f"{game} recurring {rid}: schedule.type must be monthly, interval or patch")
        if sched.get("type") == "patch":
            for key in ("start", "end"):
                part = sched.get(key, {})
                if not isinstance(part.get("days"), int) or not re.match(r"^\d{2}:\d{2}$", part.get("time", "")):
                    errors.append(f"{game} recurring {rid}: schedule.{key} needs integer days and HH:MM time")
        if sched.get("type") == "interval" and not LOCAL_RE.match(sched.get("anchor", "")):
            errors.append(f"{game} recurring {rid}: interval anchor must be a server-local time")

    for ev in data.get("events", []):
        eid = ev.get("id", "?")
        where = f"{game} event {eid}"
        for key in REQUIRED:
            if key not in ev:
                errors.append(f"{where}: missing {key}")
        if eid in ids:
            # Same id as a generated occurrence is allowed (it overrides it);
            # same id as another explicit event is not.
            errors.append(f"{where}: duplicate id")
        ids.add(eid)
        if ev.get("category") not in CATEGORIES:
            errors.append(f"{where}: bad category {ev.get('category')!r}")
        if ev.get("status") not in STATUSES:
            errors.append(f"{where}: bad status {ev.get('status')!r}")
        if "start" in ev and "end" in ev:
            check_time(errors, f"{where} start", ev["start"], ev.get("startBasis", ""))
            check_time(errors, f"{where} end", ev["end"], ev.get("endBasis", ""))
            try:
                for s in servers:
                    if to_utc(ev["start"], s["utcOffset"]) >= to_utc(ev["end"], s["utcOffset"]):
                        errors.append(f"{where}: starts after it ends on {s['id']}")
                        break
            except ValueError as exc:
                errors.append(f"{where}: {exc}")
    return errors


def main() -> int:
    errors = validate("genshin") + validate("wuwa")
    for e in errors:
        print(f"ERROR {e}")
    if not errors:
        print("Data OK")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
