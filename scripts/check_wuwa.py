"""Check Kuro's official Wuthering Waves news for new posts.

There's no WuWa calendar API, but the news site is backed by static JSON:
  {BASE}/ArticleMenu.json      list of posts
  {BASE}/article/{id}.json     one post (HTML in articleContent)

For every post newer than wuwa.json's lastSeenArticleId this script:
  1. lists it in the PR summary so you can read it, and
  2. if it's a convene / patch notes / events post, pulls out any
     "[Name] ... Duration: start - end (server time)" blocks and adds them
     as entries (you review them in the PR).

If the official host is unreachable it falls back to a public GitHub mirror
of the same JSON (github.com/TheLovinator1/wutheringwaves).

Usage:
  python scripts/check_wuwa.py [--summary FILE] [--article FILE ...]
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from common import ensure_future_patches, fetch_json, fetch_text, load, patch_for, save, slugify, to_utc, write_summary

BASE = "https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/en"
MIRROR = "https://raw.githubusercontent.com/TheLovinator1/wutheringwaves/master"
NEWS_URL = "https://wutheringwaves.kurogames.com/en/main/news/detail/{id}"

PARSE_TITLES = re.compile(r"Convene|Patch Notes|Upcoming Events|Version", re.I)
HEADER = re.compile(r"^\[(?P<name>[^\]]+)\]\s*(?P<kind>.*)$")
DURATION = re.compile(
    r"(?P<start>\d{4}-\d{2}-\d{2} \d{2}:\d{2}|Version (?P<ver>[\d.]+) Update)\s*[-–~]\s*"
    r"(?P<end>\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*\((?P<tz>server time|UTC\+8)\)",
    re.I,
)
SKIP_HEADER = re.compile(r"Maintenance|Compensation|Pre-download|How to Update|^Version", re.I)
FIVE_STAR = re.compile(r"5-Star (?:Resonator|Weapon): ([^,]+?)(?:,|\s+receive|$)")


# ---------- fetching ----------

def list_articles() -> list[dict]:
    """[{id, title}] newest first, official source with mirror fallback."""
    try:
        menu = fetch_json(f"{BASE}/ArticleMenu.json?t={int(time.time())}")
        items = [{"id": int(m["articleId"]), "title": m.get("articleTitle", "")} for m in menu if m.get("articleId")]
        if items:
            return sorted(items, key=lambda a: -a["id"])
    except Exception as exc:
        print(f"::notice::Official WuWa menu unavailable ({exc}); using mirror")
    feed = fetch_text(f"{MIRROR}/articles_latest.xml")
    ns = {"a": "http://www.w3.org/2005/Atom"}
    out = []
    for entry in ET.fromstring(feed).findall("a:entry", ns):
        aid = entry.findtext("a:id", default="", namespaces=ns).rsplit(":", 1)[-1]
        if aid.isdigit():
            out.append({"id": int(aid), "title": entry.findtext("a:title", default="", namespaces=ns)})
    return sorted(out, key=lambda a: -a["id"])


def get_article(aid: int) -> dict:
    try:
        return fetch_json(f"{BASE}/article/{aid}.json?t={int(time.time())}")
    except Exception:
        return fetch_json(f"{MIRROR}/articles/{aid}.json")


# ---------- parsing ----------

def article_lines(content_html: str) -> list[str]:
    text = re.sub(r"<(br|/p|/li|/tr|/h\d|/div)[^>]*>", "\n", content_html)
    text = html.unescape(re.sub(r"<[^>]+>", "", text))
    return [line.strip() for line in text.splitlines() if line.strip()]


def category_for(name: str, kind: str) -> str:
    both = f"{name} {kind}"
    if re.search(r"Featured Resonator|Resonator Conven", both, re.I):
        return "character-banner"
    if re.search(r"Weapon Conven", both, re.I):
        return "weapon-banner"
    if re.search(r"Endstate Matrix|Whimpering Wastes|Tower of Adversity|Illusive Realm", both, re.I):
        return "endgame"
    return "event"


def parse_article(article: dict, data: dict) -> tuple[list[dict], list[str]]:
    """Return (entries, notes) for one article."""
    aid = int(article["articleId"])
    lines = article_lines(article.get("articleContent", ""))
    entries, notes = [], []
    current = None  # (name, kind, featured)
    for i, line in enumerate(lines):
        h = HEADER.match(line)
        if h and not SKIP_HEADER.search(h.group("name")):
            featured = []
            for nxt in lines[i + 1:i + 3]:
                m = FIVE_STAR.search(nxt)
                if m:
                    featured = [m.group(1).strip()]
                    break
            current = (h.group("name").strip(), h.group("kind").strip(), featured)
            continue
        d = DURATION.search(line)
        if not d or current is None:
            continue
        name, kind, featured = current
        current = None  # one duration per header
        tz_fixed = d.group("tz").upper() == "UTC+8"

        if d.group("ver"):
            patch = next((p for p in data["patches"] if p["version"] == d.group("ver")), None)
            if not patch:
                notes.append(f"Skipped **{name}**: starts with Version {d.group('ver')}, which isn't in patches yet")
                continue
            start, start_basis = patch["start"], "after_maintenance"
        else:
            start = d.group("start").replace(" ", "T")
            start_basis = "server_local"
            if tz_fixed:
                start, start_basis = start + "+08:00", "fixed_offset"
        end = d.group("end").replace(" ", "T")
        end_basis = "server_local"
        if tz_fixed:
            end, end_basis = end + "+08:00", "fixed_offset"

        patch = patch_for(data, to_utc(start))
        entries.append({
            "id": f"ww-art{aid}-{slugify(name)}",
            "title": name,
            "category": category_for(name, kind),
            **({"featured": featured} if featured else {}),
            **({"version": patch["version"]} if patch else {}),
            "start": start, "startBasis": start_basis,
            "end": end, "endBasis": end_basis,
            "status": "confirmed",
            "source": NEWS_URL.format(id=aid),
        })
    return entries, notes


def merge(data: dict, entries: list[dict]) -> list[str]:
    log = []
    by_id = {e["id"]: e for e in data["events"]}
    for new in entries:
        old = by_id.get(new["id"])
        if old is None:
            data["events"].append(new)
            by_id[new["id"]] = new
            log.append(f"Added **{new['title']}** ({new['category']}): {new['start']} to {new['end']}")
        elif not old.get("locked"):
            changes = [k for k in ("start", "startBasis", "end", "endBasis") if old.get(k) != new[k]]
            if changes:
                for k in changes:
                    old[k] = new[k]
                log.append(f"Updated **{old['title']}**: {', '.join(changes)}")
    return log


# ---------- main ----------

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--summary", type=Path)
    ap.add_argument("--article", type=Path, nargs="*", help="parse saved article JSON instead of fetching")
    args = ap.parse_args()

    data = load("wuwa")
    log = ensure_future_patches(data, datetime.now(timezone.utc))
    posts = []

    if args.article:
        articles = [json.loads(p.read_text()) for p in args.article]
    else:
        try:
            new_posts = [a for a in list_articles() if a["id"] > data.get("lastSeenArticleId", 0)]
        except Exception as exc:
            print(f"::warning::WuWa news unavailable: {exc}")
            return 0
        articles = []
        for post in reversed(new_posts):  # oldest first
            posts.append(f"[{post['title']}]({NEWS_URL.format(id=post['id'])})")
            if PARSE_TITLES.search(post["title"]):
                try:
                    articles.append(get_article(post["id"]))
                except Exception as exc:
                    log.append(f"Couldn't download article {post['id']}: {exc}")
        if new_posts:
            data["lastSeenArticleId"] = max(p["id"] for p in new_posts)

    for art in articles:
        entries, notes = parse_article(art, data)
        log += notes + merge(data, entries)

    save("wuwa", data)
    summary = []
    if posts:
        summary += ["### New WuWa news posts", *[f"- {p}" for p in posts], ""]
    if log:
        summary += ["### WuWa data changes", *[f"- {l}" for l in log], ""]
    for line in summary:
        print(line)
    write_summary(summary, args.summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
