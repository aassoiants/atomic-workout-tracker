// Share a session as a self-contained image. The card mirrors the "quiet dark"
// design and is generated live from the WODIS doc — never stored. The card's CSS
// lives here as a string so it can be inlined into the SVG at capture time
// (external stylesheets don't apply inside an <svg><foreignObject>).
import { h } from './dom.js';
import { sessionTonnage, sessionSetCount, sessionReps, sessionNumber, setTonnage, exerciseSetSummary } from './model.js';
import { toast, fmtDuration, fmtSettings, MEDAL_ICON, recordValue } from './ui.js';
import { recordMoments } from './rollups.js';

const X = '×';      // ×
const DROP = '↳';   // ↳
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SHARE_CARD_CSS = `
.share-card, .share-card * { box-sizing: border-box; margin: 0; padding: 0; }
.share-card {
  --shc-bg:#15161A; --shc-ink:#ECEDE8; --shc-mut:#A6A8A0; --shc-mut2:#9A9C94;
  --shc-faint:rgba(255,255,255,0.07); --shc-faint2:rgba(255,255,255,0.05);
  --shc-volt:#CAFF33; --shc-fail:#C9A24B;
  --shc-mono:ui-monospace,'Cascadia Code','Consolas',monospace;
  width:414px; background:var(--shc-bg); color:var(--shc-ink);
  border:1px solid var(--shc-faint); border-radius:18px; padding:24px 24px 18px;
  font-family:'Outfit','Segoe UI',system-ui,sans-serif; -webkit-font-smoothing:antialiased;
}
.share-card.dense { width:556px; }
.shc-head { display:flex; align-items:center; gap:11px; }
.shc-tick { width:3px; height:19px; background:var(--shc-volt); border-radius:1.5px; flex:none; }
.shc-date { flex:1; font-size:16px; font-weight:600; }
.shc-no { font-family:var(--shc-mono); font-size:11px; letter-spacing:0.14em; color:var(--shc-mut2); }
.shc-stats { display:flex; gap:30px; margin:22px 0 24px; }
.shc-v { font-size:23px; font-weight:600; line-height:1; font-variant-numeric:tabular-nums; }
.shc-v.shc-accent { color:var(--shc-volt); }
.shc-l { font-family:var(--shc-mono); font-size:11px; letter-spacing:0.13em; text-transform:uppercase; color:var(--shc-mut2); margin-top:7px; }
.shc-loghead { display:flex; align-items:baseline; padding-bottom:8px; border-bottom:1px solid var(--shc-faint);
  font-family:var(--shc-mono); font-size:11px; letter-spacing:0.18em; text-transform:uppercase; color:var(--shc-mut2); }
.shc-loghead-r { margin-left:auto; letter-spacing:0.13em; }
.shc-exlist { display:grid; grid-template-columns:minmax(0,1fr); }
.share-card.dense .shc-exlist { grid-template-columns:minmax(0,1fr) minmax(0,1fr); column-gap:26px; grid-auto-flow:column; }
.shc-ex-no { font-family:var(--shc-mono); font-size:11px; color:var(--shc-mut2); font-variant-numeric:tabular-nums; min-width:13px; }
.shc-ex { padding:11px 0; border-bottom:1px solid var(--shc-faint2); break-inside:avoid; }
.shc-ex-top { display:flex; align-items:baseline; gap:10px; }
.shc-ex-name { flex:1; font-size:15px; font-weight:600; }
.share-card.dense .shc-ex-name { font-size:13px; }
.shc-ex-vol { font-family:var(--shc-mono); font-size:12px; color:var(--shc-mut); font-variant-numeric:tabular-nums; white-space:nowrap; }
.shc-ex-sets { font-family:var(--shc-mono); font-size:12.5px; color:var(--shc-mut); margin-top:5px; line-height:1.5; font-variant-numeric:tabular-nums; }
.share-card.dense .shc-ex-sets { font-size:11px; }
.shc-tok { white-space:nowrap; }
.shc-drop { color:var(--shc-volt); }
.shc-flag { font-size:11px; }
.shc-failed { color:var(--shc-fail); }
.shc-empty { font-style:italic; color:var(--shc-mut2); }
.shc-foot { margin-top:16px; }
.share-card .medal-svg { width:1em; height:1em; vertical-align:-0.12em; color:var(--shc-volt); }
.shc-stat-rec .shc-v { color:var(--shc-volt); display:flex; align-items:center; gap:6px; height:1em; }
.shc-stat-rec .shc-v .medal-svg { width:0.78em; height:0.78em; vertical-align:0; }
.shc-ex-name .medal-svg { margin-right:5px; }
.shc-rechead { display:flex; align-items:baseline; margin-top:18px; padding-bottom:8px; border-bottom:1px solid var(--shc-faint);
  font-family:var(--shc-mono); font-size:11px; letter-spacing:0.18em; text-transform:uppercase; color:var(--shc-mut2); }
.shc-rechead-r { margin-left:auto; letter-spacing:0.13em; }
.shc-reclist { display:grid; grid-template-columns:minmax(0,1fr); }
.share-card.dense .shc-reclist { grid-template-columns:minmax(0,1fr) minmax(0,1fr); column-gap:26px; grid-auto-flow:column; }
.shc-rec { padding:9px 0; border-bottom:1px solid var(--shc-faint2); break-inside:avoid; }
.shc-rec-ex { font-size:14px; font-weight:600; display:flex; align-items:center; gap:6px; }
.share-card.dense .shc-rec-ex { font-size:12.5px; }
.shc-rec-l { font-family:var(--shc-mono); font-size:12px; color:var(--shc-mut); margin-top:4px; line-height:1.55; font-variant-numeric:tabular-nums; }
.share-card.dense .shc-rec-l { font-size:11px; }
.shc-rec-l b { color:var(--shc-ink); font-weight:600; }
.shc-rec-l .v { color:var(--shc-volt); font-weight:600; }
.shc-rec-l .sep { color:var(--shc-mut2); padding:0 5px; }
.shc-mark { font-size:12px; font-weight:400; letter-spacing:0.04em; color:var(--shc-mut2); }
.shc-mark b { color:var(--shc-ink); font-weight:600; }
`;

function fmtDate(iso) {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} · ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}
function esc(str) {
  return String(str).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function exerciseTonnage(ex) {
  return ex.sets.reduce((t, s) => t + setTonnage(s), 0);
}
// Set qualifiers grouped in one bracket so they read as part of their set,
// e.g. "40×12 (1 partial)" or "80×6 (2 assisted, 1 failed)".
function flagsToken(g) {
  const parts = [];
  if (g.assisted) parts.push(`${g.assisted} assisted`);
  if (g.partial) parts.push(`${g.partial} partial`);
  if (g.failed) parts.push(`<span class="shc-failed">${g.failed} failed</span>`);
  return parts.length ? `<span class="shc-tok shc-flag">(${parts.join(', ')})</span>` : '';
}
function setTokens(set) {
  const toks = [`<span class="shc-tok">${set.load}${X}${set.reps}</span>`];
  const f = flagsToken(set);
  if (f) toks.push(f);
  for (const d of set.drops) {
    toks.push(`<span class="shc-tok shc-drop">${DROP}${d.load}${X}${d.reps}</span>`);
    const df = flagsToken(d);
    if (df) toks.push(df);
  }
  return toks.join(' ');
}
function exSetsHtml(ex) {
  const summary = exerciseSetSummary(ex);
  if (!summary.length) return '<span class="shc-empty">No sets logged</span>';
  // Runs of equal durations at the same settings collapse to one token ("8 × 0:20").
  const out = [];
  for (const g of summary) {
    if (g.duration) {
      const cfg = fmtSettings(g.settings);
      const last = out[out.length - 1];
      if (last && last.dur === g.duration && last.cfg === cfg) { last.n += 1; continue; }
      out.push({ dur: g.duration, n: 1, cfg });
    } else {
      out.push({ html: setTokens(g) });
    }
  }
  return out
    .map((o) => (o.dur != null
      ? `<span class="shc-tok">${o.n > 1 ? o.n + ' ' + X + ' ' : ''}${fmtDuration(o.dur)}</span>`
        + (o.cfg ? ` <span class="shc-tok shc-flag">${esc(o.cfg)}</span>` : '')
      : o.html))
    .join(', ');
}

// Build the share-card element from a WODIS doc. `number` is the optional
// session ordinal (e.g. 324) shown as "NO. 0324".
// Records on the card: a stat beside the others, a medal on the exercise
// that took one, and a block under the log grouped by exercise with type and
// value only (the composition is already in the log; the prior stays off
// the card, owner's call 2026-10-06).
function recordsHtml(doc, records) {
  if (!records.length) return '';
  const order = doc.session.exercises.map((e) => e.display_name);
  const groups = new Map();
  for (const r of records) {
    const g = r.ex || (doc.session.split_type || 'Session');
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  }
  const sorted = [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  const items = sorted.map(([name, list]) => `
    <div class="shc-rec">
      <div class="shc-rec-ex">${MEDAL_ICON}${esc(name)}</div>
      <div class="shc-rec-l">${list.map((r) => `<b>${esc(r.type)}</b> <span class="v">${esc(recordValue(r))}</span>`).join('<span class="sep">·</span>')}</div>
    </div>`).join('');
  const dense = doc.session.exercises.length > 6;
  return `
    <div class="shc-rechead"><span>Records</span><span class="shc-rechead-r">${records.length} lifetime</span></div>
    <div class="shc-reclist"${dense ? ` style="grid-template-rows:repeat(${Math.ceil(sorted.length / 2)},auto)"` : ''}>${items}</div>`;
}

export function buildShareCard(doc, { number, records = [] } = {}) {
  const s = doc.session;
  const unit = s.load_unit;
  const dense = s.exercises.length > 6;
  const recorded = new Set(records.map((r) => r.ex));
  const rows = s.exercises.map((ex, i) => `
    <div class="shc-ex">
      <div class="shc-ex-top">
        ${dense ? `<span class="shc-ex-no">${i + 1}</span>` : ''}
        <span class="shc-ex-name">${recorded.has(ex.display_name) ? MEDAL_ICON : ''}${esc(ex.display_name)}</span>
        <span class="shc-ex-vol">${exerciseTonnage(ex).toLocaleString()}</span>
      </div>
      <div class="shc-ex-sets">${exSetsHtml(ex)}</div>
    </div>`).join('');

  const card = h('div', { class: 'share-card' + (dense ? ' dense' : '') });
  card.innerHTML = `
    <div class="shc-head">
      <span class="shc-tick"></span>
      <span class="shc-date">${fmtDate(s.started_at)}</span>
      ${number ? `<span class="shc-no">NO. ${String(number).padStart(4, '0')}</span>` : ''}
    </div>
    <div class="shc-stats">
      <div class="shc-stat"><div class="shc-v shc-accent">${sessionTonnage(doc).toLocaleString()}</div><div class="shc-l">${unit} volume</div></div>
      <div class="shc-stat"><div class="shc-v">${sessionSetCount(doc)}</div><div class="shc-l">sets</div></div>
      <div class="shc-stat"><div class="shc-v">${sessionReps(doc)}</div><div class="shc-l">reps</div></div>
      ${records.length ? `<div class="shc-stat shc-stat-rec"><div class="shc-v">${MEDAL_ICON}${records.length}</div><div class="shc-l">record${records.length === 1 ? '' : 's'}</div></div>` : ''}
    </div>
    <div class="shc-loghead"><span>Session log</span><span class="shc-loghead-r">Vol · ${unit}</span></div>
    <div class="shc-exlist"${dense ? ` style="grid-template-rows:repeat(${Math.ceil(s.exercises.length / 2)},auto)"` : ''}>${rows}</div>
    ${recordsHtml(doc, records)}
    <div class="shc-foot"><span class="shc-mark"><b>Atomic</b> Workout Tracker</span></div>`;
  return card;
}

let cssInjected = false;
function ensureCss() {
  if (cssInjected) return;
  const style = document.createElement('style');
  style.id = 'share-card-css';
  style.textContent = SHARE_CARD_CSS;
  document.head.appendChild(style);
  cssInjected = true;
}

// Show the generated card in an overlay with a Share/Save action.
export async function openSharePreview(ctx, doc) {
  ensureCss();
  let number; let records = [];
  try {
    const all = await ctx.store.allSessions();
    number = sessionNumber(all, doc);
    const docs = all.some((d) => d.session.id === doc.session.id) ? all.map((d) => (d.session.id === doc.session.id ? doc : d)) : [...all, doc];
    records = recordMoments(docs).bySession.get(doc.session.id) || [];
  } catch (_) { /* ordinal and records are optional */ }

  const card = buildShareCard(doc, { number, records });
  const frame = h('div', { class: 'share-card-frame' }, card);
  const overlay = h('div', { class: 'share-overlay', onClick: (e) => { if (e.target === overlay) close(); } });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  // Phones get a native share sheet; desktop gets clipboard-copy (paste into
  // chat) as the primary, with a plain download as the fallback.
  const canNativeShare = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'])], 'a.png', { type: 'image/png' })] })); }
    catch (_) { return false; }
  })();
  const primary = canNativeShare
    ? h('button', { class: 'share-save', onClick: () => shareNative(card, doc) }, 'Share')
    : h('button', { class: 'share-save', onClick: () => copyImage(card) }, 'Copy image');
  const secondary = canNativeShare
    ? h('button', { class: 'share-cancel', onClick: () => copyImage(card) }, 'Copy')
    : h('button', { class: 'share-cancel', onClick: () => downloadImage(card, doc) }, 'Download');

  overlay.append(h('div', { class: 'share-sheet' },
    frame,
    h('div', { class: 'share-actions' },
      h('button', { class: 'share-cancel', onClick: close }, 'Close'),
      secondary,
      primary)));
  document.body.appendChild(overlay);

  // Scale the full-size card down to fit the viewport for preview.
  requestAnimationFrame(() => {
    const avail = Math.min(window.innerWidth - 40, 600);
    const w = card.offsetWidth;
    if (w > avail) {
      const sc = avail / w;
      card.style.transformOrigin = 'top left';
      card.style.transform = `scale(${sc})`;
      frame.style.width = `${Math.round(w * sc)}px`;
      frame.style.height = `${Math.round(card.offsetHeight * sc)}px`;
    }
  });
}

// Rasterize the card to a PNG (zero-dependency: serialize to an SVG
// <foreignObject> with inlined CSS, draw to a canvas, export a blob) and hand
// it to the OS share sheet, falling back to a download.
// NOTE: the foreignObject→canvas path and web-font rendering must be verified
// on a real Android device before we trust it (tied to the PWA deploy, todo #10).
async function captureBlob(card) {
  const w = card.offsetWidth;
  const ht = card.offsetHeight;
  const scale = 3;
  const xml = new XMLSerializer().serializeToString(card);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${ht}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml"><style>${SHARE_CARD_CSS}</style>${xml}</div>` +
    `</foreignObject></svg>`;
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('render failed'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = ht * scale;
  const cx = canvas.getContext('2d');
  cx.scale(scale, scale);
  cx.drawImage(img, 0, 0);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'));
}

function fileName(doc) { return `atomic-${doc.session.id.slice(0, 8)}.png`; }

// Capture at full resolution (un-scale the on-screen preview first), then restore.
async function withFullRes(card, fn) {
  const prev = card.style.transform;
  card.style.transform = 'none';
  try { return await fn(); } finally { card.style.transform = prev; }
}

// Copy the image to the clipboard so it can be pasted straight into a chat.
async function copyImage(card) {
  try {
    const blob = await withFullRes(card, () => captureBlob(card));
    if (!navigator.clipboard || !window.ClipboardItem) throw new Error('clipboard unavailable');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Image copied. Paste it into your chat');
  } catch (_) {
    toast('Copy not supported here. Use Download');
  }
}

// Hand the image to the OS share sheet (phones).
async function shareNative(card, doc) {
  try {
    const blob = await withFullRes(card, () => captureBlob(card));
    await navigator.share({ files: [new File([blob], fileName(doc), { type: 'image/png' })], title: 'Atomic session' });
  } catch (err) {
    if (err && err.name === 'AbortError') return; // user dismissed the sheet
    toast('Could not share on this device');
  }
}

// Save the PNG (desktop fallback).
async function downloadImage(card, doc) {
  try {
    const blob = await withFullRes(card, () => captureBlob(card));
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: fileName(doc) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('Image saved');
  } catch (_) {
    toast('Could not generate the image on this device');
  }
}
