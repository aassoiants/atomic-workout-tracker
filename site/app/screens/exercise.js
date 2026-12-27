// Exercise screen: fast weight x reps logging, with drop sub-rows, a ⋯ to
// drill into a set's per-rep detail, and a History tab showing this exercise
// across earlier sessions. Timed work (bike, ropes, a treadmill walk) logs
// duration sets instead, with the machine's incline and speed where it has them.
import { h, clear } from '../dom.js';
import {
  bottomNav, formatLongDate, fmtDuration, medal, recordLine, openSheet, toast, recsOn, setRecsOn, holdRow, rowHeld,
  speedUnit, speedUnitLabel, fmtSettings,
} from '../ui.js';
import {
  findExercise, addSet, setSummary, exerciseSetSummary,
  isDurationSet, setDuration, addDurationSet, timedSettings, setTimedSettings, localISO,
} from '../model.js';
import { normalizeName, resolvePlan, fmtRest, fmtRir } from '../plan.js';
import { recordMoments } from '../rollups.js';
import { exerciseStatsBlock, setNextHidden } from './library.js';

export async function renderExercise(ctx, sessionId, exerciseId) {
  const doc = await ctx.store.getSession(sessionId);
  const ex = doc && findExercise(doc, exerciseId);
  if (!ex) { ctx.router.go({ name: 'session', sessionId }); return h('div'); }
  const unit = doc.session.load_unit;
  const allDocs = await ctx.store.allSessions();

  // Records this exercise took today, under the logging and never on a row:
  // judged over the whole record with the live doc in place of its stored
  // copy, re-read every time a set lands or changes.
  const recordsBlock = h('div', { class: 'ex-rec-block' });
  function refreshRecords() {
    clear(recordsBlock);
    const docs = allDocs.some((d) => d.session.id === doc.session.id)
      ? allDocs.map((d) => (d.session.id === doc.session.id ? doc : d)) : [...allDocs, doc];
    const recs = (recordMoments(docs).bySession.get(doc.session.id) || []).filter((r) => r.ex === ex.display_name);
    recordsBlock.hidden = !recs.length;
    if (!recs.length) return;
    recordsBlock.append(h('div', { class: 'ex-rec-head' }, medal(), `${recs.length} record${recs.length !== 1 ? 's' : ''} today`));
    for (const r of recs) recordsBlock.append(recordLine(r, { lead: r.setIndex != null ? `Set ${r.setIndex + 1}` : '' }));
  }

  // Declared plan from the exercise library (null = no bucket set; the
  // suggestion falls back to history-guessing exactly as before).
  const profile = await ctx.store.getProfile(normalizeName(ex.display_name));
  const plan = resolvePlan(profile);

  // The Next card shows unless recommendations are off on this device or this
  // lift is silenced. Off means absent: no card on either tab, nothing in its
  // place, and no suggestion stamped.
  let cardShown = recsOn() && !(profile && profile.next_hidden);
  const cards = [];
  function makeCard(n) {
    if (!cardShown) return null;
    const card = nextCard(n, applySuggestion, openCardMenu);
    cards.push(card);
    return card;
  }
  function removeCards(message) {
    cardShown = false;
    cards.forEach((c) => c.remove());
    toast(message);
  }
  function openCardMenu() {
    openRecsMenu(ex.display_name, async () => {
      await setNextHidden(ctx.store, ex.display_name, true);
      removeCards('Hidden for this lift. More brings it back.');
    }, () => {
      setRecsOn(false);
      removeCards('Recommendations are off. More turns them back on.');
    });
  }

  const { pane: histPane, count: histCount, lastPast, next } = await buildHistoryPane(ctx, doc, ex, plan, makeCard);
  histPane.hidden = true;

  // Apply: load the suggestion into the input row, lay out planned rows at
  // the exercise's usual set count, and jump to the Log tab. Plans are
  // scaffolding, not sets: a row becomes a fact only when confirmed (✓) or
  // logged, and unconfirmed rows are stripped once the session has closed.
  function applySuggestion(n) {
    if (durationMode) { durationMode = false; applyMode(); }
    if (n.load != null) weightInput.value = String(n.load);
    if (n.reps != null) repsInput.value = String(n.reps);
    if (n.load != null && n.reps != null && n.planSets) {
      ex._extra = ex._extra || {};
      ex._extra.atomic = ex._extra.atomic || {};
      ex._extra.atomic.plan = { load: n.load, reps: n.reps, total: Math.max(n.planSets, ex.sets.length + 1) };
      ctx.store.saveSession(doc);
      renderBody();
    }
    switchTab('log');
    repsInput.select();
  }

  function currentPlan() {
    return (ex._extra && ex._extra.atomic && ex._extra.atomic.plan) || null;
  }

  async function confirmPlanned() {
    const plan = currentPlan();
    if (!plan) return;
    const set = addSet(ex, { load: plan.load, reps_completed: plan.reps });
    stampSuggestion();
    if (ex.sets.length >= plan.total) delete ex._extra.atomic.plan;
    await ctx.store.saveSession(doc);
    holdRow(set);
    renderBody();
    updateSetNums();
  }

  // Prediction ledger: the first time a set is logged, stamp the suggestion
  // that was live. Stored as a fact (with its rule version) so later analysis
  // can compare what the app said against what actually happened — even
  // after the rule itself evolves. `added` is how many sets just went in.
  const stampSuggestion = (added = 1) => {
    if (ex._extra && ex._extra.atomic && ex._extra.atomic.suggestion) return;
    // Muscles are record data, not prescription: they go in the WODIS core
    // field (exercise.muscle_groups) so the file stays self-describing.
    if (profile && profile.muscles && !ex.muscle_groups) {
      const groups = [...(profile.muscles.major || []), ...(profile.muscles.minor || [])]
        .map((s) => s.toLowerCase());
      if (groups.length) ex.muscle_groups = groups;
    }
    ex._extra = ex._extra || {};
    ex._extra.atomic = ex._extra.atomic || {};
    // The prescription that was in force (from the library plan), so target
    // and actual live side by side in the file and adherence is computable.
    if (plan && !ex._extra.atomic.prescription) {
      ex._extra.atomic.prescription = {
        bucket: plan.bucket, target_sets: plan.sets, target_reps: plan.reps,
        target_rir: plan.rir, target_rest_seconds: plan.rest_seconds,
        at: localISO(new Date()),
      };
    }
    // Only a card that was there to be read is a prediction: it has to be
    // showing, and these have to be the exercise's first sets.
    if (!cardShown || ex.sets.length > added) return;
    if (!next || next.load == null) return;
    ex._extra.atomic.suggestion = {
      label: next.label, load: next.load,
      ...(next.reps != null ? { reps: next.reps } : {}),
      rule: 'flag-gated-dp-v2', at: localISO(new Date()),
    };
  };

  // The recommendation greets you on the Log tab while nothing is logged yet;
  // once a set exists (or a plan is laid out) it steps aside. History keeps
  // its copy permanently.
  const logNextCard = next ? makeCard(next) : null;
  function updateLogCard() {
    if (logNextCard) logNextCard.hidden = !!(ex.sets.length || currentPlan());
  }

  // Input mode defaults to however this exercise was last logged — this
  // session first, then its most recent past session.
  const lastOwn = ex.sets[ex.sets.length - 1];
  const lastPastSet = lastPast && lastPast.sets[lastPast.sets.length - 1];
  let durationMode = lastOwn ? isDurationSet(lastOwn) : (lastPastSet ? isDurationSet(lastPastSet) : false);

  const thLoad = h('th', {}, unit === 'kg' ? 'Kg' : 'Lbs');
  const thReps = h('th', {}, 'Reps');
  const thMore = h('th', {});
  const tbody = h('tbody');
  const table = h('table', { class: 'set-table' },
    h('thead', {}, h('tr', {},
      h('th', {}, 'Set'), thLoad, thReps, thMore, h('th', {}))),
    tbody);

  // A timed set has a column each for its incline and its speed.
  function renderHead() {
    table.classList.toggle('has-settings', durationMode || ex.sets.some(isDurationSet));
    thLoad.textContent = durationMode ? 'Time' : (unit === 'kg' ? 'Kg' : 'Lbs');
    thReps.textContent = durationMode ? 'Incline' : 'Reps';
    thMore.textContent = durationMode ? 'Speed' : '';
  }

  // A tap on a number selects it, so typing replaces it.
  const selectAll = (e) => e.target.select();

  function renderBody() {
    clear(tbody);
    ex.sets.forEach((set, i) => {
      const del = h('span', {
        class: 'set-delete', html: '&#8722;',
        onClick: async () => { if (rowHeld(set)) return; ex.sets.splice(i, 1); await ctx.store.saveSession(doc); renderBody(); updateSetNums(); },
      });
      if (isDurationSet(set)) {
        // Incline and speed stay editable in place after logging, like a
        // weight or a rep count: a walk logged without them, today's or one
        // from a past session, takes them here. An emptied field clears the
        // fact. A speed keeps the unit it was saved in.
        const cfg = timedSettings(set);
        const cellUnit = cfg.speedUnit || rowUnit;
        const shown = (field) => (cfg[field] == null ? '' : String(cfg[field]));
        const cfgEdit = (field, label) => h('input', {
          class: 'set-in', type: 'number', inputmode: 'decimal', step: 'any',
          value: shown(field), placeholder: ' ', 'aria-label': `Set ${i + 1}: ${label}`,
          onFocus: selectAll,
          onChange: async (e) => {
            const raw = e.target.value.trim();
            const n = raw === '' ? null : Number(raw);
            if (n != null && !(Number.isFinite(n) && (field === 'incline' || n > 0))) { e.target.value = shown(field); return; }
            cfg[field] = n;
            setTimedSettings(set, { incline: cfg.incline, speed: cfg.speed, speedUnit: cellUnit });
            await ctx.store.saveSession(doc);
          },
        });
        tbody.append(h('tr', {},
          h('td', { class: 'set-num-cell' }, String(i + 1)),
          h('td', { class: 'dur-cell' }, fmtDuration(setDuration(set))),
          h('td', {}, h('span', { class: 'cfg-cell' }, cfgEdit('incline', 'incline, percent'), h('span', { class: 'cfg-unit' }, '%'))),
          h('td', {}, h('span', { class: 'cfg-cell' }, cfgEdit('speed', `speed, ${speedUnitLabel(cellUnit)}`), h('span', { class: 'cfg-unit' }, speedUnitLabel(cellUnit)))),
          h('td', {}, del)));
        return;
      }
      const sum = setSummary(set);
      // The dot on ⋯ marks per-rep detail that says something beyond
      // load × reps — a drop, a flag, a failed attempt. A uniform plain
      // array (legacy saves before syncSet collapsed them) doesn't count.
      const detailed = Array.isArray(set.reps) && set.reps.some((r) =>
        Number(r.load) !== Number(set.load) || r.assisted || r.partial || r.completed === false);
      const hasDrops = sum.drops.length > 0;
      // A set without diverged rep detail stays editable in place after
      // logging — a confirmed planned row is a fact you can still correct.
      // Once reps diverge, the truth lives in the rep view, so edits go there.
      const setEdit = (field) => h('input', {
        class: 'set-in', type: 'number', inputmode: field === 'load' ? 'decimal' : 'numeric',
        value: field === 'load' ? String(set.load) : String(sum.reps),
        onFocus: selectAll,
        onChange: async (e) => {
          const n = Number(e.target.value);
          const ok = isFinite(n) && (field === 'load' ? n >= 0 : (Number.isInteger(n) && n > 0));
          if (!ok) { e.target.value = field === 'load' ? String(set.load) : String(sum.reps); return; }
          if (field === 'load') set.load = n; else set.reps_completed = n;
          delete set.reps; // any lingering uniform array is now stale; load × reps rules
          await ctx.store.saveSession(doc);
          renderBody();
        },
      });
      tbody.append(h('tr', { class: hasDrops ? 'has-detail' : '' },
        h('td', { class: 'set-num-cell' }, String(i + 1)),
        h('td', {}, detailed ? String(set.load) : setEdit('load')),
        h('td', {}, detailed ? String(sum.reps) : setEdit('reps')),
        h('td', {}, h('span', {
          class: 'more-dots' + (detailed ? ' detailed' : ''), html: '⋯',
          onClick: () => { if (!rowHeld(set)) ctx.router.go({ name: 'detail', sessionId, exerciseId, setId: set.id }); },
        })),
        h('td', {}, del)));
      sum.drops.forEach((d) => tbody.append(h('tr', { class: 'drop-row' },
        h('td', {}),
        h('td', {}, h('span', { class: 'drop-weight' }, String(d.load))),
        h('td', {}, h('span', { class: 'drop-reps' }, String(d.reps))),
        h('td', {}),
        h('td', {}))));
    });

    // Planned rows from Apply: dim scaffolding below the real sets. The top
    // one confirms with ✓; logging through the input row consumes them too.
    const plan = currentPlan();
    if (plan) {
      const remaining = plan.total - ex.sets.length;
      if (remaining <= 0) {
        delete ex._extra.atomic.plan;
        ctx.store.saveSession(doc);
      } else {
        // The next-up planned row is editable in place: change load or reps
        // and the whole remaining plan follows (today's call beats the
        // suggestion). +/- adjusts how many sets are planned.
        const planEdit = (field) => h('input', {
          class: 'ghost-in', type: 'number', inputmode: 'decimal', value: String(plan[field]),
          onFocus: selectAll,
          onChange: (e) => {
            const n = Number(e.target.value);
            if (isFinite(n) && n > 0) { plan[field] = n; ctx.store.saveSession(doc); renderBody(); }
            else { e.target.value = String(plan[field]); }
          },
        });
        for (let g = 0; g < remaining; g++) {
          tbody.append(h('tr', { class: 'ghost-row' },
            h('td', { class: 'set-num-cell' }, String(ex.sets.length + g + 1)),
            h('td', {}, g === 0 ? planEdit('load') : String(plan.load)),
            h('td', {}, g === 0 ? planEdit('reps') : String(plan.reps)),
            h('td', {}),
            h('td', {}, g === 0 ? h('span', { class: 'ghost-log', html: '&#10003;', title: 'Did it as planned', onClick: confirmPlanned }) : null)));
        }
        tbody.append(h('tr', { class: 'ghost-row' },
          h('td', {}),
          h('td', { colspan: '2', class: 'plan-adj-cell' },
            h('span', {
              class: 'plan-adj',
              onClick: () => {
                if (plan.total > ex.sets.length + 1) { plan.total -= 1; ctx.store.saveSession(doc); renderBody(); }
              },
            }, '− set'),
            h('span', {
              class: 'plan-adj',
              onClick: () => { plan.total += 1; ctx.store.saveSession(doc); renderBody(); },
            }, '+ set')),
          h('td', {}),
          h('td', {})));
      }
    }
    updateLogCard();
    refreshRecords();
    renderHead();
  }

  const setNumW = h('span', { class: 'set-num' }, '');
  const setNumD = h('span', { class: 'set-num' }, '');
  function updateSetNums() {
    const n = String(ex.sets.length + 1);
    setNumW.textContent = n;
    setNumD.textContent = n;
  }

  // ── Weight × reps row — prefilled from the last weight set here or last time ──
  const lastWeightSet = [...ex.sets].reverse().find((s) => !isDurationSet(s))
    || (lastPast && [...lastPast.sets].reverse().find((s) => !isDurationSet(s)))
    || null;
  const weightInput = h('input', { class: 'input-field', type: 'number', inputmode: 'decimal', value: lastWeightSet ? lastWeightSet.load : '', placeholder: unit, onFocus: selectAll });
  const repsInput = h('input', { class: 'input-field', type: 'number', inputmode: 'numeric', value: lastWeightSet ? setSummary(lastWeightSet).reps : '', placeholder: 'reps', onFocus: selectAll });

  const logSet = async () => {
    const reps = parseInt(repsInput.value, 10);
    if (isNaN(reps)) { repsInput.focus(); return; }
    const load = parseFloat(weightInput.value);
    const set = addSet(ex, { load: isNaN(load) ? 0 : load, reps_completed: reps });
    stampSuggestion();
    await ctx.store.saveSession(doc);
    holdRow(set);
    renderBody();
    updateSetNums();
    // Keep the logged values for the next set; select so one tap replaces.
    repsInput.value = String(reps);
    repsInput.select();
  };
  repsInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') logSet(); });

  const weightRow = h('div', { class: 'input-row' },
    setNumW, weightInput, h('span', { class: 'input-multiply' }, '×'), repsInput,
    h('button', { class: 'log-set-btn', onClick: logSet }, 'Log'));

  // ── Duration row (Hr:Min:Sec × sets) — prefilled the same way ──
  const lastDurSet = [...ex.sets].reverse().find(isDurationSet)
    || (lastPast && [...lastPast.sets].reverse().find(isDurationSet))
    || null;
  const d0 = lastDurSet ? setDuration(lastDurSet) : 0;
  const durField = (val, ph) => h('input', { class: 'input-field dur-field', type: 'number', inputmode: 'numeric', min: '0', value: val || '', placeholder: ph, onFocus: selectAll });
  const hrIn = durField(Math.floor(d0 / 3600), 'hr');
  const minIn = durField(Math.floor((d0 % 3600) / 60), 'min');
  const secIn = durField(d0 % 60, 'sec');
  const cntIn = h('input', { class: 'input-field dur-field', type: 'number', inputmode: 'numeric', min: '1', value: '1', placeholder: 'sets', onFocus: selectAll });

  // Incline and speed, a second line in the same row, filled in from the same
  // last timed set. Both optional: left empty, the set saves with its length
  // alone. The speed is in the unit chosen in More, or the unit the record
  // last used when nothing is chosen; a speed saved in the other unit is
  // converted for the field, to one decimal.
  const s0 = lastDurSet ? timedSettings(lastDurSet) : { incline: null, speed: null, speedUnit: null };
  const rowUnit = speedUnit() || s0.speedUnit || 'mph';
  const KM_PER_MILE = 1.609344;
  const speed0 = s0.speed == null || s0.speedUnit === rowUnit ? s0.speed
    : Math.round((rowUnit === 'kmh' ? s0.speed * KM_PER_MILE : s0.speed / KM_PER_MILE) * 10) / 10;
  const cfgField = (val, ph, label) => h('input', { class: 'input-field cfg-field', type: 'number', inputmode: 'decimal', step: 'any', value: val == null ? '' : String(val), placeholder: ph, 'aria-label': label, onFocus: selectAll });
  const inclineIn = cfgField(s0.incline, '%', 'Incline, percent');
  const speedIn = cfgField(speed0, speedUnitLabel(rowUnit), `Speed, ${speedUnitLabel(rowUnit)}`);

  const logDuration = async () => {
    const secs = (parseInt(hrIn.value, 10) || 0) * 3600 + (parseInt(minIn.value, 10) || 0) * 60 + (parseInt(secIn.value, 10) || 0);
    if (!secs) { minIn.focus(); return; }
    const count = Math.max(1, parseInt(cntIn.value, 10) || 1);
    const num = (input) => { const n = parseFloat(input.value); return Number.isFinite(n) ? n : null; };
    const settings = { incline: num(inclineIn), speed: num(speedIn), speedUnit: rowUnit };
    const added = Array.from({ length: count }, () => addDurationSet(ex, secs, settings));
    stampSuggestion(count);
    await ctx.store.saveSession(doc);
    added.forEach(holdRow);
    renderBody();
    updateSetNums();
    cntIn.value = '1';
  };
  [cntIn, inclineIn, speedIn].forEach((el) => el.addEventListener('keydown', (e) => { if (e.key === 'Enter') logDuration(); }));

  const durationRow = h('div', { class: 'input-row dur-row' },
    h('div', { class: 'dur-top' },
      setNumD,
      hrIn, h('span', { class: 'dur-sep' }, ':'), minIn, h('span', { class: 'dur-sep' }, ':'), secIn,
      h('span', { class: 'input-multiply' }, '×'), cntIn,
      h('button', { class: 'log-set-btn', onClick: logDuration }, 'Log')),
    h('div', { class: 'dur-settings' },
      h('span', { class: 'cfg-label' }, 'Incline'), inclineIn, h('span', { class: 'cfg-unit' }, '%'),
      h('span', { class: 'cfg-label cfg-next' }, 'Speed'), speedIn, h('span', { class: 'cfg-unit' }, speedUnitLabel(rowUnit))));

  const modeToggle = h('button', { class: 'mode-toggle', onClick: () => { durationMode = !durationMode; applyMode(); } });
  function applyMode() {
    weightRow.hidden = durationMode;
    durationRow.hidden = !durationMode;
    modeToggle.textContent = durationMode ? `Log ${unit} × reps instead` : 'Log time instead';
    renderHead();
  }

  renderBody();
  updateSetNums();
  applyMode();

  const logPane = h('div', { class: 'content' }, logNextCard, table, weightRow, durationRow, modeToggle, recordsBlock);

  const statsPane = await exerciseStatsBlock(ctx, ex.display_name);
  const tabLogBtn = h('button', { class: 'ex-tab active', onClick: () => switchTab('log') }, 'Log');
  const tabHistBtn = h('button', { class: 'ex-tab', onClick: () => switchTab('hist') }, 'History',
    histCount ? h('span', { class: 'count' }, String(histCount)) : null);
  const tabStatsBtn = h('button', { class: 'ex-tab', onClick: () => switchTab('stats') }, 'Stats');
  function switchTab(which) {
    tabLogBtn.classList.toggle('active', which === 'log');
    tabHistBtn.classList.toggle('active', which === 'hist');
    tabStatsBtn.classList.toggle('active', which === 'stats');
    logPane.hidden = which !== 'log';
    histPane.hidden = which !== 'hist';
    statsPane.hidden = which !== 'stats';
  }

  const scroll = h('div', { class: 'screen-scroll' },
    h('div', { class: 'ex-header' },
      h('div', { class: 'ex-header-top' },
        h('span', { class: 'ex-back', html: '&#8592;', onClick: () => ctx.router.go({ name: 'session', sessionId }) }),
        h('button', { class: 'done-btn', onClick: () => ctx.router.go({ name: 'session', sessionId }) }, 'Done')),
      h('div', { class: 'ex-name' }, ex.display_name),
      specStub(ctx, profile, plan, ex.display_name)),
    cueCard(ctx, profile, ex.display_name),
    exerciseNote(ctx, doc, ex),
    logPane, histPane, statsPane);
  statsPane.hidden = true;

  return h('div', { class: 'screen' }, scroll,
    h('div', { class: 'ex-tabs' }, tabLogBtn, tabHistBtn, tabStatsBtn),
    bottomNav('feed', ctx));
}

// The prescription as a ticket stub under the title: the targets you train by
// (sets×reps, RIR, rest) on the face, and muscles + the library door behind
// the perforation. The bucket never shows here; this screen is about today's
// numbers. Nothing renders without a plan. The standing note is its own card.
function specStub(ctx, profile, plan, exName) {
  if (!plan) return null;
  const muscles = profile && profile.muscles
    ? [...(profile.muscles.major || []), ...(profile.muscles.minor || [])] : [];
  const under = h('div', { class: 'stub-under', hidden: true },
    muscles.length ? h('div', { class: 'stub-muscles' }, muscles.join(' · ')) : null,
    h('div', {
      class: 'stub-link',
      onClick: (e) => { e.stopPropagation(); ctx.router.go({ name: 'exercise-profile', exName }); },
    }, 'Edit in library ›'));
  const tear = h('div', { class: 'stub-tear', hidden: true });
  const chev = h('span', { class: 'stub-chev' }, '⌄');
  return h('div', {
    class: 'spec-stub',
    onClick: () => {
      const show = under.hidden;
      under.hidden = !show;
      tear.hidden = !show;
      chev.textContent = show ? '⌃' : '⌄';
    },
  },
  h('div', { class: 'stub-face' },
    h('span', { class: 'stub-spec' }, `${plan.sets}×${plan.reps} · RIR ${fmtRir(plan.rir)} · Rest ${fmtRest(plan.rest_seconds)}`),
    chev),
  tear, under);
}

// The exercise notes (the profile note) as their own card under the stub, read
// before the first set every time, plan or no plan. Shown as written: links
// open in a new tab, text between *stars* is stressed, line breaks hold.
// Tap the card to edit it in the library.
function cueCard(ctx, profile, exName) {
  const text = profile && profile.notes ? profile.notes.trim() : '';
  if (!text) return null;
  const body = h('div', { class: 'cue-text' });
  for (const part of text.split(/(https?:\/\/\S+|\*[^*\n]+\*)/g)) {
    if (!part) continue;
    if (/^https?:\/\//.test(part)) {
      body.append(h('a', { class: 'cue-link', href: part, target: '_blank', rel: 'noopener', onClick: (e) => e.stopPropagation() }, part));
    } else if (/^\*[^*\n]+\*$/.test(part)) {
      body.append(h('em', {}, part.slice(1, -1)));
    } else {
      body.append(part);
    }
  }
  return h('div', { class: 'cue-card', onClick: () => ctx.router.go({ name: 'exercise-profile', exName }) },
    h('div', { class: 'cue-label' }, 'Exercise notes', h('span', {}, 'Edit in library ›')),
    body);
}

// Per-exercise free-text note (WODIS exercise.notes), mirrors the session note.
function exerciseNote(ctx, doc, ex) {
  const ta = h('textarea', {
    class: 'note-input', rows: '2', placeholder: "Add a note about today's exercise...",
    onInput: (e) => {
      ex.notes = e.target.value;
      ctx.store.saveSession(doc); // now, not later: see noteArea in session.js
    },
  });
  ta.value = ex.notes || '';
  return h('div', { class: 'note-area' }, ta);
}

// ── History tab: this exercise across earlier sessions, newest first ────────

async function buildHistoryPane(ctx, doc, ex, plan, makeCard) {
  const all = await ctx.store.allSessions();
  const name = (ex.display_name || '').trim().toLowerCase();
  const t0 = Date.parse(doc.session.started_at);
  const hist = all
    .filter((d) => d.session.id !== doc.session.id && Date.parse(d.session.started_at) < t0)
    .map((d) => ({ s: d.session, past: d.session.exercises.find((e) => (e.display_name || '').trim().toLowerCase() === name) }))
    .filter((x) => x.past && x.past.sets.length)
    .sort((a, b) => Date.parse(b.s.started_at) - Date.parse(a.s.started_at));

  const pane = h('div', { class: 'hist' });
  const lastPast = hist.length ? hist[0].past : null;
  if (!hist.length) {
    pane.append(h('div', { class: 'hist-empty' }, 'No earlier sessions of this exercise.'));
    return { pane, count: 0, lastPast };
  }
  const next = computeNext(hist, plan);
  const card = next && makeCard(next);
  if (card) pane.append(card);
  pane.append(h('div', { class: 'hist-lead' },
    'This exercise · ', h('strong', {}, `${hist.length} session${hist.length !== 1 ? 's' : ''}`), ' on record'));
  hist.forEach((x, i) => pane.append(histCard(x.s, x.past, i === 0)));
  return { pane, count: hist.length, lastPast, next };
}

// ── "Next" suggestion: flag-gated double progression over the record ────────
// A derived view with a visible rule, never advice: advance only off a clean
// exposure that hit the rep target, come down when no set even reached it,
// repeat after grinders, hold after gaps, step back after sliding exposures.
// Display-only; shows its work.

// One past exposure reduced to its top-load working sets. A set's drop
// portions (↳) don't count as top-load reps, but they do count against
// cleanliness: stripping the weight mid-set is evidence about the load.
function summarizeExposure(past) {
  const groups = exerciseSetSummary(past).filter((g) => !g.duration && g.load > 0);
  if (!groups.length) return null;
  const top = Math.max(...groups.map((g) => g.load));
  const at = groups.filter((g) => g.load === top);
  const flags = { assisted: 0, partial: 0, failed: 0, dropsets: 0 };
  at.forEach((g) => {
    flags.assisted += g.assisted; flags.partial += g.partial; flags.failed += g.failed;
    if (g.drops.length) flags.dropsets += 1;
  });
  return {
    top,
    reps: at.map((g) => g.reps),
    totalReps: at.reduce((n, g) => n + g.reps, 0),
    dirty: !!(flags.assisted || flags.partial || flags.failed || flags.dropsets),
    flags,
    hadLighter: groups.length > at.length,
    all: groups.map((g) => ({ load: g.load, reps: g.reps, drops: g.drops.map((d) => ({ load: d.load, reps: d.reps })) })),
  };
}

// Adding one stored weight to another leaves float noise (196.6 + 1.2 comes out
// as 197.79999999999998). Whatever the card says, applies or stamps carries two
// decimals at most. Only those numbers are rounded; the rule compares as before.
const r2 = (n) => Math.round(n * 100) / 100;

// All of an exposure's sets the way a person would say them:
// "100×12, 120×12 and 120×10" or "3 sets of 185×8". Drops ride along in the
// history cards' notation ("90×4 ↳70×3") and block grouping.
function humanSets(all) {
  const grouped = [];
  for (const s of all) {
    const prev = grouped[grouped.length - 1];
    const drops = s.drops || [];
    if (prev && !prev.drops.length && !drops.length && prev.load === s.load && prev.reps === s.reps) { prev.count += 1; continue; }
    grouped.push({ load: s.load, reps: s.reps, count: 1, drops });
  }
  const words = grouped.map((g) => (g.count > 1 ? `${g.count} sets of ${r2(g.load)}×${g.reps}` : `${r2(g.load)}×${g.reps}`)
    + g.drops.map((d) => ` ↳${r2(d.load)}×${d.reps}`).join(''));
  if (words.length <= 1) return words[0] || '';
  return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
}

// Smallest load step ever actually made on this exercise (fallback 5).
function learnIncrement(exposures) {
  const diffs = [];
  for (let i = 0; i < exposures.length - 1; i++) {
    const d = Math.abs(exposures[i].e.top - exposures[i + 1].e.top);
    if (d > 0) diffs.push(d);
  }
  return diffs.length ? Math.min(...diffs) : 5;
}

function mode(nums) {
  if (!nums.length) return null;
  const counts = new Map();
  nums.forEach((n) => counts.set(n, (counts.get(n) || 0) + 1));
  return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]))[0][0];
}

function flagsPhrase(f) {
  const parts = [];
  if (f.assisted) parts.push(`${f.assisted} assisted rep${f.assisted !== 1 ? 's' : ''}`);
  if (f.partial) parts.push(`${f.partial} partial${f.partial !== 1 ? 's' : ''}`);
  if (f.failed) parts.push(`${f.failed} failed rep${f.failed !== 1 ? 's' : ''}`);
  if (f.dropsets) parts.push(f.dropsets !== 1 ? `${f.dropsets} dropsets` : 'a dropset');
  return parts.join(', ');
}

function computeNext(hist, plan) {
  const exposures = hist
    .map((x) => ({ when: x.s.started_at, e: summarizeExposure(x.past) }))
    .filter((x) => x.e);
  if (!exposures.length) return null; // duration-only history: the cards speak for themselves

  const last = exposures[0];
  // Narrate every set the way a person would say it; the rule still judges
  // only the top weight, and the sentence says so when lighter sets exist.
  const did = `You did ${humanSets(last.e.all)}`;
  const ago = agoLabel(last.when);

  if (exposures.length < 3) {
    return { label: 'Low confidence', value: null, reason: `Only ${exposures.length} session${exposures.length !== 1 ? 's' : ''} on record, too little history to suggest. Log what's real.` };
  }

  // Targets come from the declared plan when the exercise has one (library
  // bucket + overrides); otherwise reconstructed from history as before.
  // Set count is used by Apply to lay out planned rows.
  const planSets = (plan && plan.sets)
    || mode(exposures.slice(0, 6).map((x) => x.e.all.length)) || last.e.all.length;

  const inc = learnIncrement(exposures);
  const top = r2(last.e.top);
  const up = r2(last.e.top + inc);
  const down = r2(last.e.top - inc);
  const cleanMaxes = exposures.slice(0, 6).filter((x) => !x.e.dirty).map((x) => Math.max(...x.e.reps));
  const target = (plan && plan.reps) || mode(cleanMaxes) || Math.max(...last.e.reps);
  const planned = !!(plan && plan.reps);
  const gapDays = Math.floor((Date.now() - Date.parse(last.when)) / 86400000);

  if (gapDays > 84) {
    const load = r2(Math.max(inc, Math.round((last.e.top * 0.85) / inc) * inc));
    return { label: 'Restart light', value: `~${load}`, load, reason: `${Math.round(gapDays / 7)} weeks since you last did this. Old numbers go stale, so start easy. You'll be back fast. (Layoff sizing is a heuristic, not tested evidence.)` };
  }
  if (gapDays > 28) {
    return { label: 'Hold', value: `${top} × ${target}`, load: top, reps: target, planSets, planned, wild: up, reason: `${Math.round(gapDays / 7)} weeks since you last did this. Strength holds about 4 weeks, so repeat it once before advancing.` };
  }
  // Too heavy: no set at the top weight reached the target, so the load is
  // ahead of the plan. Size the step down by rep math (Epley: reps trade for
  // load at ~1/30th of it per rep), rounded to the step this exercise
  // actually moves in. Checked before cleanliness on purpose: a strip or a
  // failed rep at this weight is more evidence the load overshot, not a
  // reason to withhold judgment.
  const best = Math.max(...last.e.reps);
  if (best < target) {
    const estMax = last.e.top * (1 + best / 30);
    let load = Math.round((estMax / (1 + target / 30)) / inc) * inc;
    if (load >= last.e.top) load = last.e.top - inc;
    load = r2(Math.max(load, inc));
    return { label: 'Too heavy', value: `${load} × ${target}`, load, reps: target, planSets, planned, reason: `${did}. The target at ${top} is ${target} reps on every set and your best set got ${best}. ${best} at ${top} is about the same strength as ${target} at ${load}, so go down and take every set.` };
  }
  if (last.e.dirty) {
    return { label: 'Repeat', value: `${top} × ${target}`, load: top, reps: target, planSets, planned, reason: `${did}, but the ${top} sets included ${flagsPhrase(last.e.flags)}. Earn it clean first.` };
  }
  if (last.e.reps.every((r) => r >= target)) {
    return { label: 'Progress', value: `${up} × ${target}`, load: up, reps: target, planSets, planned, reason: `${did}, all clean, ${ago}. Every set at ${top} hit ${target} reps, so move up.` };
  }
  const p1 = exposures[1];
  const p2 = exposures[2];
  if (p1 && p2 && p1.e.top === last.e.top && p2.e.top === last.e.top
      && last.e.totalReps < p1.e.totalReps && p1.e.totalReps < p2.e.totalReps) {
    return { label: 'Step back', value: `${down} × ${target}`, load: down, reps: target, planSets, planned, reason: `Your total reps at ${top} have dropped three sessions in a row: ${p2.e.totalReps}, then ${p1.e.totalReps}, then ${last.e.totalReps}. Step back and rebuild.` };
  }
  return { label: 'Repeat', value: `${top} × ${target}`, load: top, reps: target, planSets, planned, wild: up, reason: `${did}. The target at ${top}${last.e.hadLighter ? ', your top weight,' : ''} is ${target} reps on every set. Not quite there, so run it back.` };
}

// Design D: scoreboard verdict + wildcard permission line + Apply.
function nextCard(n, onApply, onMenu) {
  const verdict = {
    'Progress': 'Go up', 'Repeat': 'Again', 'Hold': 'Hold', 'Too heavy': 'Go down',
    'Restart light': 'Ease in', 'Step back': 'Step back', 'Low confidence': 'Low confidence',
  }[n.label] || n.label;
  return h('div', { class: 'next-card' },
    h('button', {
      class: 'nc-menu', type: 'button', 'aria-label': 'Recommendation options', 'aria-haspopup': 'dialog', onClick: onMenu,
    }, h('span', { 'aria-hidden': 'true' }, '⋯')),
    h('span', { class: 'nc-verdict' }, verdict),
    n.value ? h('div', { class: 'nc-val' }, n.value) : null,
    h('div', { class: 'nc-reason' }, n.reason),
    n.load != null
      ? h('button', { class: 'nc-apply', onClick: () => onApply(n) }, `Apply ${n.value}`)
      : null,
    n.wild != null
      ? h('div', { class: 'nc-wild' }, `Bored of ${n.load}? Take ${n.wild} for a ride. `,
          h('span', {}, 'A heavy day you wanted beats a target you skipped.'))
      : null);
}

// The card's own menu: it is switched off from the place it speaks, for this
// lift or for all of them.
function openRecsMenu(exName, hideForLift, hideForAll) {
  const sheet = openSheet((close) => {
    const option = (label, sub, act) => h('button', {
      class: 'recs-opt' + (act ? '' : ' quiet'), type: 'button',
      onClick: () => { close(); if (act) act(); },
    }, label, sub ? h('small', {}, sub) : null);
    return h('div', { class: 'recs-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Recommendations' },
      h('div', { class: 'recs-title' }, 'Recommendations'),
      h('div', { class: 'recs-sub' }, 'Worked out from your own sets by a rule the card shows. Yours to switch off.'),
      option(`Hide for ${exName}`, 'This lift only, wherever your record goes', hideForLift),
      option('Hide for every exercise', 'This device only', hideForAll),
      option('Keep showing'));
  });
  sheet.querySelector('button').focus({ preventScroll: true });
}

// A past exercise's notes: the in-app note, plus the verbatim original note
// on imported history (which lives in _extra.atomic.import_note, not .notes).
function histNotes(ex) {
  const imported = ex._extra && ex._extra.atomic && ex._extra.atomic.import_note;
  return [ex.notes, imported].map((n) => (n || '').trim()).filter(Boolean);
}

function histCard(s, ex, latest) {
  const summary = exerciseSetSummary(ex);
  const weights = summary.filter((g) => !g.duration);
  const top = weights.length ? Math.max(...weights.map((g) => g.load)) : null;
  const sets = h('div', { class: 'hc-sets' });
  compressDurations(summary).forEach((t) => sets.append(
    t.dur != null
      ? h('span', { class: 'hc-group' },
          h('span', { class: 'hc-set' }, (t.n > 1 ? `${t.n} × ` : '') + fmtDuration(t.dur)),
          t.cfg ? h('span', { class: 'hc-settings' }, t.cfg) : null)
      : setGroup(t.g, top != null && t.g.load === top)));
  return h('div', { class: 'hist-card' + (latest ? ' latest' : '') },
    h('div', { class: 'hc-top' },
      h('span', { class: 'hc-when' }, formatLongDate(s.started_at),
        h('span', { class: 'hc-ago' }, agoLabel(s.started_at))),
      latest ? h('span', { class: 'hc-latest-tag' }, 'Last time') : null),
    sets,
    ...histNotes(ex).map((n) => h('div', { class: 'hc-note' }, n)));
}

// Runs of equal durations at the same settings collapse to one token
// ("8 × 0:20"); weight sets pass through.
function compressDurations(summary) {
  const out = [];
  for (const g of summary) {
    if (g.duration) {
      const cfg = fmtSettings(g.settings);
      const last = out[out.length - 1];
      if (last && last.dur === g.duration && last.cfg === cfg) { last.n += 1; continue; }
      out.push({ dur: g.duration, n: 1, cfg });
    } else {
      out.push({ g });
    }
  }
  return out;
}

// One set with its qualifiers and drops — same bracket notation as the share card.
function setGroup(g, isTop) {
  const el = h('span', { class: 'hc-group' },
    h('span', { class: 'hc-set' + (isTop ? ' top' : '') },
      String(g.load), h('span', { class: 'x' }, '×'), h('span', { class: 'reps' }, String(g.reps))));
  const f = flagsEl(g);
  if (f) el.append(' ', f);
  g.drops.forEach((d) => {
    el.append(' ', h('span', { class: 'hc-drop' }, `↳${d.load}×${d.reps}`));
    const df = flagsEl(d);
    if (df) el.append(' ', df);
  });
  return el;
}

function flagsEl(g) {
  const parts = [];
  if (g.assisted) parts.push(`${g.assisted} assisted`);
  if (g.partial) parts.push(`${g.partial} partial`);
  if (g.failed) parts.push(h('span', { class: 'hc-failed' }, `${g.failed} failed`));
  if (!parts.length) return null;
  const el = h('span', { class: 'hc-flag' }, '(');
  parts.forEach((p, i) => { if (i) el.append(', '); el.append(p.nodeType ? p : document.createTextNode(p)); });
  el.append(')');
  return el;
}

function agoLabel(iso) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}
