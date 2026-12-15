// Time helpers. Every entry is resolved to a UTC millisecond timestamp for
// sorting, then formatted in the viewer's own timezone for display.

const HOUR = 3600e3;
const DAY = 24 * HOUR;

// "+08:00" -> 480, "-05:00" -> -300
export function offsetMinutes(offset) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (!m) throw new Error(`Bad UTC offset: ${offset}`);
  const mins = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === '-' ? -mins : mins;
}

const HAS_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;

export function hasOffset(str) {
  return HAS_OFFSET.test(str);
}

// Resolve a data timestamp to UTC ms.
// - Strings with an offset ("2026-12-22T11:00+08:00") are absolute
//   (fixed_offset / after_maintenance).
// - Strings without one ("2026-12-03T10:00") are server-local wall-clock
//   times, so the selected server's offset decides the real instant.
export function resolve(str, serverOffset) {
  if (hasOffset(str)) {
    const ms = Date.parse(str);
    if (Number.isNaN(ms)) throw new Error(`Bad timestamp: ${str}`);
    return ms;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(str);
  if (!m) throw new Error(`Bad timestamp: ${str}`);
  const [, y, mo, d, h, mi, s = '0'] = m;
  const wallAsUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  return wallAsUtc - offsetMinutes(serverOffset) * 60e3;
}

// Short human duration: "3d 4h", "5h 12m", "8m".
export function humanDuration(ms) {
  ms = Math.max(0, ms);
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / HOUR);
  const m = Math.floor((ms % HOUR) / 60e3);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

const dateFmt = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export function formatDateTime(ms) {
  return dateFmt.format(ms);
}

export function formatDay(ms) {
  return dayFmt.format(ms);
}

export function viewerTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
}

// Midnight (viewer's local time) of the day containing ms.
export function startOfLocalDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export { HOUR, DAY };
