// Bootstrap + a tiny in-memory router. Each route renders one screen into #app.
import { h, clear } from './dom.js';
import * as store from './store.js';
import { createSession, isLive, stripPlans } from './model.js';
import { renderFeed } from './screens/feed.js';
import { renderSession } from './screens/session.js';
import { renderExercise } from './screens/exercise.js';
import { renderDetail } from './screens/detail.js';
import { renderLibrary, renderExerciseProfile } from './screens/library.js';
import { renderStats } from './screens/stats.js';
import { renderMore } from './screens/more.js';
import { toast, bottomNav, overlayCount, closeOverlaysAbove, closeOverlaysIn, onOverlaysChanged } from './ui.js';

const root = document.getElementById('app');
let route = { name: 'feed' };
let draft = null; // a new session held in memory; persisted only once it has content

// Browser history mirrors where the person is, so the Android back gesture and
// the browser's own back and forward buttons walk the app instead of leaving
// it. From the bottom up: the feed; one tab, or the steps taken in from the
// feed; then one entry for each open sheet. The four tabs are places, not
// steps: moving between them never grows the history.
let depth = 0; // entries between the feed and the screen being shown
let at = 0; // entries between the feed and where the browser stands
let rewinding = false; // a history.go of our own is on its way

// Bring history in line with the screen and the open sheets: walk back over
// what is left over, push what is missing, else rewrite the entry stood on.
function syncHistory() {
  if (rewinding) return;
  const want = depth + overlayCount();
  if (want < at) {
    rewinding = true;
    history.go(want - at);
    return;
  }
  const entry = () => ({ route, at, sheet: at - depth });
  if (want === at) history.replaceState(entry(), '');
  while (at < want) { at += 1; history.pushState(entry(), ''); }
}
// Waits for the tap to finish, so a sheet that closes and moves on (picking an
// exercise) hands its own entry to the screen that follows.
onOverlaysChanged(() => queueMicrotask(syncHistory));

const router = {
  // A step further in (a session, a lift, a set, a link out of one of them)
  // goes on top. The feed is the bottom, so going there walks all the way back.
  go(next) {
    const same = JSON.stringify(next) === JSON.stringify(route);
    if (next.name === 'session' && route.name === 'feed') opened = next.sessionId;
    if (next.name === 'feed') depth = 0;
    else if (!same) depth += 1;
    route = next;
    syncHistory();
    render();
  },
  // A tap on the bar below goes to a place, which sits straight on the feed.
  tab(name) {
    route = { name };
    depth = name === 'feed' ? 0 : 1;
    syncHistory();
    render();
  },
};
window.addEventListener('popstate', (e) => {
  // An entry with no route of ours counts as the feed.
  const s = e.state && e.state.route ? e.state : { route: { name: 'feed' }, at: 0, sheet: 0 };
  at = s.at;
  // Our own walk back has landed: write what belongs on this entry.
  if (rewinding) {
    rewinding = false;
    syncHistory();
    return;
  }
  // Back with a sheet open closes the top one and does nothing else. Forward
  // into the entry of a sheet since closed steps straight back out.
  if (s.at - s.sheet === depth && JSON.stringify(s.route) === JSON.stringify(route)) {
    closeOverlaysAbove(s.sheet);
    syncHistory();
    return;
  }
  route = s.route;
  depth = route.name === 'feed' ? 0 : s.at - s.sheet;
  closeOverlaysAbove(0); // a sheet belongs to the screen it was opened on
  render();
  syncHistory();
  leaveQuietSession();
});

// A screen left open on a session that has since gone quiet looks like today's
// session, and logging into it files today's sets under yesterday (it happened
// 2026-10-14: seven bench sets under the Oct 13 card). The app never persists a
// route, but a PWA that is never closed keeps yesterday's screens alive, in
// view and in the back stack. So: on return to the foreground, and when a back
// gesture lands there, a quiet session's screens give way to the feed. A
// session reopened from the feed on purpose stays open until the app leaves
// the foreground; reopening is one tap away either way.
let opened = null;
async function leaveQuietSession() {
  if (!['session', 'exercise', 'detail'].includes(route.name)) return;
  if (route.sessionId === opened) return;
  const doc = (await store.getSession(route.sessionId)) || ctx.draftFor(route.sessionId);
  if (doc && isLive(doc)) return;
  route = { name: 'feed' };
  depth = 0;
  // The quiet entry is replaced first, so nothing returns to it; then history
  // walks down to the bottom, so back from this feed leaves the app.
  history.replaceState({ route, at, sheet: 0 }, '');
  closeOverlaysAbove(0);
  render();
  syncHistory();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') opened = null;
  else leaveQuietSession();
});

const ctx = {
  router,
  store,
  // LOG NEW always starts a brand new session (owner law 2026-09-12); an
  // earlier session is reopened from the feed on purpose, never by resuming.
  // The draft is held in memory and isn't written until something is logged,
  // so backing out doesn't litter the feed with empty sessions.
  async newSession() {
    draft = createSession();
    opened = draft.session.id;
    router.go({ name: 'session', sessionId: draft.session.id });
  },
  // The unsaved draft, looked up by id when the store doesn't have it yet.
  draftFor(id) { return draft && draft.session.id === id ? draft : null; },
  importCsv() {
    const input = document.createElement('input');
    input.type = 'file';
    // No accept filter: Android reports CSVs under assorted MIME types and greys them out.
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        // A .wodis.json backup restores directly; anything else is the legacy CSV.
        const head = text.trimStart();
        if (head.startsWith('[') || head.startsWith('{')) {
          const { restoreWodis } = await import('./export.js');
          const res = await restoreWodis(store, text);
          render();
          if (res.renames != null) {
            toast(res.renames
              ? `Renamed ${res.renames} exercise${res.renames !== 1 ? 's' : ''} · ${res.renameSessions} sessions updated${res.skipped ? ` · ${res.skipped} skipped` : ''}`
              : 'Renames already applied');
          } else {
            const parts = [];
            if (res.added) parts.push(`${res.added} session${res.added !== 1 ? 's' : ''}`);
            const plans = (res.profilesAdded || 0) + (res.profilesUpdated || 0);
            if (plans) parts.push(`${plans} exercise plan${plans !== 1 ? 's' : ''}`);
            if (res.bodyweightsAdded) parts.push(`${res.bodyweightsAdded} weigh-in${res.bodyweightsAdded !== 1 ? 's' : ''}`);
            if (res.removed) parts.push(`${res.removed} deleted elsewhere`);
            const bad = res.invalid ? `${res.invalid} unreadable skipped` : '';
            toast(parts.length ? `Restored ${[...parts, bad].filter(Boolean).join(' · ')}` : bad || 'Already up to date');
          }
          return;
        }
        const { reconstruct } = await import('./reconstruct.js');
        const { docs, review } = reconstruct(text);
        // Re-importing refreshes sessions that came from the CSV (they're
        // deterministic from the file); manually logged sessions are never touched.
        const byDate = new Map();
        for (const d of await store.allSessions()) {
          const k = d.session.started_at.slice(0, 10);
          if (!byDate.has(k)) byDate.set(k, []);
          byDate.get(k).push(d);
        }
        let added = 0;
        let refreshed = 0;
        for (const doc of docs) {
          const same = byDate.get(doc.session.started_at.slice(0, 10)) || [];
          const olds = same.filter((d) => d.meta && d.meta.source === 'imported-csv');
          if (same.length && !olds.length) continue;
          for (const old of olds) await store.dropSession(old.session.id);
          await store.saveSession(doc);
          if (olds.length) refreshed += 1; else added += 1;
        }
        render();
        toast(added + refreshed
          ? `Import: ${added} new · ${refreshed} refreshed · ${review.flagged.length} to review`
          : 'Already up to date');
      } catch (err) {
        toast('Import failed: ' + (err && err.message ? err.message : err));
      }
    };
    input.click();
  },
  async exportWodis() {
    const { exportWodis } = await import('./export.js');
    await exportWodis(store);
  },
};

let drawing = 0; // which draw is the latest one asked for
async function render() {
  const turn = ++drawing;
  // Leave any open box first: its edit saves on the way out, so the next screen
  // reads the record with the edit in it and never writes over it.
  if (document.activeElement) document.activeElement.blur();
  let node;
  try {
    if (route.name === 'session') node = await renderSession(ctx, route.sessionId);
    else if (route.name === 'exercise') node = await renderExercise(ctx, route.sessionId, route.exerciseId);
    else if (route.name === 'detail') node = await renderDetail(ctx, route.sessionId, route.exerciseId, route.setId);
    else if (route.name === 'library') node = await renderLibrary(ctx);
    else if (route.name === 'exercise-profile') node = await renderExerciseProfile(ctx, route.exName);
    else if (route.name === 'stats') node = await renderStats(ctx);
    else if (route.name === 'more') node = await renderMore(ctx);
    else node = await renderFeed(ctx);
  } catch (err) {
    node = errorScreen(err);
  }
  // Screens read the record before they can be drawn, and some read more than
  // others. An older, slower one must not land on top of the screen asked for
  // since (a quiet session's logging screen did, over the feed it gave way to).
  if (turn !== drawing) return;
  closeOverlaysIn(root);
  clear(root);
  if (node) root.append(node);
  syncFab();
}

// Floating Log New button, bottom right above the nav: capture stays one
// thumb tap from the browsing screens and out of the way everywhere else.
let fab = null;
function syncFab() {
  if (!fab) {
    fab = document.createElement('button');
    fab.className = 'log-fab';
    fab.innerHTML = '<span>+</span> Log new';
    fab.onclick = () => ctx.newSession();
    document.body.appendChild(fab);
  }
  fab.style.display = ['feed', 'stats', 'library'].includes(route.name) ? '' : 'none';
}

// A record that cannot be read must not take the way out with it: the tabs
// stay, and so does Export.
function errorScreen(err) {
  const tab = route.name === 'exercise-profile' ? 'library'
    : ['stats', 'library', 'more'].includes(route.name) ? route.name : 'feed';
  return h('div', { class: 'screen' },
    h('div', { class: 'screen-scroll' },
      h('div', { class: 'empty-state' },
        h('div', { style: 'color:#FF5252' }, 'Something went wrong: ' + (err && err.message ? err.message : err)),
        h('button', { class: 'import-btn', onClick: () => ctx.exportWodis() }, 'Export'))),
    bottomNav(tab, ctx));
}

// Clear empty in-progress sessions (started, nothing logged) left over from
// before lazy persistence, so the feed only ever shows real training.
async function pruneEmptySessions() {
  try {
    const all = await store.allSessions();
    await Promise.all(all
      .filter((d) => {
        const s = d.session;
        return !s.ended_at && s.exercises.length === 0 && !(s.notes && s.notes.trim());
      })
      .map((d) => store.dropSession(d.session.id)));
  } catch (_) { /* best-effort cleanup */ }
}

// A session that has gone quiet has closed. Planned rows left in it were
// scaffolding for a session that is over, so they come out of the record.
async function closeQuietSessions() {
  try {
    const all = await store.allSessions();
    await Promise.all(all
      .filter((d) => !isLive(d) && stripPlans(d))
      .map((d) => store.saveSession(d)));
  } catch (_) { /* best-effort cleanup */ }
}

// One-time seed: the pre-v4 single bodyweight value (localStorage) becomes the
// first entry of the dated weigh-in log, at the date it was saved.
async function seedBodyweightLog() {
  try {
    if ((await store.allBodyweights()).length) return;
    const b = JSON.parse(localStorage.getItem('atomic-bodyweight'));
    if (b && b.v > 0 && b.at) {
      await store.saveBodyweight({ date: b.at, v: b.v, unit: b.unit === 'kg' ? 'kg' : 'lbs' });
    }
  } catch (_) { /* best-effort seed */ }
}

async function boot() {
  // A reload keeps the entries of the page it replaced. It lands on the feed,
  // so walk down to the bottom entry and back from here leaves the app.
  at = (history.state && history.state.at) || 0;
  syncHistory();
  await store.requestPersistence();
  await pruneEmptySessions();
  await closeQuietSessions();
  await seedBodyweightLog();
  await render();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
