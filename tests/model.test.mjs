// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, offsetMinutes, humanDuration } from '../js/time.js';
import { expandRecurring, buildItems, bucket } from '../js/model.js';

const load = (g) => JSON.parse(readFileSync(new URL(`../data/${g}.json`, import.meta.url)));

test('offsetMinutes parses both signs', () => {
  assert.equal(offsetMinutes('+08:00'), 480);
  assert.equal(offsetMinutes('-05:00'), -300);
});

test('server-local times depend on the server, absolute times do not', () => {
  const asia = resolve('2026-12-16T04:00', '+08:00');
  const na = resolve('2026-12-16T04:00', '-05:00');
  assert.equal(new Date(asia).toISOString(), '2026-12-15T20:00:00.000Z');
  assert.equal(new Date(na).toISOString(), '2026-12-16T09:00:00.000Z');
  assert.equal(resolve('2026-12-22T11:00+08:00', '-05:00'), resolve('2026-12-22T11:00+08:00', '+08:00'));
});

test('Spiral Abyss resets on the 16th at 04:00 server time', () => {
  const rule = load('genshin').recurring.find((r) => r.id === 'gi-spiral-abyss');
  const from = Date.parse('2026-12-01T00:00Z');
  const to = Date.parse('2027-02-01T00:00Z');
  const occ = expandRecurring(rule, '-05:00', from, to);
  const dec = occ.find((o) => o.id === 'gi-spiral-abyss-2026-12-16');
  assert.ok(dec);
  assert.equal(new Date(dec.startMs).toISOString(), '2026-12-16T09:00:00.000Z');
  assert.equal(new Date(dec.endMs).toISOString(), '2027-01-16T09:00:00.000Z');
  assert.equal(dec.status, 'confirmed');
});

test('Whimpering Wastes projects 28-day cycles and marks them estimated', () => {
  const rule = load('wuwa').recurring.find((r) => r.id === 'ww-whimpering-wastes');
  const from = Date.parse('2026-09-01T00:00Z');
  const to = Date.parse('2027-01-31T00:00Z');
  const occ = expandRecurring(rule, '+08:00', from, to);
  const ids = occ.map((o) => o.id);
  for (const d of ['2026-09-28', '2026-10-26', '2026-11-23', '2026-12-21', '2027-01-18']) {
    assert.ok(ids.includes(`ww-whimpering-wastes-${d}`), d);
  }
  assert.equal(occ.find((o) => o.id.endsWith('2026-09-28')).status, 'confirmed');
  assert.equal(occ.find((o) => o.id.endsWith('2026-12-21')).status, 'estimated');
});

test('an explicit event overrides one generated occurrence', () => {
  const data = load('genshin');
  data.events.push({
    id: 'gi-spiral-abyss-2027-01-16', title: 'Spiral Abyss (shifted)', category: 'endgame',
    start: '2027-01-17T04:00', startBasis: 'server_local', end: '2027-02-16T04:00', endBasis: 'server_local',
    status: 'confirmed', source: 'test',
  });
  const items = buildItems(data, 'asia', Date.parse('2026-12-01T00:00Z'), Date.parse('2027-03-01T00:00Z'));
  const matches = items.filter((i) => i.id === 'gi-spiral-abyss-2027-01-16');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].title, 'Spiral Abyss (shifted)');
});

test('bucket sorts live / ending soon / coming up', () => {
  const now = Date.parse('2026-12-15T12:00Z');
  const h = 3600e3;
  const items = [
    { id: 'a', startMs: now - 10 * h, endMs: now + 5 * h },
    { id: 'b', startMs: now - 10 * h, endMs: now + 200 * h },
    { id: 'c', startMs: now + 24 * h, endMs: now + 300 * h },
    { id: 'd', startMs: now + 900 * h, endMs: now + 1000 * h },
  ];
  const b = bucket(items, now);
  assert.deepEqual(b.live.map((i) => i.id), ['a', 'b']);
  assert.deepEqual(b.endingSoon.map((i) => i.id), ['a']);
  assert.deepEqual(b.comingUp.map((i) => i.id), ['c']);
});

test('humanDuration', () => {
  assert.equal(humanDuration(3 * 86400e3 + 4 * 3600e3), '3d 4h');
  assert.equal(humanDuration(5 * 3600e3 + 12 * 60e3), '5h 12m');
});

test('every event in both files resolves with start before end', () => {
  for (const g of ['genshin', 'wuwa']) {
    const data = load(g);
    for (const s of data.servers) {
      const items = buildItems(data, s.id, 0, Date.parse('2100-01-01T00:00Z'));
      for (const it of items.filter((i) => !i.recurring)) {
        assert.ok(it.startMs < it.endMs, `${g}/${s.id}/${it.id}`);
      }
    }
  }
});
