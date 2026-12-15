"""Decide whether today's scheduled run should check for updates.

Runs daily during the last WINDOW_DAYS of either game's current patch
(livestreams and next-patch notices land then), and weekly on Mondays
the rest of the time.

Writes run=true/false to $GITHUB_OUTPUT when present.
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timedelta, timezone

from common import load, to_utc

WINDOW_DAYS = 10


def should_run(now: datetime) -> bool:
    if now.weekday() == 0:  # Monday
        return True
    for game in ("genshin", "wuwa"):
        data = load(game)
        for p in data["patches"]:
            end = to_utc(p["end"])
            if end - timedelta(days=WINDOW_DAYS) <= now < end:
                return True
        # No patch covers today: the schedule needs attention, so check.
        if to_utc(data["patches"][-1]["end"]) <= now:
            return True
    return False


def main() -> int:
    run = should_run(datetime.now(timezone.utc))
    print(f"run={str(run).lower()}")
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"run={str(run).lower()}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
