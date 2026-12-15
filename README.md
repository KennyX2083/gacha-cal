# Gacha Calendar

One calendar for **Genshin Impact** and **Wuthering Waves**: character and weapon banners, limited events, and endgame cycles (Spiral Abyss, Imaginarium Theater, Stygian Onslaught, Whimpering Wastes, Endstate Matrix). Pick your server per game and every time is shown in your own timezone.

Live site (once Pages is on): https://kennyx2083.github.io/gacha-cal/

- **Quick view:** Live now, Ending soon (≤ 3 days), Coming up (next 7 days)
- **Timeline:** a scrollable bar chart from two weeks ago to two months out, with day gridlines, version bands, and a "now" line
- **Genshin / WuWa tabs** for the timeline; the quick view shows both games
- **Filters:** category, one server region for both games, and a "Show estimated" toggle, all saved in your browser
- **Daily reset countdown** for each game (04:00 on your selected server)
- **Add to calendar:** click any entry and download an `.ics` file for Google, Apple, or Outlook Calendar
- **Confirmed vs estimated:** striped bars are projections or third-party dates. Solid bars come from official notices.

No framework and no build step. It's plain HTML, CSS, and ES modules, plus two JSON files.

## Run it locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

(Opening `index.html` directly won't work because browsers block `fetch()` from `file://`.)

Tests:

```bash
python3 scripts/validate_data.py      # data sanity check
python3 -m unittest discover tests    # importer tests
npm test                              # time/recurrence logic (Node 18+)
```

## One-time GitHub settings

1. **Pages:** Settings → Pages → Build and deployment → Source: **GitHub Actions**. Every push to `main` then deploys the site.
2. **Let the Action open PRs:** Settings → Actions → General → Workflow permissions → select **Read and write permissions** and tick **Allow GitHub Actions to create and approve pull requests**.
3. (Optional) Run the checker once by hand: Actions → "Check for new banners and events" → Run workflow.

Two GitHub quirks worth knowing:
- PRs opened by the bot don't trigger the Tests workflow on their own (GitHub blocks bot-triggered runs). The data is validated inside the update job before the PR opens, so that's fine. If you want the checks shown on the PR anyway, close and reopen it.
- GitHub pauses scheduled workflows in a repo with no commits for 60 days. Merging a data PR now and then keeps it running.

## How the data works

Everything lives in `data/genshin.json` and `data/wuwa.json`. Each file has:

| Key | What it is |
|---|---|
| `servers` | Server list with fixed UTC offsets (neither game uses DST) |
| `patches` | Version windows. `start` is when maintenance usually ends, `end` is when the next maintenance starts. Past the last listed patch, the site projects more from `patchLengthDays` and `maintenanceHours` (marked estimated). |
| `recurring` | Rules the site expands into cycles (Abyss, Theater, Stygian Onslaught, Whimpering Wastes, Tower of Adversity, Endstate Matrix) |
| `events` | Everything else, one object per banner, event, or endgame window |

### An event entry

```json
{
  "id": "ww-art5830-voices-on-azure-feathers",
  "title": "Voices on Azure Feathers",
  "category": "character-banner",
  "featured": ["Yangyang: Xuanling"],
  "version": "3.8",
  "start": "2026-12-03T10:00", "startBasis": "server_local",
  "end": "2026-12-21T11:59",   "endBasis": "server_local",
  "status": "confirmed",
  "source": "https://wutheringwaves.kurogames.com/en/main/news/detail/5830"
}
```

- `category`: `character-banner`, `weapon-banner`, `event`, or `endgame`
- `status`: `confirmed` (from an official notice) or `estimated` (projected, leaked, or third-party)
- `startBasis` / `endBasis` say how to read the time:
  - `server_local`: wall-clock time on each server, **no offset** (`2026-12-03T10:00`). America sees it 13 hours after Asia.
  - `fixed_offset`: one global moment, **with offset** (`2026-12-22T03:59+08:00`)
  - `after_maintenance`: same format as fixed, but it's the *expected* end of maintenance. The site labels it approximate.
- Optional: `featured`, `version`, `notes`, `annId` (Genshin notice id, used by the importer), and `locked`.

Everything is converted to UTC for sorting and shown in the viewer's timezone.

### Recurring endgame rules

```json
{ "id": "gi-spiral-abyss", "schedule": { "type": "monthly", "day": 16, "time": "04:00" }, "basis": "server_local", ... }
{ "id": "ww-whimpering-wastes", "schedule": { "type": "interval", "anchor": "2026-09-28T04:00", "days": 28 },
  "confirmedThrough": "2026-09-28", ... }
```

```json
{ "id": "gi-stygian-onslaught",
  "schedule": { "type": "patch", "start": { "days": 7, "time": "10:00" }, "end": { "days": -1, "time": "03:59" } }, ... }
```

- `monthly` cycles are official rules, so they're `confirmed`.
- `interval` cycles are confirmed up to `confirmedThrough` and estimated after it. When you see a reset happen in-game, move `anchor` and `confirmedThrough` to that date.
- `patch` cycles (Stygian Onslaught, Endstate Matrix) give one window per version. `start.days` counts from the patch's start date and `end.days` from the next update's date, both in server time. Add `"offset": "+08:00"` to `end` when it's the same moment on every server (Endstate closes at 03:59 UTC+8). The gap between windows is real and shows up on the timeline.
- **Fixing one cycle:** occurrences get ids like `gi-spiral-abyss-2027-01-16` (dated rules) or `gi-stygian-onslaught-7.3` (per-patch rules). Add an event with that exact id and it replaces the generated one, which is handy for a delayed reset or a confirmed date.

## Updating each patch

The scheduled Action does most of this. It runs daily during the last 10 days of either game's patch (when livestreams and preview notices come out) and on Mondays otherwise, then opens **one PR** (`auto/data-update`) with whatever changed. It never merges anything on its own.

**Genshin (automatic).** `scripts/import_genshin.py` reads the official in-game notice feed (the same one the in-game Notices panel uses). New banners and events are added and changed end times are updated. Bundles, TCG, and permanent notices are skipped. What it can't see, so you add these by hand:
- Exact Stygian Onslaught dates, if they ever break the usual pattern (add an override like `gi-stygian-onslaught-7.4`)
- Phase II banners until their notice goes live, which is usually a day or two before they start
- Events that haven't been posted yet (the livestream recap on HoYoLAB lists them early)

**WuWa (semi-automatic).** `scripts/check_wuwa.py` reads Kuro's official news JSON and lists every new post in the PR. For convene, patch notes, and event posts, it also pulls out `[Name] … Duration: start - end (server time)` blocks and adds them. You still add by hand:
- Confirmed Endstate Matrix dates (the rule projects them) and anything else written as prose
- Banner lineups before the official convene post

**By hand, step by step:**
1. Add the new patch to `patches`. The importers also project the next patch automatically (marked estimated) so the timeline never runs out.
2. Add or fix entries in `events`. Use `estimated` until there's an official notice.
3. Run `python3 scripts/validate_data.py`.
4. Commit and push (or open a PR). Pages redeploys on merge.

To stop the importer from overwriting a manual fix, add `"locked": true` to that entry.

## Sources

| Source | Used for | Notes |
|---|---|---|
| Genshin in-game notice feed (`sg-hk4e-api.hoyoverse.com/.../getAnnList`) | Genshin banners and events | Official. Times are server-local. The listed start is a preview time, so the importer snaps it to the patch's maintenance end. |
| [HoYoLAB notices](https://www.hoyolab.com/official/2/notices) | Genshin event details | Official. Used for manual entries. |
| [paimon.moe timeline.js](https://github.com/MadeBaruna/paimon-moe/blob/main/src/data/timeline.js) | Seed and cross-check for Genshin | Hand-maintained and reliable, but not official |
| Kuro news JSON (`hw-media-cdn-mingchao.kurogame.com/.../G152/en`) | WuWa posts, convenes, events | Official. Falls back to the [TheLovinator1/wutheringwaves](https://github.com/TheLovinator1/wutheringwaves) mirror |
| [Gakuzen](https://gakuzengacha.com/wuwa/events), third-party news | WhiWa anchor, upcoming lineups | Always marked `estimated` |

Fan project, not affiliated with HoYoverse or Kuro Games.
