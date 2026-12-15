// Turns a game's JSON file into a flat list of resolved items
// ({ startMs, endMs, ... }) for one selected server.
import { resolve, offsetMinutes, DAY } from './time.js';

// Expand a recurring rule into concrete occurrences between fromMs and toMs.
// Each occurrence runs until the next one starts. Occurrence ids look like
// "gi-spiral-abyss-2026-12-16" so an explicit event with the same id can
// override a single occurrence.
export function expandRecurring(rule, serverOffset, fromMs, toMs, patches = []) {
  if (rule.schedule.type === 'patch') return expandPerPatch(rule, serverOffset, patches);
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

// One window per patch, placed relative to the patch's start and end dates.
// schedule: { type: "patch", start: { days, time }, end: { days, time, offset? } }
// start.days counts from the patch's start date; end.days from its end date
// (the next update's date), so { days: -1, time: "03:59" } means "03:59 the
// day before the next update". An end with an offset is the same moment on
// every server.
function expandPerPatch(rule, serverOffset, patches) {
  const { start, end } = rule.schedule;
  return patches.map((p) => {
    const startStr = `${shiftDate(p.start.slice(0, 10), start.days)}T${start.time}`;
    const endStr = `${shiftDate(p.end.slice(0, 10), end.days)}T${end.time}${end.offset || ''}`;
    return {
      id: `${rule.id}-${p.version}`,
      title: rule.title,
      category: rule.category,
      version: p.version,
      startMs: resolve(startStr, serverOffset),
      endMs: resolve(endStr, serverOffset),
      startBasis: 'server_local',
      endBasis: end.offset ? 'fixed_offset' : 'server_local',
      status: rule.status,
      source: rule.source,
      notes: rule.notes,
      recurring: true,
    };
  });
}

function shiftDate(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// Known patches plus projected ones (marked estimated) until toMs is covered,
// so per-patch rules and the version row never run out.
export function projectPatches(gameData, toMs) {
  const list = (gameData.patches || []).map((p) => ({ ...p }));
  if (!list.length) return list;
  const lengthMs = (gameData.patchLengthDays || 42) * DAY;
  while (Date.parse(list[list.length - 1].end) < toMs) {
    const last = list[list.length - 1];
    const offset = last.end.slice(16); // "+08:00"
    const endMs = Date.parse(last.end);
    const [major, minor] = last.version.split('.').map(Number);
    list.push({
      version: `${major}.${minor + 1}`,
      start: toOffsetString(endMs + (gameData.maintenanceHours ?? 5) * 3600e3, offset),
      end: toOffsetString(endMs + lengthMs, offset),
      status: 'estimated',
      projected: true,
    });
  }
  return list;
}

function toOffsetString(ms, offset) {
  const local = new Date(ms + offsetMinutes(offset) * 60e3).toISOString().slice(0, 16);
  return `${local}${offset}`;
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

  const patches = projectPatches(gameData, toMs);
  const explicit = gameData.events.map((ev) => resolveEvent(ev, off));
  const explicitIds = new Set(explicit.map((e) => e.id));
  const generated = (gameData.recurring || [])
    .flatMap((r) => expandRecurring(r, off, fromMs, toMs, patches))
    .filter((occ) => !explicitIds.has(occ.id));

  return [...explicit, ...generated]
    .filter((it) => it.endMs > fromMs && it.startMs < toMs)
    .map((it) => ({ ...it, game }));
}

export function buildPatches(gameData, toMs) {
  return projectPatches(gameData, toMs).map((p) => ({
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

// Both games reset dailies at 04:00 server time.
export function nextDailyReset(serverOffset, now, time = '04:00') {
  const local = new Date(now + offsetMinutes(serverOffset) * 60e3).toISOString().slice(0, 10);
  let ms = resolve(`${local}T${time}`, serverOffset);
  if (ms <= now) ms += DAY;
  return ms;
}
