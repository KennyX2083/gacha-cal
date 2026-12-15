"""Shared helpers for the data scripts (Python 3.10+, stdlib only)."""
from __future__ import annotations

import json
import re
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

CATEGORIES = {"character-banner", "weapon-banner", "event", "endgame"}
BASES = {"server_local", "fixed_offset", "after_maintenance"}
STATUSES = {"confirmed", "estimated"}

OFFSET_RE = re.compile(r"(Z|[+-]\d{2}:\d{2})$")
LOCAL_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$")
ABS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$")

USER_AGENT = "Mozilla/5.0 (compatible; pigeon-impact-updater/1.0)"


def load(game: str) -> dict:
    return json.loads((DATA / f"{game}.json").read_text(encoding="utf-8"))


def save(game: str, data: dict) -> None:
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    (DATA / f"{game}.json").write_text(text, encoding="utf-8")


def fetch_json(url: str, timeout: int = 30):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_text(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")


def parse_offset(offset: str) -> timezone:
    sign = -1 if offset[0] == "-" else 1
    hours, minutes = offset[1:].split(":")
    return timezone(sign * timedelta(hours=int(hours), minutes=int(minutes)))


def to_utc(value: str, server_offset: str = "+08:00") -> datetime:
    """Resolve a data timestamp to an aware UTC datetime.

    Strings without an offset are server-local, so server_offset decides the
    real instant. The default (+08:00) is the earliest server, which is the
    conservative choice for "has this ended yet?" checks.
    """
    if OFFSET_RE.search(value):
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    naive = datetime.fromisoformat(value)
    return naive.replace(tzinfo=parse_offset(server_offset)).astimezone(timezone.utc)


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def current_patch(data: dict, now: datetime) -> dict | None:
    for p in data.get("patches", []):
        if to_utc(p["start"]) <= now < to_utc(p["end"]):
            return p
    return None


def write_summary(lines: list[str], path: Path | None) -> None:
    if path is None or not lines:
        return
    with path.open("a", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def ensure_future_patches(data: dict, now: datetime, horizon_days: int = 14) -> list[str]:
    """Append projected patches until the schedule reaches now + horizon.

    A projected patch starts maintenanceHours after the previous one ends
    (the usual maintenance window) and lasts patchLengthDays. It's marked estimated.
    Returns a description of each patch added.
    """
    added = []
    length = timedelta(days=data.get("patchLengthDays", 42))
    while to_utc(data["patches"][-1]["end"]) < now + timedelta(days=horizon_days):
        last = data["patches"][-1]
        end_local = datetime.fromisoformat(last["end"])
        start_local = end_local + timedelta(hours=data.get("maintenanceHours", 5))
        major, minor = last["version"].split(".")
        nxt = {
            "version": f"{major}.{int(minor) + 1}",
            "start": start_local.isoformat(timespec="minutes"),
            "end": (end_local + length).isoformat(timespec="minutes"),
            "status": "estimated",
            "source": last.get("source", ""),
            "notes": "Projected from the usual patch length. Fix the version number and dates once announced.",
        }
        data["patches"].append(nxt)
        added.append(f"Projected patch {nxt['version']} ({nxt['start']} to {nxt['end']})")
    return added


def patch_for(data: dict, when: datetime) -> dict | None:
    for p in data["patches"]:
        if to_utc(p["start"]) - timedelta(hours=6) <= when < to_utc(p["end"]):
            return p
    return None
