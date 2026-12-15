import { buildItems, buildPatches, bucket, nextDailyReset } from './model.js';
import { toIcs } from './ics.js';
import {
  DAY, formatDateTime, formatDay, humanDuration, startOfLocalDay, viewerTimeZone,
} from './time.js';

const GAMES = ['genshin', 'wuwa'];
const GAME_LABEL = { genshin: 'Genshin', wuwa: 'WuWa' };
const CAT_LABEL = {
  'character-banner': 'Character banner',
  'weapon-banner': 'Weapon banner',
  event: 'Event',
  endgame: 'Endgame',
};
const BASIS_LABEL = {
  server_local: 'server time',
  fixed_offset: 'fixed time (same moment on every server)',
  after_maintenance: 'after maintenance (approximate)',
};

// One region picker for both games. Every Asia-side server (Asia, TW/HK/MO,
// SEA, HMT) is UTC+8, so three regions cover all of them.
const REGIONS = [
  { id: 'america', label: 'America', utcOffset: '-05:00' },
  { id: 'europe', label: 'Europe', utcOffset: '+01:00' },
  { id: 'asia', label: 'Asia / TW·HK·MO / SEA', utcOffset: '+08:00' },
];

const DAY_PX = 36;
const BAR_INSET = 4; // px trimmed off each end so back-to-back bars have a visible gap
const PAST_DAYS = 14;
const FUTURE_DAYS = 63;
const STORAGE_KEY = 'gacha-cal-settings';

const state = {
  data: {},
  tab: 'genshin',
  cats: new Set(Object.keys(CAT_LABEL)),
  region: 'america',
  servers: {},
  showEstimated: true,
};

const $ = (sel) => document.querySelector(sel);

async function main() {
  $('#tz').textContent = viewerTimeZone();
  const files = await Promise.all(
    GAMES.map((g) => fetch(`data/${g}.json`, { cache: 'no-cache' }).then((r) => r.json())),
  );
  GAMES.forEach((g, i) => { state.data[g] = files[i]; });
  loadSettings();
  setupControls();
  render();
  scrollToToday();
  // Refresh countdowns and the "now" line every minute.
  setInterval(render, 60e3);
}

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { /* ignore */ }
  if (GAMES.includes(saved.tab)) state.tab = saved.tab;
  if (Array.isArray(saved.cats)) state.cats = new Set(saved.cats);
  if (typeof saved.showEstimated === 'boolean') state.showEstimated = saved.showEstimated;
  if (REGIONS.some((r) => r.id === saved.region)) state.region = saved.region;
  applyRegion();
}

// Map the chosen region onto each game's server list.
function applyRegion() {
  const region = REGIONS.find((r) => r.id === state.region);
  for (const g of GAMES) {
    const servers = state.data[g].servers;
    state.servers[g] = (servers.find((s) => s.utcOffset === region.utcOffset) || servers[0]).id;
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    tab: state.tab, cats: [...state.cats], region: state.region,
    showEstimated: state.showEstimated,
  }));
}

function setupControls() {
  document.querySelectorAll('input[name="cat"]').forEach((box) => {
    box.checked = state.cats.has(box.value);
    box.addEventListener('change', () => {
      if (box.checked) state.cats.add(box.value); else state.cats.delete(box.value);
      saveSettings();
      render();
    });
  });
  const sel = $('#region');
  for (const r of REGIONS) sel.add(new Option(r.label, r.id));
  sel.value = state.region;
  sel.addEventListener('change', () => {
    state.region = sel.value;
    applyRegion();
    saveSettings();
    render();
  });
  const est = $('#show-estimated');
  est.checked = state.showEstimated;
  est.addEventListener('change', () => {
    state.showEstimated = est.checked;
    saveSettings();
    render();
  });
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.game;
      saveSettings();
      render();
      scrollToToday();
    });
  });
  $('#jump-today').addEventListener('click', scrollToToday);
}

function range(now) {
  const from = startOfLocalDay(now) - PAST_DAYS * DAY;
  return { from, to: from + (PAST_DAYS + FUTURE_DAYS) * DAY };
}

function visibleItems(now) {
  const { from, to } = range(now);
  return GAMES
    .flatMap((g) => buildItems(state.data[g], state.servers[g], from, to))
    .filter((it) => state.cats.has(it.category))
    .filter((it) => state.showEstimated || it.status !== 'estimated');
}

function render() {
  const now = Date.now();
  const items = visibleItems(now);
  renderResets(now);
  renderQuick(items, now);
  renderTimeline(items, now);
}

// ---------- Daily reset countdowns ----------

function renderResets(now) {
  // Both games reset dailies at 04:00 server time, and both use the same region.
  const offset = REGIONS.find((r) => r.id === state.region).utcOffset;
  $('#resets').textContent = `Daily reset in ${humanDuration(nextDailyReset(offset, now) - now)}`;
}

// ---------- Quick view ----------

function renderQuick(items, now) {
  const { live, endingSoon, comingUp } = bucket(items, now);
  $('#count-live').textContent = live.length ? `(${live.length})` : '';
  fillList($('#list-live'), live, (i) => `${humanDuration(i.endMs - now)}<small>left</small>`, 'Nothing live with these filters.');
  fillList($('#list-ending'), endingSoon, (i) => `${humanDuration(i.endMs - now)}<small>left</small>`, 'Nothing ending in the next 3 days.');
  fillList($('#list-coming'), comingUp, (i) => `<small>in</small>${humanDuration(i.startMs - now)}`, 'Nothing new in the next 7 days.');
}

function fillList(ul, items, when, emptyText) {
  ul.replaceChildren();
  if (!items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = emptyText;
    ul.append(li);
    return;
  }
  for (const it of items) {
    const li = document.createElement('li');
    li.className = `card game-${it.game} cat-${it.category} ${it.status}`;
    li.tabIndex = 0;
    li.innerHTML = `
      <div class="card-main">
        <div class="card-top"><span class="tag">${GAME_LABEL[it.game]}</span><span class="cat">${CAT_LABEL[it.category]}</span>${it.status === 'estimated' ? '<span class="est">estimated</span>' : ''}</div>
        <div class="card-title"></div>
      </div>
      <div class="card-when">${when(it)}</div>`;
    li.querySelector('.card-title').textContent = displayTitle(it);
    li.addEventListener('click', () => showDetails(it));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') showDetails(it); });
    ul.append(li);
  }
}

function displayTitle(it) {
  const extra = (it.featured || []).filter((f) => f !== it.title);
  return extra.length ? `${it.title} · ${extra.join(', ')}` : it.title;
}

// ---------- Timeline ----------

function renderTimeline(items, now) {
  const { from, to } = range(now);
  const days = Math.round((to - from) / DAY);
  const width = days * DAY_PX;
  const x = (ms) => ((ms - from) / DAY) * DAY_PX;

  const root = $('#timeline');
  const scroll = root.scrollLeft;
  root.replaceChildren();

  const grid = document.createElement('div');
  grid.className = 'grid';
  grid.style.width = `${width}px`;

  // Day header
  const head = document.createElement('div');
  head.className = 'days';
  for (let i = 0; i < days; i++) {
    const dayMs = from + i * DAY;
    const d = new Date(dayMs);
    const cell = document.createElement('div');
    cell.className = 'day';
    if (d.getDay() === 0 || d.getDay() === 6) cell.classList.add('weekend');
    if (startOfLocalDay(now) === startOfLocalDay(dayMs)) cell.classList.add('today');
    cell.style.left = `${i * DAY_PX}px`;
    cell.style.width = `${DAY_PX}px`;
    cell.innerHTML = d.getDate() === 1 || i === 0
      ? `<b>${formatDay(dayMs).split(' ')[0]}</b>${d.getDate()}`
      : `${d.getDate()}`;
    head.append(cell);
  }
  grid.append(head);

  const g = state.tab;
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.game === g));
  });
  grid.className = `grid game-${g}`;
  grid.style.setProperty('--day', `${DAY_PX}px`);

  // Version row
  const patchRow = row('patch-row');
  for (const p of buildPatches(state.data[g], to)) {
    if (p.endMs < from || p.startMs > to) continue;
    const bar = makeBar(p, x, width, `patch ${p.status}`, `Version ${p.version}${p.projected ? ' (projected)' : ''}`);
    bar.removeAttribute('role');
    bar.tabIndex = -1;
    bar.title = `Version ${p.version}: ${formatDateTime(p.startMs)} – ${formatDateTime(p.endMs)}`;
    patchRow.append(bar);
  }
  grid.append(patchRow);

  const mine = items
    .filter((i) => i.game === g)
    .sort((a, b) => catOrder(a) - catOrder(b) || a.startMs - b.startMs);
  // Pack items into rows greedily: back-to-back items (like Phase I then
  // Phase II) share a row, separated by the bar inset.
  const rows = [];
  // Each endgame mode keeps its own row so cycles line up (Abyss, Theater...).
  const lane = (it) => (it.category === 'endgame' ? `endgame:${it.title.split(':')[0]}` : it.category);
  for (const it of mine) {
    let r = rows.find((rr) => rr.lane === lane(it) && rr.lastEnd <= it.startMs);
    if (!r) {
      const first = !rows.some((rr) => rr.cat === it.category);
      r = { cat: it.category, lane: lane(it), lastEnd: 0, el: row(first ? 'cat-start' : '') };
      rows.push(r);
    }
    r.lastEnd = it.endMs;
    const bar = makeBar(it, x, width, `cat-${it.category} ${it.status}`, displayTitle(it));
    bar.title = `${displayTitle(it)}${it.status === 'estimated' ? ' (estimated)' : ''}`;
    bar.addEventListener('click', () => showDetails(it));
    bar.addEventListener('keydown', (e) => { if (e.key === 'Enter') showDetails(it); });
    r.el.append(bar);
  }
  for (const r of rows) grid.append(r.el);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'timeline-empty';
    empty.textContent = 'Nothing to show with these filters.';
    grid.append(empty);
  }

  const past = document.createElement('div');
  past.className = 'past-shade';
  past.style.width = `${x(now)}px`;
  grid.append(past);

  const nowLine = document.createElement('div');
  nowLine.className = 'now-line';
  nowLine.style.left = `${x(now)}px`;
  grid.append(nowLine);

  root.append(grid);
  root.scrollLeft = scroll;
}

function catOrder(it) {
  return Object.keys(CAT_LABEL).indexOf(it.category);
}

function row(extra = '') {
  const r = document.createElement('div');
  r.className = `row ${extra}`.trim();
  return r;
}

function makeBar(it, x, width, cls, text) {
  const left = Math.max(0, x(it.startMs)) + BAR_INSET;
  const right = Math.min(width, x(it.endMs)) - BAR_INSET;
  const bar = document.createElement('div');
  bar.setAttribute('role', 'button');
  bar.tabIndex = 0;
  bar.className = `bar ${cls}`;
  bar.style.left = `${left}px`;
  bar.style.width = `${Math.max(4, right - left)}px`;
  // Keep the timeline from jumping when a partly hidden bar gets focus on click.
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  const span = document.createElement('span');
  span.textContent = text;
  bar.append(span);
  return bar;
}

function scrollToToday() {
  const root = $('#timeline');
  root.scrollLeft = Math.max(0, PAST_DAYS * DAY_PX - 3 * DAY_PX);
}

// ---------- Details dialog ----------

function showDetails(it) {
  const body = $('#details-body');
  const server = state.data[it.game].servers.find((s) => s.id === state.servers[it.game]);
  const now = Date.now();
  let status;
  if (it.endMs <= now) status = 'Ended';
  else if (it.startMs <= now) status = `Live · ends in ${humanDuration(it.endMs - now)}`;
  else status = `Starts in ${humanDuration(it.startMs - now)}`;

  body.innerHTML = `
    <p class="d-game game-${it.game}">${state.data[it.game].name}${it.version ? ` · Version ${it.version}` : ''}</p>
    <h3 class="d-title"></h3>
    <p class="d-featured"></p>
    <p><span class="pill cat-${it.category}">${CAT_LABEL[it.category]}</span>
       <span class="pill ${it.status}">${it.status === 'confirmed' ? 'Confirmed' : 'Estimated'}</span></p>
    <p class="d-status">${status}</p>
    <dl>
      <dt>Starts</dt><dd>${formatDateTime(it.startMs)} <small>(${BASIS_LABEL[it.startBasis] || ''})</small></dd>
      <dt>Ends</dt><dd>${formatDateTime(it.endMs)} <small>(${BASIS_LABEL[it.endBasis] || ''})</small></dd>
      <dt>Server</dt><dd>${server.label} (UTC${server.utcOffset})</dd>
    </dl>
    <p class="d-notes"></p>
    <p class="d-actions">
      ${it.source ? '<a class="d-source" target="_blank" rel="noopener">Source</a>' : ''}
      <button type="button" class="d-ics">Add to calendar (.ics)</button>
    </p>`;
  body.querySelector('.d-title').textContent = it.title;
  body.querySelector('.d-featured').textContent = it.featured?.length ? `Featured: ${it.featured.join(', ')}` : '';
  body.querySelector('.d-notes').textContent = it.notes || '';
  if (it.source) body.querySelector('.d-source').href = it.source;
  body.querySelector('.d-ics').addEventListener('click', () => downloadIcs(it, server));
  $('#details').showModal();
}

function downloadIcs(it, server) {
  const ics = toIcs(it, `${state.data[it.game].name} (${server.label} server)`);
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${it.id}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

main().catch((err) => {
  console.error(err);
  document.querySelector('main').insertAdjacentHTML(
    'afterbegin',
    '<p class="error">Couldn\'t load calendar data. If you opened index.html directly, serve the folder instead (for example <code>python3 -m http.server</code>).</p>',
  );
});
