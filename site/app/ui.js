// Shared UI bits: bottom nav and time/date formatters.
import { h } from './dom.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/></svg>';

export function sessionNoLabel(n) { return 'No. ' + String(n).padStart(4, '0'); }

// ── Records ──────────────────────────────────────────────────────────────────
// The award mark and the one way a record is written anywhere in the app:
// the medal and the type, then what the record is made of, its value, and
// the record it beat. Rules and types: rollups.js recordMoments.
export const MEDAL_ICON = '<svg class="medal-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.3 9.4 3.8 15l2.5-1.1L8 15.7l1.7-1.8 2.5 1.1-1.5-5.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="8" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="6" r="1.7" fill="currentColor"/></svg>';

export function medal() { return h('span', { class: 'medal', html: MEDAL_ICON }); }

// A record's value as the lifter reads it: a duration as m:ss, anything else a number.
export function recordValue(rec, v = rec.value) {
  return rec.type === 'Duration' ? fmtDuration(v) : Number(v).toLocaleString();
}

// "Aug 29", with the year only when it is not this year.
export function fmtShortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  const y = +m[1];
  return `${MONTHS[+m[2] - 1]} ${+m[3]}${y !== new Date().getFullYear() ? ` ’${String(y).slice(2)}` : ''}`;
}

// One record as a two-line block: name, then "lead · of · value · was X".
export function recordLine(rec, { lead = '', was = true } = {}) {
  const of = h('div', { class: 'rl-of' });
  const parts = [lead, rec.of].filter(Boolean);
  if (parts.length) of.append(parts.join(' · ') + ' · ');
  of.append(h('b', {}, recordValue(rec)));
  if (was && rec.was != null) of.append(` · was ${recordValue(rec, rec.was)}`);
  return h('div', { class: 'rl' }, h('div', { class: 'rl-name' }, medal(), rec.type), of);
}

// ── Overlays ─────────────────────────────────────────────────────────────────
// Every sheet and popover is mounted here, so there is one list of what is
// open. The router (main.js) keeps a history entry for each, which is what lets
// the back gesture close the top one and nothing else.
const overlays = []; // close functions, the top one last
let overlaysChanged = () => {};

export function onOverlaysChanged(fn) { overlaysChanged = fn; }
export function overlayCount() { return overlays.length; }
export function closeOverlaysAbove(n) { while (overlays.length > n) overlays[overlays.length - 1](); }
// A popover sits inside its screen, so it leaves when that screen is redrawn.
export function closeOverlaysIn(node) { for (const close of [...overlays]) if (node.contains(close.el)) close(); }

// Mount an overlay and get back the one function that closes it.
export function openOverlay(el, { parent = document.body, escape = false } = {}) {
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => {
    const i = overlays.indexOf(close);
    if (i < 0) return;
    overlays.splice(i, 1);
    el.remove();
    document.removeEventListener('keydown', onKey);
    overlaysChanged();
  };
  if (escape) document.addEventListener('keydown', onKey);
  parent.appendChild(el);
  close.el = el;
  overlays.push(close);
  overlaysChanged();
  return close;
}

// A bottom sheet over a dimmed screen; a tap outside it or Escape closes it.
// `build` is handed the close function and returns the sheet element.
export function openSheet(build) {
  const overlay = h('div', { class: 'sheet-overlay', onClick: (e) => { if (e.target === overlay) close(); } });
  const sheet = build(() => close());
  overlay.append(sheet);
  const close = openOverlay(overlay, { escape: true });
  return sheet;
}

// The session's records as a bottom sheet: the handle ("4 records") opens
// this from the feed card and the session rollup. One row per record with
// the exercise in the composition line, the value and the prior on the right.
export function openRecordsSheet(doc, recs) {
  const s = doc.session;
  const n = recs.length;
  const rows = recs.map((r) => h('div', { class: 'rs-row' },
    h('div', { class: 'rs-l' },
      h('div', { class: 'rs-name' }, medal(), r.type),
      h('div', { class: 'rs-of' }, [r.ex || s.split_type || 'Session', r.of].filter(Boolean).join(' · '))),
    h('div', { class: 'rs-r' },
      h('div', { class: 'rs-val' }, recordValue(r)),
      r.was != null ? h('div', { class: 'rs-date' }, `was ${recordValue(r, r.was)} · ${fmtShortDate(r.wasDate)}`) : null)));
  openSheet((close) => h('div', { class: 'rec-sheet' },
    h('div', { class: 'rec-grab' }),
    h('div', { class: 'rec-sheet-h' },
      h('span', { class: 't' }, medal(), `${formatLongDate(s.started_at)}${s.split_type ? ' · ' + s.split_type : ''} · ${n} record${n === 1 ? '' : 's'}`),
      h('button', { class: 'rec-close', onClick: close }, 'Close')),
    h('div', { class: 'rec-sheet-sub' }, 'Lifetime. A match is not a record.'),
    h('div', { class: 'rec-sheet-list' }, ...rows)));
}

export function bottomNav(active, ctx) {
  const item = (key, icon, label, onClick) =>
    h('div', { class: 'nav-item' + (active === key ? ' active' : ''), onClick: onClick || null },
      h('span', { class: 'nav-icon', html: icon }), label);
  return h('div', { class: 'bottom-nav' },
    item('feed', '&#9776;', 'Feed', () => ctx.router.tab('feed')),
    item('stats', '&#9638;', 'Stats', () => ctx.router.tab('stats')),
    item('library', '&#9636;', 'Exercises', () => ctx.router.tab('library')),
    item('more', '&#9881;', 'More', () => ctx.router.tab('more')),
  );
}

// ── Bodyweight ─────────────────────────────────────────────────────────────
// The latest value lives in localStorage as a fast synchronous cache; every
// save also appends to the dated weigh-in log in the store (one entry per
// day), which rides the carton so derived views can use the bodyweight that
// was true when a set was logged.
export function getBodyweight() {
  try {
    const b = JSON.parse(localStorage.getItem('atomic-bodyweight'));
    return b && b.v > 0 ? b : null;
  } catch (_) { return null; }
}

// ── Weight recommendations ─────────────────────────────────────────────────
// The master switch is a device setting, like the theme. One lift's own
// silence rides its profile instead (library.js setNextHidden).
export function recsOn() {
  try { return localStorage.getItem('atomic-recs') !== 'off'; }
  catch (_) { return true; }
}

export function setRecsOn(on) {
  try {
    if (on) localStorage.removeItem('atomic-recs');
    else localStorage.setItem('atomic-recs', 'off');
  } catch (_) { /* device pref only */ }
}

// ── Speed unit ─────────────────────────────────────────────────────────────
// mph or km/h for the speed of timed work. A device setting, like the theme,
// and null until someone picks: a speed already in the record carries its own
// unit, so the logging row can follow the record until then.
export function speedUnit() {
  try {
    const u = localStorage.getItem('atomic-speed-unit');
    return u === 'mph' || u === 'kmh' ? u : null;
  } catch (_) { return null; }
}

export function setSpeedUnit(u) {
  try { localStorage.setItem('atomic-speed-unit', u === 'kmh' ? 'kmh' : 'mph'); }
  catch (_) { /* device pref only */ }
}

export const speedUnitLabel = (u) => (u === 'kmh' ? 'km/h' : 'mph');

// The settings of a timed set as one phrase, incline first: "6% · 3 mph".
// Empty when the set carries neither.
export function fmtSettings(s) {
  if (!s) return '';
  const parts = [];
  if (s.incline != null) parts.push(`${s.incline}%`);
  if (s.speed != null) parts.push(`${s.speed} ${speedUnitLabel(s.speedUnit)}`);
  return parts.join(' · ');
}

// ── Standards lens: sex + age ──────────────────────────────────────────────
// Device-side viewer settings (localStorage). They parameterize which
// published reference table a derived view reads; they are not part of the
// training record and never ride the carton.
export function getSex() {
  try {
    const s = localStorage.getItem('atomic-sex');
    return s === 'male' || s === 'female' ? s : null;
  } catch (_) { return null; }
}

export function getAge() {
  try {
    const a = parseInt(localStorage.getItem('atomic-age'), 10);
    return a > 0 && a < 120 ? a : null;
  } catch (_) { return null; }
}

// These boxes come filled with the saved number: a tap selects it, so typing
// replaces it.
const selectAll = (e) => e.target.select();

export function standardsLensCard() {
  const chips = {};
  const select = (key) => {
    try {
      if (getSex() === key) { localStorage.removeItem('atomic-sex'); key = null; }
      else localStorage.setItem('atomic-sex', key);
    } catch (_) { /* device pref only */ }
    for (const k of Object.keys(chips)) chips[k].classList.toggle('on', k === key);
  };
  for (const s of ['male', 'female']) {
    chips[s] = h('button', { class: 'bw-unit sex-chip', onClick: () => select(s) }, s === 'male' ? 'Male' : 'Female');
  }
  const cur = getSex();
  if (cur) chips[cur].classList.add('on');
  const age = h('input', {
    class: 'bw-input', type: 'number', inputmode: 'numeric', placeholder: 'Age (optional)',
    value: getAge() ? String(getAge()) : '',
    onFocus: selectAll,
    onChange: (e) => {
      const a = parseInt(e.target.value, 10);
      try {
        if (a > 0 && a < 120) localStorage.setItem('atomic-age', String(a));
        else localStorage.removeItem('atomic-age');
      } catch (_) { /* device pref only */ }
    },
  });
  return h('div', { class: 'st-card bw-card' },
    h('div', { class: 'bw-row' }, chips.male, chips.female, age),
    h('div', { class: 'bw-sub' }, 'Only used to pick which published strength table your lifts are compared against. Age waits for age-graded tables. This device only.'));
}

export function bodyweightCard(ctx) {
  const cur = getBodyweight();
  let unit = cur ? cur.unit : 'lbs';
  const input = h('input', {
    class: 'bw-input', type: 'number', inputmode: 'decimal',
    placeholder: 'Bodyweight', value: cur ? String(cur.v) : '',
    onFocus: selectAll,
  });
  const unitBtns = {};
  const setUnit = (u) => {
    unit = u;
    unitBtns.lbs.classList.toggle('on', u === 'lbs');
    unitBtns.kg.classList.toggle('on', u === 'kg');
  };
  unitBtns.lbs = h('button', { class: 'bw-unit', onClick: () => setUnit('lbs') }, 'lbs');
  unitBtns.kg = h('button', { class: 'bw-unit', onClick: () => setUnit('kg') }, 'kg');
  const saved = h('div', { class: 'bw-sub' },
    cur ? `On record: ${cur.v} ${cur.unit} (${cur.at})` : 'Not set yet.');
  const save = h('button', {
    class: 'bw-save',
    onClick: async () => {
      const v = parseFloat(input.value);
      if (!(v > 0)) { toast('Enter a number'); return; }
      const today = new Date().toISOString().slice(0, 10);
      try {
        localStorage.setItem('atomic-bodyweight', JSON.stringify({ v, unit, at: today }));
      } catch (_) { /* cache only */ }
      if (ctx && ctx.store) await ctx.store.saveBodyweight({ date: today, v, unit });
      toast('Bodyweight saved');
      history.back();
    },
  }, 'Save');
  setUnit(unit);
  return h('div', { class: 'st-card bw-card' },
    h('div', { class: 'bw-row' }, input, unitBtns.lbs, unitBtns.kg),
    h('div', { class: 'bw-sub' }, 'Weigh in the morning, after the bathroom, before coffee. Same conditions every time.'),
    save, saved);
}

// Wall-clock date/time parsed straight from the stored local-offset ISO, so it
// shows when it was logged regardless of the viewer's current timezone.
export function formatLongDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  const y = +m[1]; const mo = +m[2] - 1; const d = +m[3];
  return `${DAYS[new Date(y, mo, d).getDay()]} · ${MONTHS[mo]} ${d}, ${y}`;
}

export function formatTime(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(iso || '');
  if (!m) return '';
  let h = +m[1]; const min = m[2];
  const ap = h < 12 ? 'AM' : 'PM';
  h = h % 12 || 12;
  return `${h}:${min} ${ap}`;
}

// Duration in seconds → compact clock string: 30 → "0:30", 2700 → "45:00",
// 3720 → "1:02:00".
export function fmtDuration(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const hh = Math.floor(sec / 3600);
  const mm = Math.floor((sec % 3600) / 60);
  const ss = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

// A second tap on Log lands on whatever has just slid under the thumb, which is
// the new row's own controls. They ignore taps for this long after the row is
// logged. A stopgap until Log stays in one place.
const HOLD_MS = 700;
const heldUntil = new WeakMap();
export function holdRow(row) { heldUntil.set(row, performance.now() + HOLD_MS); }
export function rowHeld(row) { return performance.now() < (heldUntil.get(row) || 0); }

export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
}
