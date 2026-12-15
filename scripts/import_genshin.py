"""Import Genshin banners and events from the official in-game notice feed.

This is the same feed the in-game "Notices" panel reads. Each notice has a
start_time / end_time written as server-local wall-clock time (the strings
are identical for every region), which maps straight onto our
"server_local" basis.

Usage:
  python scripts/import_genshin.py [--summary FILE] [--feed FILE]

--feed reads a saved copy of the feed instead of the network (used by tests).
Entries with "locked": true in genshin.json are never touched, so manual
corrections stick.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from common import ensure_future_patches, fetch_json, load, patch_for, save, to_utc, write_summary

FEED_URL = (
    "https://sg-hk4e-api.hoyoverse.com/common/hk4e_global/announcement/api/getAnnList"
    "?game=hk4e&game_biz=hk4e_global&lang=en&bundle_id=hk4e_global&platform=pc"
    "&region=os_usa&level=55&uid=100000000"
)
SOURCE = "https://www.hoyolab.com/official/2/notices"

# Notices in the "Event" tab that aren't calendar-worthy.
SKIP = re.compile(
    r"Bundle|Genius Invokation|World Quest|Rewards of Dedication|Top-Up|Survey|Travelers? Can Invite|The Hunt Begins",
    re.I,
)
MAX_DAYS = 100  # longer than this is effectively permanent; skip


def feed_time(value: str) -> str:
    """'2027-01-05 17:59:00' -> '2027-01-05T17:59' (server-local)."""
    return value.strip().replace(" ", "T")[:16]


def classify(item: dict) -> tuple[str, str, list[str]]:
    """Return (category, title, featured) for one notice."""
    subtitle = item.get("subtitle", "").strip()
    title = re.sub(r"<[^>]+>", "", item.get("title", "")).strip()
    if subtitle.startswith("Event Wish"):
        m = re.search(r'"([^"]+)"', subtitle)
        name = m.group(1) if m else subtitle
        if "Epitome Invocation" in subtitle:
            featured = re.findall(r"(?:for|and) ([^()]+?) \(", title)
            return "weapon-banner", name, featured
        featured = re.findall(r'"[^"]+" ([^()"]+?) \(', title)
        return "character-banner", name, featured
    if subtitle.startswith("Chronicled Wish"):
        m = re.search(r'"([^"]+)"', subtitle)
        return "character-banner", (m.group(1) if m else subtitle) + " (Chronicled Wish)", []
    return "event", subtitle.strip('"') or title, []


def notices(feed: dict) -> list[dict]:
    out = []
    for group in feed.get("data", {}).get("list", []):
        if group.get("type_label") != "Event":
            continue
        out.extend(group.get("list", []))
    return out


def import_feed(data: dict, feed: dict, now: datetime) -> list[str]:
    log = ensure_future_patches(data, now)
    by_ann = {ev["annId"]: ev for ev in data["events"] if "annId" in ev}

    for item in notices(feed):
        ann_id = item["ann_id"]
        text = f"{item.get('subtitle', '')} {item.get('title', '')}"
        if SKIP.search(text):
            continue
        feed_start = feed_time(item["start_time"])
        end = feed_time(item["end_time"])
        start_utc, end_utc = to_utc(feed_start), to_utc(end)
        if end_utc < now or end_utc - start_utc > timedelta(days=MAX_DAYS):
            continue
        category, title, featured = classify(item)

        # Notices go up a day or two before the update as previews. If a patch
        # starts shortly after the listed start, the real start is "after
        # that patch's maintenance".
        start, start_basis = feed_start, "server_local"
        for p in data["patches"]:
            gap = to_utc(p["start"]) - start_utc
            if timedelta(0) < gap <= timedelta(days=4):
                start, start_basis = p["start"], "after_maintenance"
                break
        patch = patch_for(data, to_utc(start))

        new = {
            "id": f"gi-ann-{ann_id}",
            "annId": ann_id,
            "title": title,
            "category": category,
            **({"featured": featured} if featured else {}),
            **({"version": patch["version"]} if patch else {}),
            "start": start, "startBasis": start_basis,
            "end": end, "endBasis": "server_local",
            "status": "confirmed",
            "source": SOURCE,
        }

        old = by_ann.get(ann_id)
        if old is None:
            data["events"].append(new)
            log.append(f"Added **{title}** ({category}): {start} to {end}")
            continue
        if old.get("locked"):
            continue
        changes = []
        for key in ("start", "startBasis", "end"):
            if old.get(key) != new[key]:
                changes.append(f"{key} {old.get(key)} -> {new[key]}")
                old[key] = new[key]
        if old.get("status") != "confirmed":
            changes.append("status -> confirmed")
            old["status"] = "confirmed"
        if changes:
            log.append(f"Updated **{old['title']}**: " + "; ".join(changes))
    return log


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--summary", type=Path)
    ap.add_argument("--feed", type=Path)
    args = ap.parse_args()

    try:
        feed = json.loads(args.feed.read_text()) if args.feed else fetch_json(FEED_URL)
    except Exception as exc:  # network or JSON problem: report, don't crash the workflow
        print(f"::warning::Genshin feed unavailable: {exc}")
        return 0
    if feed.get("retcode") != 0:
        print(f"::warning::Genshin feed returned retcode {feed.get('retcode')}: {feed.get('message')}")
        return 0

    data = load("genshin")
    log = import_feed(data, feed, datetime.now(timezone.utc))
    save("genshin", data)
    for line in log:
        print(line)
    if log:
        write_summary(["### Genshin (official notice feed)", *[f"- {l}" for l in log], ""], args.summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
