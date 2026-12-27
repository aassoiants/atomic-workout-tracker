// WODIS export/restore: the manual backup until sync lands. Export bundles
// every stored session into one .wodis.json handed to the OS share sheet
// (download on desktop); restore reads that file back in, skipping sessions
// already present. The file is a JSON array of WODIS documents — the spec
// defines a document as one session, the array is just the carton.
import { toWODIS, fromWODIS, localISO, DEFAULT_LOAD_UNIT } from './model.js';
import { toast } from './ui.js';
import { normalizeName } from './plan.js';

// Spec conformance: an exported document MUST have >= 1 exercise, so
// note-only sessions stay local (they aren't valid WODIS on their own).
export async function buildExportDocs(store) {
  return (await store.allSessions())
    // Only an empty list is left out: a stored record too damaged to have one
    // still leaves with the file, and Export never fails over it.
    .filter((d) => d.session.exercises?.length !== 0)
    .sort((a, b) => Date.parse(a.session.started_at) - Date.parse(b.session.started_at))
    .map(toWODIS);
}

// The typed carton: every discrete kind of data as a named section, so one
// file is the whole app state. Export, sync, and the nightly box snapshots
// all carry this shape; a new data type = a new section here + a restore
// branch below. Sessions stay pure WODIS documents inside their section.
export async function buildCarton(store) {
  return {
    format: 'atomic-carton/4',
    exported_at: localISO(new Date()),
    sessions: await buildExportDocs(store),
    exercise_profiles: await store.allProfiles(),
    // Deletions ride along as records. Without them a merge only sees the
    // sessions that exist, so any older copy of the file puts a deleted
    // session straight back.
    deleted_sessions: await store.allDeleted(),
    // Dated weigh-ins, so a reader device can place old sets at the bodyweight
    // that was true when they were logged.
    bodyweights: await store.allBodyweights(),
  };
}

export async function exportWodis(store) {
  const carton = await buildCarton(store);
  if (!carton.sessions.length && !carton.exercise_profiles.length) { toast('Nothing to export yet'); return; }
  const docs = carton.sessions;

  const name = `atomic-${localISO(new Date()).slice(0, 10)}.wodis.json`;
  const json = JSON.stringify(carton);
  const file = new File([json], name, { type: 'application/json' });

  const canNativeShare = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [file] })); }
    catch (_) { return false; }
  })();
  const doneMsg = `Exported ${docs.length} sessions · ${carton.exercise_profiles.length} exercise plans`;
  if (canNativeShare) {
    try {
      await navigator.share({ files: [file], title: 'Atomic training history' });
      toast(doneMsg);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return; // user closed the sheet
      // fall through to download
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(doneMsg);
}

// Read a .wodis.json (array or single document) back into the store.
// Dedupes by session.id — restoring on top of existing data is safe.
// Also accepts an exercise-profiles file ({ atomic_exercise_profiles: [...] })
// so library metadata (bucket, muscles) can be seeded through the same button.
export async function restoreWodis(store, text) {
  const parsed = JSON.parse(text);
  if (parsed && Array.isArray(parsed.atomic_exercise_profiles)) {
    return restoreProfiles(store, parsed.atomic_exercise_profiles);
  }
  if (parsed && Array.isArray(parsed.atomic_renames)) {
    return applyRenames(store, parsed.atomic_renames);
  }
  // Typed carton: each section restores through its own handler. Deletions go
  // first, so a session and its own tombstone in the same file settle as
  // deleted rather than by section order.
  if (parsed && typeof parsed.format === 'string' && parsed.format.startsWith('atomic-carton')) {
    const d = await restoreDeletions(store, Array.isArray(parsed.deleted_sessions) ? parsed.deleted_sessions : []);
    const s = await restoreSessions(store, Array.isArray(parsed.sessions) ? parsed.sessions : []);
    const p = await restoreProfiles(store, Array.isArray(parsed.exercise_profiles) ? parsed.exercise_profiles : []);
    const b = await restoreBodyweights(store, Array.isArray(parsed.bodyweights) ? parsed.bodyweights : []);
    return {
      added: s.added,
      removed: d.removed,
      profilesAdded: p.profilesAdded,
      profilesUpdated: p.profilesUpdated,
      bodyweightsAdded: b.added,
      skipped: s.skipped + p.skipped,
      invalid: s.invalid + p.invalid,
    };
  }
  return restoreSessions(store, Array.isArray(parsed) ? parsed : [parsed]);
}

const LOAD_UNITS = ['lbs', 'kg'];

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => v == null || typeof v === 'string';
const isTextList = (v) => v == null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

// One empty entry in a set list or a rep list stops every screen that reads it.
const validSet = (set) => isRecord(set)
  && (set.reps == null || (Array.isArray(set.reps) && set.reps.every(isRecord)));

// A session document from a file is written only once its shape checks out:
// an id that is a string (or absent, fromWODIS assigns one), a start that
// parses as a date, exercises as an array with a string name and a sets
// array on each, every set and rep a record, notes as text, and a load unit
// from the whitelist (absent falls back to the app default). Anything else is
// counted as invalid and left out.
function validSessionDoc(raw) {
  const s = raw && raw.session;
  if (!s || typeof s !== 'object') return false;
  if (s.id != null && typeof s.id !== 'string') return false;
  if (typeof s.started_at !== 'string' || Number.isNaN(Date.parse(s.started_at))) return false;
  if (!Array.isArray(s.exercises) || !isText(s.notes)) return false;
  for (const ex of s.exercises) {
    if (!ex || typeof ex.display_name !== 'string' || !Array.isArray(ex.sets)) return false;
    if (!isText(ex.notes) || !ex.sets.every(validSet)) return false;
  }
  if (s.load_unit == null) s.load_unit = DEFAULT_LOAD_UNIT;
  return LOAD_UNITS.includes(s.load_unit);
}

async function restoreSessions(store, docs) {
  const have = new Set((await store.allSessions()).map((d) => d.session.id));
  const gone = new Set((await store.allDeleted()).map((t) => t.id));
  let added = 0;
  let skipped = 0;
  let invalid = 0;
  for (const raw of docs) {
    if (!validSessionDoc(raw)) { invalid += 1; continue; }
    const doc = fromWODIS(raw);
    if (have.has(doc.session.id)) continue;
    // Deleted here already: an older copy of the file still carrying it is not
    // news, it is the state we left behind.
    if (gone.has(doc.session.id)) { skipped += 1; continue; }
    await store.saveSession(doc);
    have.add(doc.session.id);
    added += 1;
  }
  return { added, skipped, invalid };
}

// Deletions made anywhere apply everywhere: record the tombstone, and remove
// the session if this device still holds it. Returns how many were removed
// here, so a device that only reads can say what left.
async function restoreDeletions(store, list) {
  const known = new Set((await store.allDeleted()).map((t) => t.id));
  const have = new Set((await store.allSessions()).map((d) => d.session.id));
  let removed = 0;
  for (const t of list) {
    const id = t && typeof t.id === 'string' ? t.id : null;
    if (!id) continue;
    if (known.has(id) && !have.has(id)) continue;
    await store.deleteSession(id, t.deleted_at);
    known.add(id);
    if (have.has(id)) { have.delete(id); removed += 1; }
  }
  return { removed };
}

// A weigh-in is one fact per day; a date already on record here wins over the
// file (the device that logged it is the authority on its own morning).
async function restoreBodyweights(store, list) {
  const have = new Set((await store.allBodyweights()).map((b) => b.date));
  let added = 0;
  for (const b of list) {
    if (!b || typeof b.date !== 'string' || !(b.v > 0) || have.has(b.date)) continue;
    await store.saveBodyweight({ date: b.date, v: b.v, unit: b.unit === 'kg' ? 'kg' : 'lbs' });
    have.add(b.date);
    added += 1;
  }
  return { added };
}

// Rename an exercise everywhere: every session document (the file is the
// source of truth, so history itself is corrected), then the profile key.
// Renaming onto an existing exercise merges the two histories; the newer
// profile wins. Returns the number of sessions rewritten.
export async function renameExercise(store, oldName, newName) {
  const from = normalizeName(oldName);
  const to = normalizeName(newName);
  const clean = newName.trim();
  let touched = 0;
  for (const d of await store.allSessions()) {
    let hit = false;
    for (const ex of d.session.exercises) {
      if (normalizeName(ex.display_name) === from) { ex.display_name = clean; hit = true; }
    }
    if (hit) { await store.saveSession(d); touched += 1; }
  }
  const src = await store.getProfile(from);
  const now = new Date().toISOString();
  if (to === from) {
    if (src) await store.saveProfile({ ...src, display_name: clean, updated_at: now });
  } else {
    const dst = await store.getProfile(to);
    const winner = src && dst
      ? ((src.updated_at || '') > (dst.updated_at || '') ? src : dst)
      : (src || dst);
    if (winner) await store.saveProfile({ ...winner, name: to, display_name: clean, updated_at: now });
    if (src) await store.deleteProfile(from);
  }
  return touched;
}

// Batch renames from an imported map ({ atomic_renames: [{from, to}] }).
// Re-importing is a no-op: applied entries no longer match anything.
async function applyRenames(store, list) {
  let renames = 0;
  let renameSessions = 0;
  let skipped = 0;
  for (const r of list) {
    if (!r || !r.from || !r.to || normalizeName(r.from) === normalizeName(r.to)) { skipped += 1; continue; }
    const touched = await renameExercise(store, r.from, r.to);
    if (touched) { renames += 1; renameSessions += touched; } else skipped += 1;
  }
  return { renames, renameSessions, skipped };
}

// What the screens read off a lift profile has to be what they expect: a name,
// a note that is text, and muscles as lists of words.
const validProfile = (p) => isRecord(p) && typeof p.name === 'string' && !!p.name && isText(p.notes)
  && (p.muscles == null || (isRecord(p.muscles) && isTextList(p.muscles.major) && isTextList(p.muscles.minor)));

// Newer updated_at wins; a hand-edited profile on the device never loses to a
// stale seed file.
async function restoreProfiles(store, list) {
  let profilesAdded = 0;
  let profilesUpdated = 0;
  let skipped = 0;
  let invalid = 0;
  for (const p of list) {
    if (!validProfile(p)) { invalid += 1; continue; }
    const existing = await store.getProfile(p.name);
    if (!existing) { await store.saveProfile(p); profilesAdded += 1; continue; }
    if ((p.updated_at || '') > (existing.updated_at || '')) { await store.saveProfile(p); profilesUpdated += 1; }
    else skipped += 1;
  }
  return { profilesAdded, profilesUpdated, skipped, invalid };
}
