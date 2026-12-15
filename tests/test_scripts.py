"""Tests for the update scripts. Run: python -m unittest discover tests"""
import copy
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "scripts"))

import check_wuwa  # noqa: E402
import import_genshin  # noqa: E402
import should_check  # noqa: E402
import validate_data  # noqa: E402
from common import ensure_future_patches, load, to_utc  # noqa: E402

FIX = HERE / "fixtures"
NOW = datetime(2026, 12, 15, 22, 0, tzinfo=timezone.utc)


class TimeTests(unittest.TestCase):
    def test_server_local_vs_fixed(self):
        self.assertEqual(to_utc("2026-12-16T04:00", "-05:00").isoformat(), "2026-12-16T09:00:00+00:00")
        self.assertEqual(to_utc("2026-12-22T11:00+08:00", "-05:00").isoformat(), "2026-12-22T03:00:00+00:00")


class ValidateTests(unittest.TestCase):
    def test_seed_data_is_valid(self):
        self.assertEqual(validate_data.validate("genshin"), [])
        self.assertEqual(validate_data.validate("wuwa"), [])


class GenshinImportTests(unittest.TestCase):
    def setUp(self):
        self.feed = json.loads((FIX / "genshin_feed.json").read_text())

    def test_seed_already_matches_feed(self):
        data = load("genshin")
        before = copy.deepcopy(data)
        log = import_genshin.import_feed(data, self.feed, NOW)
        self.assertEqual(log, [])
        self.assertEqual(data, before)

    def test_new_banner_is_added_after_maintenance(self):
        data = load("genshin")
        data["events"] = [e for e in data["events"] if e.get("annId") != 22037]
        log = import_genshin.import_feed(data, self.feed, NOW)
        self.assertEqual(len(log), 1)
        added = next(e for e in data["events"] if e.get("annId") == 22037)
        self.assertEqual(added["title"], "Darkest Night Turns to Dawn")
        self.assertEqual(added["featured"], ["Anastasya"])
        self.assertEqual(added["start"], "2026-12-16T11:00+08:00")
        self.assertEqual(added["startBasis"], "after_maintenance")
        self.assertEqual(added["end"], "2027-01-05T17:59")
        self.assertEqual(added["version"], "7.3")

    def test_weapon_banner_featured(self):
        item = self.feed["data"]["list"][1]["list"][2]
        cat, title, featured = import_genshin.classify(item)
        self.assertEqual((cat, title), ("weapon-banner", "Epitome Invocation"))
        self.assertEqual(featured, ["Silverdawn", "Torrents of Spring"])

    def test_locked_entries_are_not_changed(self):
        data = load("genshin")
        ev = next(e for e in data["events"] if e.get("annId") == 22042)
        ev["end"] = "2027-01-20T03:59"
        ev["locked"] = True
        import_genshin.import_feed(data, self.feed, NOW)
        self.assertEqual(ev["end"], "2027-01-20T03:59")

    def test_changed_end_is_updated(self):
        data = load("genshin")
        ev = next(e for e in data["events"] if e.get("annId") == 22042)
        ev["end"] = "2027-01-20T03:59"
        log = import_genshin.import_feed(data, self.feed, NOW)
        self.assertEqual(ev["end"], "2027-01-25T03:59")
        self.assertTrue(any("Bequeathed Bounty" in l for l in log))

    def test_noise_is_skipped(self):
        data = load("genshin")
        import_genshin.import_feed(data, self.feed, NOW)
        titles = " ".join(e["title"] for e in data["events"])
        for word in ("Bundles", "Genius Invokation", "Palace Maid", "Hunt Begins"):
            self.assertNotIn(word, titles)


class WuwaParseTests(unittest.TestCase):
    def test_seed_already_matches_articles(self):
        data = load("wuwa")
        before = copy.deepcopy(data)
        for name in ("wuwa_article_5830.json", "wuwa_article_5783.json"):
            entries, notes = check_wuwa.parse_article(json.loads((FIX / name).read_text()), data)
            self.assertEqual(check_wuwa.merge(data, entries), [])
        self.assertEqual(data, before)

    def test_phase_two_convenes(self):
        data = load("wuwa")
        art = json.loads((FIX / "wuwa_article_5830.json").read_text())
        entries, _ = check_wuwa.parse_article(art, data)
        self.assertEqual(len(entries), 6)
        first = entries[0]
        self.assertEqual(first["title"], "Voices on Azure Feathers")
        self.assertEqual(first["category"], "character-banner")
        self.assertEqual(first["featured"], ["Yangyang: Xuanling"])
        self.assertEqual((first["start"], first["end"]), ("2026-12-03T10:00", "2026-12-21T11:59"))
        self.assertEqual(entries[1]["category"], "weapon-banner")

    def test_version_relative_start_uses_patch(self):
        data = load("wuwa")
        art = json.loads((FIX / "wuwa_article_5783.json").read_text())
        entries, _ = check_wuwa.parse_article(art, data)
        solaris = next(e for e in entries if e["title"].startswith("Second Coming of Solaris"))
        self.assertEqual(solaris["start"], "2026-11-12T11:00+08:00")
        self.assertEqual(solaris["startBasis"], "after_maintenance")
        self.assertFalse(any("Maintenance" in e["title"] for e in entries))


class PatchTests(unittest.TestCase):
    def test_projection_adds_next_patch(self):
        data = load("genshin")
        added = ensure_future_patches(data, datetime(2027, 1, 20, tzinfo=timezone.utc))
        self.assertEqual(len(added), 1)
        self.assertEqual(data["patches"][-1]["version"], "7.4")
        self.assertEqual(data["patches"][-1]["start"], "2027-01-27T11:00+08:00")
        self.assertEqual(data["patches"][-1]["status"], "estimated")

    def test_should_check_daily_near_patch_end(self):
        # 7.3 ends 2027-01-27; 5 days before is inside the 10-day window.
        self.assertTrue(should_check.should_run(datetime(2027, 1, 22, tzinfo=timezone.utc)))
        # Mid-patch on a Wednesday: skip. Mid-patch on a Monday: weekly check.
        self.assertFalse(should_check.should_run(datetime(2026, 12, 30, tzinfo=timezone.utc)))
        self.assertTrue(should_check.should_run(datetime(2026, 12, 28, tzinfo=timezone.utc)))


if __name__ == "__main__":
    unittest.main()
