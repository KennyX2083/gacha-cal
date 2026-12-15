// Build a one-event iCalendar file so an entry can go into Google/Apple/Outlook.

function stamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escape(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

export function toIcs(it, calendarLabel, now = Date.now()) {
  const extra = (it.featured || []).filter((f) => f !== it.title);
  const summary = extra.length ? `${it.title} (${extra.join(', ')})` : it.title;
  const desc = [
    calendarLabel,
    it.status === 'estimated' ? 'Dates are estimated.' : '',
    it.notes || '',
    it.source || '',
  ].filter(Boolean).join('\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//pigeon-impact//EN',
    'BEGIN:VEVENT',
    `UID:${it.id}@pigeon-impact`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(it.startMs)}`,
    `DTEND:${stamp(it.endMs)}`,
    `SUMMARY:${escape(summary)}`,
    `DESCRIPTION:${escape(desc)}`,
    ...(it.source ? [`URL:${it.source}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
