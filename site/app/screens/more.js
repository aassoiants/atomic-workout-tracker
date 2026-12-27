// More: app-level tools that don't belong on the feed. Logging holds the
// weight recommendation switch, Units the speed unit, Bodyweight feeds derived
// views like strength standards, Appearance holds the theme picker.
import { h } from '../dom.js';
import { bottomNav, bodyweightCard, standardsLensCard, toast, recsOn, setRecsOn, speedUnit, setSpeedUnit, speedUnitLabel } from '../ui.js';
import { setNextHidden } from './library.js';

const THEMES = [
  { key: 'volt',  name: 'Volt',  sub: 'the original', dots: ['#0A0A0F', '#CAFF33', '#00E5FF'] },
  { key: 'berry', name: 'Pink',  sub: 'berry dusk',   dots: ['#1C0913', '#FF6FAE', '#FF9E6B'] },
];
const THEME_COLOR = { volt: '#0A0A0F', berry: '#1C0913' };

function currentTheme() {
  try { return localStorage.getItem('atomic-theme') === 'berry' ? 'berry' : 'volt'; }
  catch (_) { return 'volt'; }
}

function applyTheme(key) {
  if (key === 'volt') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', key);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLOR[key]);
  try {
    if (key === 'volt') localStorage.removeItem('atomic-theme');
    else localStorage.setItem('atomic-theme', key);
  } catch (_) { /* device pref only */ }
}

function appearanceCard() {
  const chips = {};
  const select = (key) => {
    applyTheme(key);
    for (const k of Object.keys(chips)) chips[k].classList.toggle('sel', k === key);
    toast(key === 'volt' ? 'Volt is back' : 'Pink mode on');
  };
  for (const t of THEMES) {
    chips[t.key] = h('button', { class: 'theme-chip', onClick: () => select(t.key) },
      h('div', { class: 'chip-dots' }, ...t.dots.map((c) => h('i', { style: `background:${c}` }))),
      h('div', { class: 'chip-name' }, t.name),
      h('div', { class: 'chip-sub' }, t.sub));
  }
  chips[currentTheme()].classList.add('sel');
  return h('div', { class: 'st-card bw-card' },
    h('div', { class: 'theme-row' }, ...THEMES.map((t) => chips[t.key])),
    h('div', { class: 'bw-sub' }, 'Applies right away, this device only. Your record never changes, only the paint.'));
}

// The master switch for this device, and the lifts silenced from their own
// card, each with its way back.
function loggingCard(ctx, silenced) {
  const state = h('div', { class: 'rec-state' });
  const toggle = h('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-label': 'Weight recommendations',
    onClick: () => { setRecsOn(!recsOn()); draw(); },
  });
  const head = h('div', { class: 'sil-head' }, 'Silenced lifts');
  const list = h('div');
  function draw() {
    const on = recsOn();
    const n = list.childElementCount;
    toggle.setAttribute('aria-checked', String(on));
    state.textContent = !on ? 'Off on every exercise'
      : n ? `On, with ${n} lift${n === 1 ? '' : 's'} silenced` : 'On';
    head.hidden = !n;
    list.hidden = !n;
  }
  for (const p of silenced) {
    const name = p.display_name || p.name;
    const row = h('div', { class: 'sil-row' },
      h('span', {}, name),
      h('button', {
        class: 'sil-show', type: 'button', 'aria-label': `Show again: ${name}`,
        onClick: async () => { await setNextHidden(ctx.store, p.name, false); row.remove(); draw(); },
      }, 'Show again'));
    list.append(row);
  }
  draw();
  return h('div', { class: 'st-card bw-card' },
    h('div', { class: 'rec-row' },
      h('div', { class: 'rec-main' }, h('div', { class: 'rec-name' }, 'Weight recommendations'), state),
      toggle),
    head, list,
    h('div', { class: 'bw-sub' }, 'The switch is for this device. Silenced lifts follow your record.'));
}

// A unit is picked here, never guessed from another unit. Today that is the
// speed of timed work; the choice is for this device and for new entries.
function unitsCard() {
  const btns = {};
  const select = (u) => {
    setSpeedUnit(u);
    for (const k of Object.keys(btns)) {
      btns[k].classList.toggle('on', k === u);
      btns[k].setAttribute('aria-pressed', String(k === u));
    }
  };
  const cur = speedUnit() || 'mph';
  for (const u of ['mph', 'kmh']) {
    btns[u] = h('button', {
      class: 'bw-unit' + (u === cur ? ' on' : ''), type: 'button', 'aria-pressed': String(u === cur),
      onClick: () => select(u),
    }, speedUnitLabel(u));
  }
  return h('div', { class: 'st-card bw-card' },
    h('div', { class: 'rec-row' },
      h('div', { class: 'rec-main' }, h('div', { class: 'rec-name' }, 'Speed')),
      btns.mph, btns.kmh),
    h('div', { class: 'bw-sub' }, 'For the speed of timed work, like a treadmill walk. This device only. A speed already logged keeps the unit it was logged in.'));
}

export async function renderMore(ctx) {
  const silenced = (await ctx.store.allProfiles())
    .filter((p) => p.next_hidden)
    .sort((a, b) => a.name.localeCompare(b.name));
  const scroll = h('div', { class: 'screen-scroll' },
    h('div', { class: 'feed-head' }, h('div', { class: 'feed-label' }, 'Logging')),
    loggingCard(ctx, silenced),
    h('div', { class: 'feed-head', style: 'margin-top:22px' }, h('div', { class: 'feed-label' }, 'Units')),
    unitsCard(),
    h('div', { class: 'feed-head', style: 'margin-top:22px' }, h('div', { class: 'feed-label' }, 'Appearance')),
    appearanceCard(),
    h('div', { class: 'feed-head', style: 'margin-top:22px' }, h('div', { class: 'feed-label' }, 'Bodyweight')),
    bodyweightCard(ctx),
    h('div', { class: 'feed-head', style: 'margin-top:22px' }, h('div', { class: 'feed-label' }, 'Standards lens')),
    standardsLensCard());
  return h('div', { class: 'screen' }, scroll, bottomNav('more', ctx));
}
