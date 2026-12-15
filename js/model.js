// Turns a game's JSON file into a flat list of resolved items
// ({ startMs, endMs, ... }) for one selected server.
import { resolve, offsetMinutes, DAY } from './time.js';

// Expand a recurring rule into concrete occurrences between fromMs and toMs.
// Each occurrence runs until the next one starts. Occurrence ids look like
// "gi-spiral-abyss-2026-12-16" so an explicit event with the same id can
// override a single occurrence.
export function expandRecurring(rule, serverOffset, fromMs, toMs) {
  const starts = occurrenceStarts(rule, serverOffset, fromMs, toMs);
  const out = [];
  for (let i = 0; i < starts.length - 1; i++) {
    const { ms, date } = starts[i];
    const confirmed = rule.confirmedThrough
      ? date <= rule.confirmedThrough
      : rule.status === 'confirmed';
    out.push({
      id: `${rule.id}-${date}`,
      title: rule.title,
      category: rule.category,
      startMs: ms,
      endMs: starts[i + 1].ms,
      startBasis: rule.basis,
      endBasis: rule.basis,
      status: confirmed ? 'confirmed' : 'estimated',
      source: rule.source,
      notes: rule.notes,
      recurring: true,
    });
  }
  return out;
}

// Returns [{ ms, date: "YYYY-MM-DD" }] covering one occurrence before fromMs
// through one after toMs, so every occurrence overlapping the range has an end.
function occurrenceStarts(rule, serverOffset, fromMs, toMs) {
  const s = rule.schedule;
  const list = [];
  if (s.type === 'monthly') {
    const from = new Date(fromMs);
    let y = from.getUTCFullYear();
    let m = from.getUTCMonth() - 1; // start a month early
    for (;;) {
      const yy = y + Math.floor(m / 12);
      const mm = ((m % 12) + 12) % 12;
      const date = `${yy}-${pad(mm + 1)}-${pad(s.day)}`;
      const ms = resolve(`${date}T${s.time}`, serverOffset);
      list.push({ ms, date });
      if (ms > toMs) break;
      m++;
    }
  } else if (s.type === 'interval') {
    const step = s.days * DAY;
    const anchorMs = resolve(s.anchor, serverOffset);
    let k = Math.floor((fromMs - anchorMs) / step) - 1;
    for (;;) {
      const ms = anchorMs + k * step;
      // Date label in server-local terms, matching the anchor's wall clock.
      const local = new Date(ms + offsetMinutes(serverOffset) * 60e3);
      const date = local.toISOString().slice(0, 10);
      list.push({ ms, date });
      if (ms > toMs) break;
      k++;
    }
  } else {
    throw new Error(`Unknown schedule type: ${s.type}`);
  }
  return list;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

export function resolveEvent(ev, serverOffset) {
  return {
    ...ev,
    startMs: resolve(ev.start, serverOffset),
    endMs: resolve(ev.end, serverOffset),
  };
}

// Build every item for one game file and server, within [fromMs, toMs].
export function buildItems(gameData, serverId, fromMs, toMs) {
  const server = gameData.servers.find((s) => s.id === serverId) || gameData.servers[0];
  const off = server.utcOffset;
  const game = gameData.game;

  const explicit = gameData.events.map((ev) => resolveEvent(ev, off));
  const explicitIds = new Set(explicit.map((e) => e.id));
  const generated = (gameData.recurring || [])
    .flatMap((r) => expandRecurring(r, off, fromMs, toMs))
    .filter((occ) => !explicitIds.has(occ.id));

  return [...explicit, ...generated]
    .filter((it) => it.endMs > fromMs && it.startMs < toMs)
    .map((it) => ({ ...it, game }));
}

export function buildPatches(gameData) {
  return (gameData.patches || []).map((p) => ({
    ...p,
    game: gameData.game,
    startMs: Date.parse(p.start),
    endMs: Date.parse(p.end),
  }));
}

// Quick-view buckets.
export function bucket(items, now, { soonMs = 7 * DAY, endingMs = 3 * DAY } = {}) {
  const live = items.filter((i) => i.startMs <= now && i.endMs > now);
  return {
    live: live.slice().sort((a, b) => a.endMs - b.endMs),
    endingSoon: live.filter((i) => i.endMs - now <= endingMs).sort((a, b) => a.endMs - b.endMs),
    comingUp: items
      .filter((i) => i.startMs > now && i.startMs - now <= soonMs)
      .sort((a, b) => a.startMs - b.startMs),
  };
}
