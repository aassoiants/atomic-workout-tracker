// Session screen: note, exercise list with live summaries. There is no finish
// act: logging is the declaration, and a session closes by going quiet
// (see isLive in model.js).
import { h, clear } from '../dom.js';
import { bottomNav, formatLongDate, formatTime, fmtDuration, fmtSettings, TRASH_ICON, sessionNoLabel, medal, openRecordsSheet, recordLine } from '../ui.js';
import {
  addExercise, exerciseSetSummary, exerciseCounts,
  sessionTonnage, sessionSetCount, sessionReps, sessionNumber, localISO,
} from '../model.js';
import { openSharePreview } from '../share.js';
import { tokenMatch, recordMoments } from '../rollups.js';

const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M8 8l4-4 4 4"/><path d="M5 13v5a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-5"/></svg>';

export async function renderSession(ctx, sessionId) {
  const doc = (await ctx.store.getSession(sessionId)) || (ctx.draftFor && ctx.draftFor(sessionId));
  if (!doc) { ctx.router.go({ name: 'feed' }); return h('div'); }
  const s = doc.session;
  const all = await ctx.store.allSessions();
  const num = sessionNumber(all, doc);
  // This session's records, judged with the live doc in place of its stored copy.
  const docs = all.some((d) => d.session.id === s.id) ? all.map((d) => (d.session.id === s.id ? doc : d)) : [...all, doc];
  const recs = recordMoments(docs).bySession.get(s.id) || [];

  const scroll = h('div', { class: 'screen-scroll' },
    h('div', { class: 'session-header' },
      h('div', { class: 'session-header-top' },
        h('span', { class: 'session-back', html: '&#8592;', onClick: () => ctx.router.go({ name: 'feed' }) }),
        h('div', { class: 'session-title-block' },
          h('span', { class: 'session-title' }, s.split_type || 'New Session'),
          h('span', { class: 'session-date', title: 'Edit start time', onClick: () => editStartTime(ctx, doc) },
            `${sessionNoLabel(num)} · ${formatLongDate(s.started_at)}`)),
        h('div', { class: 'session-header-actions' },
          h('button', { class: 'session-share', 'aria-label': 'Share session', title: 'Share session', html: SHARE_ICON, onClick: () => openSharePreview(ctx, doc) })))),
    sessionRollup(doc, recs),
    noteArea(ctx, doc),
  );

  if (!s.exercises.length) {
    scroll.append(h('div', { class: 'hint' }, 'No exercises yet. Add one to start logging.'));
  } else {
    for (const ex of s.exercises) scroll.append(exerciseCard(ctx, doc, ex, recs.filter((r) => r.ex === ex.display_name)));
  }

  scroll.append(
    h('button', { class: 'add-exercise-btn', onClick: () => addExerciseFlow(ctx, doc) },
      h('span', {}, '+'), ' Add Exercise'));

  return h('div', { class: 'screen' }, scroll, bottomNav('feed', ctx));
}

// Running totals for the session, shown at the top. Hidden until something's logged.
function sessionRollup(doc, recs) {
  const sets = sessionSetCount(doc);
  if (!sets) return null;
  return h('div', { class: 'session-rollup' },
    rollupStat(sessionTonnage(doc).toLocaleString(), `${doc.session.load_unit} volume`, true),
    rollupStat(String(sets), sets === 1 ? 'set' : 'sets'),
    rollupStat(String(sessionReps(doc)), 'reps'),
    recs.length ? h('div', { class: 'sr-stat sr-rec', role: 'button', title: 'Records this session', onClick: () => openRecordsSheet(doc, recs) },
      h('div', { class: 'sr-val rec' }, medal(), `${recs.length} ›`),
      h('div', { class: 'sr-label' }, 'records')) : null);
}

function rollupStat(value, label, accent) {
  return h('div', { class: 'sr-stat' },
    h('div', { class: 'sr-val' + (accent ? ' accent' : '') }, value),
    h('div', { class: 'sr-label' }, label));
}

// A note is saved on every key, never on a timer. A save that runs later holds
// the session as it was when typing started, and writes over what was logged in
// between; and a screen opened in between never sees the note.
function noteArea(ctx, doc) {
  const ta = h('textarea', {
    class: 'note-input', rows: '2', placeholder: "Add a note about today's session...",
    onInput: (e) => {
      doc.session.notes = e.target.value;
      ctx.store.saveSession(doc);
    },
  });
  ta.value = doc.session.notes || '';
  return h('div', { class: 'note-area' }, ta);
}

function exerciseCard(ctx, doc, ex, recs = []) {
  const { sets, drops } = exerciseCounts(ex);
  const summary = exerciseSetSummary(ex);
  const summaryEl = h('div', { class: 'ec-sets-summary' });
  if (!summary.length) {
    summaryEl.append(h('span', { class: 'ec-empty' }, 'No sets logged'));
  } else {
    // Runs of equal durations at the same settings collapse to one token ("8 × 0:20").
    const toks = [];
    summary.forEach((set) => {
      if (set.duration) {
        const cfg = fmtSettings(set.settings);
        const last = toks[toks.length - 1];
        if (last && last.dur === set.duration && last.cfg === cfg) { last.n += 1; return; }
        toks.push({ dur: set.duration, n: 1, cfg });
      } else {
        toks.push({ set });
      }
    });
    const flagText = (g) => {
      const parts = [];
      if (g.assisted) parts.push(`${g.assisted} assisted`);
      if (g.partial) parts.push(`${g.partial} partial`);
      if (g.failed) parts.push(`${g.failed} failed`);
      return parts.join(', ');
    };
    toks.forEach((t, i) => {
      if (i) summaryEl.append(', ');
      if (t.dur != null) {
        summaryEl.append((t.n > 1 ? `${t.n} × ` : '') + fmtDuration(t.dur));
        if (t.cfg) summaryEl.append(h('span', { class: 'ec-settings' }, ` ${t.cfg}`));
        return;
      }
      summaryEl.append(`${t.set.load}×${t.set.reps}`);
      const fl = flagText(t.set);
      if (fl) summaryEl.append(h('span', { class: 'ec-flag' }, ` (${fl})`));
      t.set.drops.forEach((d) => {
        summaryEl.append(h('span', { class: 'ec-drop' }, ` ↳${d.load}×${d.reps}`));
        const dfl = flagText(d);
        if (dfl) summaryEl.append(h('span', { class: 'ec-flag' }, ` (${dfl})`));
      });
    });
  }
  let countLabel = `${sets} set${sets !== 1 ? 's' : ''}`;
  if (drops) countLabel += ` · ${drops} drop${drops !== 1 ? 's' : ''}`;

  return h('div', {
    class: 'exercise-card',
    onClick: () => ctx.router.go({ name: 'exercise', sessionId: doc.session.id, exerciseId: ex.id }),
  },
    h('div', { class: 'ec-body' },
      h('span', { class: 'ec-name' }, ex.display_name),
      summaryEl,
      // Records live under the sets, never on one row: a later set that
      // matches the record is not a record, but the exercise still holds it.
      ...recs.map((r) => recordLine(r))),
    h('div', { class: 'ec-meta' },
      ex.started_at ? h('span', { class: 'ec-time' }, formatTime(ex.started_at)) : null,
      h('span', { class: 'ec-sets-count' }, countLabel)),
    h('button', {
      class: 'ec-del', 'aria-label': 'Delete exercise', title: 'Delete exercise', html: TRASH_ICON,
      onClick: (e) => { e.stopPropagation(); deleteExercise(ctx, doc, ex); },
    }));
}

async function addExerciseFlow(ctx, doc) {
  // Build a searchable list of every exercise already logged, most-used first.
  const all = await ctx.store.allSessions();
  const counts = new Map();
  for (const d of all) {
    for (const ex of d.session.exercises) {
      const n = (ex.display_name || '').trim();
      if (n) counts.set(n, (counts.get(n) || 0) + 1);
    }
  }
  const names = [...counts.keys()].sort((a, b) => (counts.get(b) - counts.get(a)) || a.localeCompare(b));

  openExercisePicker(names, (name) => {
    const ex = addExercise(doc, name);
    ctx.store.saveSession(doc);
    ctx.router.go({ name: 'exercise', sessionId: doc.session.id, exerciseId: ex.id });
  });
}

// Searchable pick-or-create list of exercise names. Tap an existing one, or type
// a new name and add it.
function openExercisePicker(names, onPick) {
  const overlay = h('div', { class: 'picker-overlay', onClick: (e) => { if (e.target === overlay) close(); } });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  const list = h('div', { class: 'picker-list' });
  const input = h('input', { class: 'input-field picker-search', type: 'text', placeholder: 'Search or add an exercise…', autocomplete: 'off' });
  const pick = (name) => { const n = (name || '').trim(); if (!n) return; close(); onPick(n); };

  const renderList = () => {
    clear(list);
    const q = input.value.trim().toLowerCase();
    const matches = q ? names.filter((n) => tokenMatch(q, n)) : names;
    const exact = q && names.some((n) => n.toLowerCase() === q);
    if (q && !exact) {
      list.append(h('div', { class: 'picker-item picker-new', onClick: () => pick(input.value) }, `+ Add “${input.value.trim()}”`));
    }
    matches.forEach((n) => list.append(h('div', { class: 'picker-item', onClick: () => pick(n) }, n)));
    if (!matches.length && !q) list.append(h('div', { class: 'picker-empty' }, 'No exercises logged yet. Type one to add it.'));
  };

  input.addEventListener('input', renderList);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = list.querySelector('.picker-item'); if (first) first.click(); }
  });

  overlay.append(h('div', { class: 'picker-sheet' },
    h('div', { class: 'picker-head' },
      h('span', { class: 'picker-title' }, 'Add exercise'),
      h('button', { class: 'picker-cancel', onClick: close }, 'Cancel')),
    input, list));
  document.body.appendChild(overlay);
  renderList();
  setTimeout(() => input.focus(), 30);
}

// Edit the session's start time (WODIS session.started_at). The date shown in
// the feed, the session number, and the card all derive from it live.
function toLocalInputValue(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function editStartTime(ctx, doc) {
  const overlay = h('div', { class: 'picker-overlay', onClick: (e) => { if (e.target === overlay) overlay.remove(); } });
  const input = h('input', { class: 'input-field time-input', type: 'datetime-local', value: toLocalInputValue(doc.session.started_at) });
  const save = async () => {
    const d = new Date(input.value);
    if (isNaN(d)) return;
    const s = doc.session;
    s.started_at = localISO(d);
    // Don't persist a session that lazy-save hasn't saved yet (boot would prune it).
    if (s.exercises.length || (s.notes && s.notes.trim())) await ctx.store.saveSession(doc);
    overlay.remove();
    ctx.router.go({ name: 'session', sessionId: s.id });
  };
  overlay.append(h('div', { class: 'picker-sheet time-sheet' },
    h('div', { class: 'picker-head' },
      h('span', { class: 'picker-title' }, 'Session start'),
      h('button', { class: 'picker-cancel', onClick: () => overlay.remove() }, 'Cancel')),
    input,
    h('button', { class: 'time-save', onClick: save }, 'Save')));
  document.body.appendChild(overlay);
}

async function deleteExercise(ctx, doc, ex) {
  if (!window.confirm(`Delete ${ex.display_name} and its sets?`)) return;
  const i = doc.session.exercises.indexOf(ex);
  if (i > -1) doc.session.exercises.splice(i, 1);
  await ctx.store.saveSession(doc);
  ctx.router.go({ name: 'session', sessionId: doc.session.id });
}

// (session duration / live timer removed — total time isn't a reliable number,
// and per-exercise start times below carry the real timeline instead.)
