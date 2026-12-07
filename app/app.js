import { BUILT_IN, MUSCLES, GROUPS, CHIPS, STAPLES, EQUIPMENT, HEVY_ALIAS, HOWTO, TAGS, photoUrl } from './exercises.js';
import {
  uid, toUnit, fromUnit, fmtNum, fmtW, fmtBig, fmtClock, fmtDuration, parseTime, parseNum, e1rm, isWork,
  workoutVolume, workoutSetCount, bests, prsFor, PR_LABEL, previousSets, weeklyCounts, streakWeeks, progression, weekStart,
  RANGES, DEFAULT_RANGE, stepFor, suggest, plan, sessionsOf, warmups, hrStats, hrPerExercise, cardioSpans, HR_V, muscleWeek, nextRoutine, nextGymDay, dayIndex, startOfDay,
  hevyWorkouts, kindFromSets, matchExercise, routinesFromHistory, daysFromHistory, autoSend, backupOk, mergeBackup, parseStore, timedFetch, askError, ASK_MS, SEND_MS,
} from './logic.js';

// ---------- features off ----------
// Hidden from the screen only (Paul, 2026-12-06: "hide from UI, keep data"): saved data, code and the
// paul-hub routes all stay. To bring a feature back, take its name out of this list.
//   extras: routines outside the rotation (Routines › Extras, Save to extras in Ask, Start <extra> on Today)
//   hr:     heart rate from AirPods (Profile › Heart rate, the Heart rate card, the "Lift start" Shortcut)
const OFF = new Set(['extras', 'hr']);
const isOn = (f) => !OFF.has(f);

// ---------- storage ----------
// Everything lives in one localStorage record on this device. Export in Profile is the backup.
// The key stays lift.v1 so Lift 1 data carries over; Lift 2 only adds fields.
const KEY = 'lift.v1';
const EMPTY = () => ({
  custom: [], routines: [], workouts: [], active: null,
  // Routines outside the rotation (Paul, 2026-11-13): Claude's home abs and the like. One never moves
  // the rotation, but it does count as that day's workout: home instead of the gym (ticks the to-do).
  extras: [], restFor: {}, settings: { unit: 'kg', rest: 90 }, lastBackup: null,
  // Gym days Monday-first, and a routine picked by hand to go next (cleared when one is finished).
  plan: { days: [true, false, true, false, true, false, false], pick: null },
  sync: {}, // paul-hub: { at, dirty, error }
});

// A record that cannot be read is not thrown away: it is copied to lift.v1.bad (an older copy there
// is left alone), Lift starts empty and says so once, and sends nothing to paul-hub by itself
// (sync.hold) until a restore or Send now.
let badLoad = false, badKept = false;
function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch {}
  if (!raw) return EMPTY();
  const read = parseStore(raw);
  if (read) {
    const d = { ...EMPTY(), ...read };
    d.plan = { ...EMPTY().plan, ...d.plan };
    return d;
  }
  badLoad = true;
  try {
    if (localStorage.getItem(KEY + '.bad') == null) localStorage.setItem(KEY + '.bad', raw);
    badKept = localStorage.getItem(KEY + '.bad') === raw;
  } catch {}
  return { ...EMPTY(), sync: { hold: true } };
}
let db = load();
let saveTimer = 0;
// Writes the record as it is now; false when the phone refuses.
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); return true; } catch { return false; }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!persist()) toast('Could not save on this device');
  // Set by set during a workout stays on the phone; the hub hears once it is finished.
  if (!db.active) syncSoon();
}
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); }
// Typing is saved 300 ms after the last key. Lock the phone or leave the app inside that time and
// the timer may never run, so a save that is still waiting is written at once when the page is
// hidden or closed.
function flushSave() { if (saveTimer) save(); }
addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
navigator.storage?.persist?.().catch(() => {});

/* Views: which screens and sheets get opened, counted on this phone per day and sent to paul-hub
 * in one small beacon when the app is hidden (POST /api/views/:code, text/plain, no preflight).
 * Names only, never content. Nothing is sent without a code, so other people's phones send nothing.
 * Counts wait in localStorage until a beacon is queued; at most 60 names a day, 8 days kept.
 *
 *   Views.view('sheet:edit')   count one opening
 *   Views.flush()              send what is waiting now (called on hide)
 *
 * ADAPT per app: APP, the storage KEY's prefix, hub() (the hub base URL the app already uses),
 * code() (the code the app already has, or '' when it has none), who() ('' except Kitchen). */
const Views = (() => {
  const APP = 'lift';                        // todo | morning | lift | kitchen | feeling | door
  const KEY = APP + '.views';                // apps on one origin share localStorage: keep the app in the key
  const hub = () => HUB;
  const code = () => db.settings.hub || '';  // the app's own code; '' = send nothing
  const who = () => '';
  const MAX_NAMES = 60, KEEP_DAYS = 8;
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  function view(name) {
    if (!/^[a-z0-9][a-z0-9:._-]{0,39}$/.test(name)) return;
    const all = load(), d = today(), day = all[d] || (all[d] = {});
    if (!(name in day) && Object.keys(day).length >= MAX_NAMES) return;
    day[name] = Math.min((day[name] || 0) + 1, 2000);
    const keep = Object.keys(all).sort().slice(-KEEP_DAYS);
    save(Object.fromEntries(keep.map((k) => [k, all[k]])));
  }
  function flush() {
    const c = code(), days = load();
    if (!c || !Object.keys(days).length || !navigator.sendBeacon) return;
    const body = JSON.stringify(who() ? { app: APP, who: who(), days } : { app: APP, days });
    try { if (navigator.sendBeacon(`${hub()}/api/views/${encodeURIComponent(c)}`, new Blob([body], { type: 'text/plain' }))) save({}); } catch {}
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(); else view('open');
  });
  view('open');
  return { view, flush };
})();
/* What Lift counts (2026-12-07, for the apps review):
 *   open                              the app opened or came back on screen (Views itself)
 *   today, routines, history, profile a tab tapped (switchTab)
 *   workout, routine, exercise, exercises, workout-detail, find
 *                                     a screen opened with go() (the workout is view "active");
 *                                     reopening on a running workout at launch is only "open"
 *   summary                           the summary after Finish (finishWorkout)
 *   sheet:<name>                      a sheet opened with a name (openSheet's `name`): peek, pick, replace,
 *                                     new-exercise, edit-exercise, reorder, add-routine, set-menu, rest,
 *                                     exercise-menu, make-next, routine-menu, workout-menu, custom-menu,
 *                                     add-to-routine. OK and confirm boxes have none and are not counted. */
const VIEW_NAME = { active: 'workout', workoutDetail: 'workout-detail' };
const viewName = (v) => VIEW_NAME[v] || v;

const unit = () => db.settings.unit;

// ---------- exercises ----------
// Lift's own list (Hevy-style names, yours included) comes first everywhere. The 868 of
// free-exercise-db load after start as "db:<id>" and show under "More exercises".
let exdb = new Map();
let exMap = new Map();
// Photos count, muscles and steps for an exercise: free-exercise-db, with Lift's own HOWTO on top.
const infoFor = (e) => {
  const own = HOWTO[e.id], base = e.ref ? exdb.get(e.ref) : null;
  return own ? { photos: 0, ...base, ...own } : base;
};
// Search words as typed, made forgiving: "raises" finds "Raise", "laying" finds "Lying".
const searchWords = (q) => q.toLowerCase().split(/\s+/).filter(Boolean)
  .map((w) => (w === 'laying' ? 'lying' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
// What a search looks through: name, muscle and any extra words in TAGS.
const hay = (e) => `${e.name} ${e.muscle} ${TAGS[e.id] || ''}`.toLowerCase();
// A chip is one muscle or a group of them (Legs = Quads, Hamstrings, Glutes, Calves).
const inMuscle = (e, m) => !m || e.muscle === m || !!GROUPS[m]?.includes(e.muscle);
const groupOf = (m) => (GROUPS[m] ? m : Object.keys(GROUPS).find((g) => GROUPS[g].includes(m)) || m);
// The chip rows: the groups, and once Arms or Legs is picked, its muscles in a row below.
function muscleChips(sel, attr) {
  const top = groupOf(sel);
  const chip = (m, label, on) => `<button data-${attr}="${m}" class="chip${on ? ' on' : ''}">${label}</button>`;
  const row = ['', ...CHIPS].map((m) => chip(m, m || 'All', m === top)).join('');
  const sub = GROUPS[top] ? `<div class="chips sub">${chip(top, 'All ' + top.toLowerCase(), sel === top)}${GROUPS[top].map((m) => chip(m, m, m === sel)).join('')}</div>` : '';
  return `<div class="chips">${row}</div>${sub}`;
}
// Good picks for a chip: its staples, or for Arms and Legs the top two of each muscle in it.
const goodPicks = (m) => [...new Set(GROUPS[m] ? GROUPS[m].flatMap((x) => (STAPLES[x] || []).slice(0, 2)) : STAPLES[m] || [])].map(getEx);
const LIB_REFS = new Set(BUILT_IN.map((b) => b.ref).filter(Boolean));
function buildExMap() {
  const more = [...exdb.values()].map((d) => ({ id: 'db:' + d.id, name: d.name, muscle: d.muscle, equip: d.equip, kind: d.kind, ref: d.id, db: true }));
  exMap = new Map([...more, ...BUILT_IN, ...db.custom].map((e) => [e.id, e]));
}
buildExMap();
async function loadExdb() {
  try {
    const rows = await (await fetch('exdb.json')).json();
    exdb = new Map(rows.map((d) => [d.id, d]));
    buildExMap();
    if (!document.activeElement?.matches('input, select, textarea')) rerender();
  } catch {}
}
const getEx = (id) => exMap.get(id) || (String(id).startsWith('db:')
  ? { id, name: id.slice(3).replace(/_/g, ' '), muscle: 'Other', equip: 'Other', kind: 'wr', ref: id.slice(3), db: true }
  : { id, name: 'Unknown exercise', muscle: 'Other', equip: 'Other', kind: 'wr' });
const kindOf = (id) => getEx(id).kind;
const byName = (a, b) => a.name.localeCompare(b.name);
const allExercises = () => [...BUILT_IN, ...db.custom].map((e) => exMap.get(e.id) || e).sort(byName);
const moreExercises = () => [...exMap.values()].filter((e) => e.db && !LIB_REFS.has(e.ref)).sort(byName);
const doneWorkouts = () => [...db.workouts].sort((a, b) => b.start - a.start);

// Rep range of a routine item; Lift 1 routines had none, so weight × reps gets 8–12.
const rangeOf = (it) => (kindOf(it.exId) === 'wr' ? [it.lo ?? DEFAULT_RANGE[0], it.hi ?? DEFAULT_RANGE[1]] : [null, null]);
const rangeText = (lo, hi) => (lo ? `${lo}–${hi}` : '');
// Reps or time for an item without a rep range (an extra's "15 reps", "40 s").
const targetText = (it) => (it.seconds ? `${it.seconds} s` : it.lo ? `${it.lo === it.hi ? it.lo : `${it.lo}–${it.hi}`} reps` : '');
const itemSets = (it, lo, hi) => (lo ? `${it.sets} × ${rangeText(lo, hi)}` : it.target ? `${it.sets} × ${it.target}` : `${it.sets} set${it.sets === 1 ? '' : 's'}`);
// The weight to lift next time for one exercise: from its last session, lower after a break
// of two weeks or more, then climbing back. Without a rep range only a break gives a number.
function nextFor(exId, lo, hi, done = doneWorkouts(), now = Date.now()) {
  const e = getEx(exId);
  if (e.kind !== 'wr') return null;
  return plan(sessionsOf(done, exId), lo, hi, stepFor(e.equip, unit()), now);
}

function thumb(e, cls = '') {
  return e.ref
    ? `<img class="thumb ${cls}" src="${photoUrl(e.ref)}" alt="" loading="lazy" decoding="async">`
    : `<span class="thumb glyph ${cls}">${icon('dumbbell')}</span>`;
}

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

// A short message at the top; with `undo` it carries an Undo button and stays a little longer.
function toast(text, undo) {
  const t = $('#toast');
  t.innerHTML = esc(text) + (undo ? '<button class="toast-undo">Undo</button>' : '');
  t.classList.toggle('act', !!undo);
  t.onclick = undo ? (e) => { if (e.target.closest('.toast-undo')) { t.classList.remove('show'); undo(); } } : null;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), undo ? 4500 : 2200);
}

// Value of one set as a lifter reads it: "60 kg × 8", "12 reps", "1:30".
function setText(s, kind) {
  if (kind === 'r') return s.w ? `+${fmtW(s.w, unit())} ${unit()} × ${s.r ?? 0}` : `${s.r ?? 0} reps`;
  if (kind === 't') return fmtClock(s.t || 0);
  return `${fmtW(s.w || 0, unit())} ${unit()} × ${s.r ?? 0}`;
}
function volText(kg) { return `${fmtBig(toUnit(kg, unit()))} ${unit()}`; }

// ---------- navigation ----------
// Four tabs, each with its own stack of pushed views. Browser back pops the stack.
let tab = 'today';
const roots = { today: { view: 'today' }, routines: { view: 'routines' }, history: { view: 'history' }, profile: { view: 'profile' } };
let stack = [];
const cur = () => stack[stack.length - 1] || roots[tab];

function go(v, count = true) {
  if (count) Views.view(viewName(v.view));
  cur().y = scrollY;
  stack.push(v);
  history.pushState({ n: stack.length }, '');
  render();
  scrollTo(0, 0);
}
function back() {
  if (stack.length) history.back();
}
// Every pushed entry carries its depth (n), so a step back trims the stack to that depth. A jump
// Lift makes itself (Finish going back to the summary, a tab switch) has already set the stack, so
// its popstate finds nothing to trim: it no longer pops the summary it just put there.
addEventListener('popstate', (e) => {
  const n = Number.isInteger(e.state?.n) ? e.state.n : stack.length - 1;
  if (stack.length <= n || !stack.length) return;
  stack.length = Math.max(n, 0);
  render();
  scrollTo(0, cur().y || 0);
});
function switchTab(t) {
  if (t === tab && !stack.length) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
  Views.view(t);
  cur().y = scrollY;
  const n = stack.length;
  stack = [];
  tab = t;
  if (n) history.go(-n);
  render();
  scrollTo(0, roots[t].y || 0);
}

// ---------- render ----------
const VIEWS = {};
function render() {
  const v = cur();
  const full = ['active', 'routine', 'summary'].includes(v.view);
  document.body.classList.toggle('full', full);
  $('#tabs').hidden = full;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  $('#resume').hidden = !db.active || full;
  if (db.active) $('#resume-name').textContent = db.active.name.trim() || 'Workout';
  $('#view').innerHTML = VIEWS[v.view](v);
  VIEWS[v.view].after?.(v);
  restUp(rest.end && v.view === 'active');
  tick();
}
// Draw the screen again where it was. On the workout, the exercise just used (anchorEx) keeps its place
// on screen, so an exercise closing above it does not move it.
let anchorEx = null;
function rerender() {
  const y = scrollY;
  const at = cur().view === 'active' && db.active && anchorEx ? db.active.exercises.indexOf(anchorEx) : -1;
  const top = at >= 0 ? document.querySelector(`.ex[data-ei="${at}"]`)?.getBoundingClientRect().top : null;
  anchorEx = null;
  render();
  scrollTo(0, y);
  const now = top != null ? document.querySelector(`.ex[data-ei="${at}"]`)?.getBoundingClientRect().top : null;
  if (now != null) scrollBy(0, now - top);
}

// Lets WebKit show :active on touch, so every tap presses in (the kit).
document.addEventListener('touchstart', () => {}, { passive: true });
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]');
  if (t) switchTab(t.dataset.tab);
});
$('#resume').addEventListener('click', () => go({ view: 'active' }));

// ---------- sheets ----------
// A kit timing in ms, read from the stylesheet (reduced motion changes them there).
const ms = (v) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(v)) || 0;
function openSheet(inner, { tall = false, onClose, name } = {}) {
  if (name) Views.view('sheet:' + name);
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="scrim"></div><div class="sheet${tall ? ' tall' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${inner}</div>`;
  const sheet = wrap.querySelector('.sheet');
  // The kit's head row: the title on the left, one round close (44 px) on the right.
  const x = `<button class="sheet-x" data-x aria-label="Close">${icon('x')}</button>`;
  const head = sheet.querySelector(':scope > .pick-head');
  const title = sheet.querySelector(':scope > .sheet-title, :scope > .pick-head > .sheet-title');
  if (title) sheet.setAttribute('aria-label', title.textContent);
  if (head) head.insertAdjacentHTML('beforeend', x);
  else if (title) title.outerHTML = `<div class="sheet-head">${title.outerHTML}${x}</div>`;
  else sheet.querySelector('.grab').insertAdjacentHTML('afterend', `<div class="sheet-head"><span class="sheet-title"></span>${x}</div>`);
  $('#sheets').append(wrap);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), ms('--t-exit') + 40);
    onClose?.();
  };
  wrap.querySelector('.scrim').addEventListener('click', close);
  sheet.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); });
  swipeToClose(sheet, wrap.querySelector('.scrim'), close);
  return { el: sheet, close };
}

// Drag a sheet down to close it, from anywhere: lists inside it hand over once they are scrolled to the top.
function swipeToClose(sheet, scrim, close) {
  let y0 = 0, x0 = 0, t0 = 0, dy = 0, mode = null; // null = undecided, 'drag', 'off'
  const scrollerAt = (el) => {
    for (; el && el !== sheet.parentNode; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return null;
  };
  let scroller = null;
  sheet.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || e.target.closest('.ro-row')) { mode = 'off'; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = performance.now(); dy = 0; mode = null;
    scroller = scrollerAt(e.target);
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (mode === 'off') return;
    const d = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
    if (mode === null) {
      if (Math.abs(d) < 6 && Math.abs(dx) < 6) return;
      // Only a downward pull, and only when whatever is under the finger can't scroll up any more.
      mode = d > 0 && Math.abs(d) > Math.abs(dx) && (!scroller || scroller.scrollTop <= 0) ? 'drag' : 'off';
      if (mode === 'off') return;
      y0 = e.touches[0].clientY;
      sheet.style.transition = scrim.style.transition = 'none';
      document.activeElement?.blur?.();
    }
    e.preventDefault();
    dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
    scrim.style.opacity = String(Math.max(0, 1 - dy / sheet.offsetHeight));
  }, { passive: false });
  const end = () => {
    if (mode !== 'drag') { mode = null; return; }
    mode = null;
    const fast = dy / (performance.now() - t0) > 0.6;
    sheet.style.transition = sheet.style.transform = scrim.style.transition = scrim.style.opacity = '';
    if (dy > Math.min(140, sheet.offsetHeight * 0.3) || (fast && dy > 40)) close();
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
}

// A short menu. It closes with the round close in its head, a tap outside it or a pull down.
// `name` is what Views counts it as (sheet:<name>), never the title: that can be Paul's own words.
function actionSheet(title, items, name) {
  const s = openSheet(`${title ? `<p class="sheet-title">${esc(title)}</p>` : ''}
    <div class="menu">${items.map((it, i) => `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${esc(it.label)}</button>`).join('')}</div>`, { name });
  s.el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    s.close();
    if (b.dataset.i != null) items[+b.dataset.i].fn();
  });
}

// One thing to read, one button. Resolves when it is closed.
function notice(title, text) {
  return new Promise((res) => {
    const s = openSheet(`<p class="sheet-title">${esc(title)}</p><p class="sheet-text">${esc(text)}</p><button class="btn primary block" data-ok>OK</button>`, { onClose: res });
    s.el.addEventListener('click', (e) => { if (e.target.closest('[data-ok]')) s.close(); });
  });
}

function confirmBox(title, text, ok = 'OK', danger = false) {
  return new Promise((res) => {
    let answer = false;
    const s = openSheet(`<p class="sheet-title">${esc(title)}</p>${text ? `<p class="sheet-text">${esc(text)}</p>` : ''}
      <div class="row2"><button class="btn soft" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div>`,
    { onClose: () => res(answer) });
    s.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-yes]')) { answer = true; s.close(); }
      if (e.target.closest('[data-no]')) s.close();
    });
  });
}

// ---------- exercise picker ----------
function pickRow(e, picked, multi) {
  const n = picked.indexOf(e.id);
  return `<div class="pick-row${n >= 0 ? ' on' : ''}">
    <button class="pick-peek" data-peek="${e.id}" aria-label="Look at ${esc(e.name)}">${thumb(e)}<span class="peek-dot">i</span></button>
    <button class="pick-main" data-id="${e.id}">
      <span class="pick-txt"><b>${esc(e.name)}</b><small>${esc(e.muscle)} · ${esc(e.equip)}</small></span>
      ${multi ? `<span class="pick-mark">${n >= 0 ? n + 1 : ''}</span>` : icon('chev', 'dim')}</button></div>`;
}

// A look at one exercise from the picker, before it goes in: photos, muscles, steps, your last time.
function peekExercise(id, { multi, picked, onPick }) {
  const e = getEx(id);
  const info = infoFor(e);
  const done = doneWorkouts();
  const times = done.filter((wk) => wk.exercises.some((x) => x.exId === id)).length;
  const last = times ? previousSets(done, id).filter((x) => x.type !== 'w').slice(0, 3) : [];
  const on = picked.includes(id);
  const s = openSheet(`
    <p class="sheet-title">${esc(e.name)}</p>
    <div class="peek-body">
      <p class="sheet-text">${esc(e.muscle)} · ${esc(e.equip)} · ${times ? `done ${times}×${last.length ? `, last ${last.map((x) => setText(x, e.kind)).join(', ')}` : ''}` : 'not done yet'}</p>
      ${photosHtml(e, info)}
      ${howToHtml(e, info)}
    </div>
    <div class="row2 peek-go"><button class="btn soft" data-no>Back</button>
      <button class="btn primary" data-yes>${!multi ? 'Use this' : on ? 'Remove' : 'Add'}</button></div>`, { tall: true, name: 'peek' });
  s.el.addEventListener('click', (ev) => {
    const flip = ev.target.closest('[data-flip]');
    if (flip) { tapFlip(flip); return; }
    if (ev.target.closest('[data-no]')) s.close();
    if (ev.target.closest('[data-yes]')) { s.close(); onPick(id); }
  });
}

// Start/finish photos and the how-to for an exercise; shared by the exercise page and the picker.
function photosHtml(e, info) {
  return e.ref ? `<button class="flip${info?.photos === 1 ? ' one' : ''}" data-flip aria-label="Start and finish position, tap to pause">
      <img src="${photoUrl(e.ref, 0)}" alt="Start position">
      ${info?.photos === 1 ? '' : `<img class="b" src="${photoUrl(e.ref, 1)}" alt="Finish position">`}
      <span class="flip-tag">Start ⇄ finish</span>
    </button>` : '';
}
// A tap on the photos pauses the start/finish fade, or plays it again once its four turns are over.
function tapFlip(flip) {
  const b = flip.querySelector('img.b');
  const running = b?.getAnimations().some((a) => a.playState !== 'finished');
  if (b && !running && !matchMedia('(prefers-reduced-motion: reduce)').matches) { flip.classList.remove('paused'); flip.classList.toggle('again'); return; }
  flip.classList.toggle('paused');
}
function howToHtml(e, info) {
  const yt = `https://www.youtube.com/results?search_query=${encodeURIComponent(e.name.replace(/\(.*?\)/g, '') + ' ' + (e.equip !== 'Other' && e.equip !== 'Bodyweight' ? e.equip : '') + ' proper form')}`;
  return `${info ? `<div class="muscles">${info.prim.map((m) => `<span class="chip main">${esc(m)}</span>`).join('')}${info.sec.map((m) => `<span class="chip">${esc(m)}</span>`).join('')}</div>
      <ol class="steps">${info.steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol>` : e.ref ? '<p class="empty">Steps are still loading.</p>' : '<p class="empty">No photos or steps for this one.</p>'}
      <a class="btn soft block" href="${yt}" target="_blank" rel="noopener">${icon('video')}Watch on YouTube</a>
      ${e.ref && !HOWTO[e.id] ? '<p class="credit">Photos and steps: free-exercise-db (public domain).</p>' : ''}`;
}

function pickExercises({ multi = true, title = 'Add exercises', onDone }) {
  let q = '', muscle = '', picked = [];
  const s = openSheet(`
    <div class="pick-head">
      <p class="sheet-title">${esc(title)}</p>
      <button class="link" data-new>New</button>
    </div>
    <label class="search">${icon('search')}<input type="search" placeholder="Search ${exMap.size} exercises" data-q autocomplete="off"></label>
    <div class="chipbox" data-chips>${muscleChips('', 'm')}</div>
    <div class="pick-list" data-list></div>
    ${multi ? '<button class="btn primary block pick-go" data-go disabled>Add exercises</button>' : ''}`, { tall: true, name: multi ? 'pick' : 'replace' });
  const list = $('[data-list]', s.el);
  const draw = () => {
    const words = searchWords(q);
    const fits = (e) => inMuscle(e, muscle) && words.every((w) => hay(e).includes(w));
    // A muscle picked and nothing typed: its good picks first.
    const good = muscle && !words.length ? goodPicks(muscle) : [];
    const rows = allExercises().filter(fits).filter((e) => !good.includes(e));
    // The big database only shows once you search or pick a muscle, so the list stays short.
    const more = words.length || muscle ? moreExercises().filter(fits).slice(0, 120) : [];
    list.innerHTML = (good.length ? `<p class="pick-sec">Good picks</p>${good.map((e) => pickRow(e, picked, multi)).join('')}<p class="pick-sec">All ${esc(muscle.toLowerCase())}</p>` : '')
      + rows.map((e) => pickRow(e, picked, multi)).join('')
      + (more.length ? `<p class="pick-sec">More exercises · photos and steps</p>${more.map((e) => pickRow(e, picked, multi)).join('')}` : '')
      + (!rows.length && !more.length ? `<p class="empty">No exercise called “${esc(q)}”. Tap New to make it.</p>` : '')
      + (!words.length && !muscle && exdb.size ? `<p class="pick-hint">Search to see ${exdb.size} more exercises with photos and steps.</p>` : '');
    const go = $('[data-go]', s.el);
    if (go) { go.disabled = !picked.length; go.textContent = picked.length ? `Add ${picked.length} exercise${picked.length > 1 ? 's' : ''}` : 'Add exercises'; }
  };
  draw();
  // Typing searches every exercise: a muscle chip picked earlier goes back to All.
  $('[data-q]', s.el).addEventListener('input', (e) => {
    q = e.target.value;
    if (q.trim() && muscle) { muscle = ''; $('[data-chips]', s.el).innerHTML = muscleChips('', 'm'); }
    draw();
  });
  s.el.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-m]');
    if (chip) {
      muscle = chip.dataset.m;
      $('[data-chips]', s.el).innerHTML = muscleChips(muscle, 'm');
      draw();
      return;
    }
    const choose = (id) => {
      if (!multi) { s.close(); onDone([id]); return; }
      const i = picked.indexOf(id);
      i >= 0 ? picked.splice(i, 1) : picked.push(id);
      draw();
    };
    const peek = e.target.closest('[data-peek]');
    if (peek) { peekExercise(peek.dataset.peek, { multi, picked, onPick: choose }); return; }
    const row = e.target.closest('[data-id]');
    if (row) { choose(row.dataset.id); return; }
    if (e.target.closest('[data-go]')) { s.close(); onDone(picked); return; }
    if (e.target.closest('[data-new]')) {
      editCustom(null, (ex) => {
        if (!multi) { s.close(); onDone([ex.id]); return; }
        picked.push(ex.id);
        q = ''; $('[data-q]', s.el).value = '';
        draw();
      });
    }
  });
}

// Create or rename a custom exercise.
function editCustom(ex, onSaved) {
  const e = ex || { name: '', muscle: 'Chest', equip: 'Barbell', kind: 'wr' };
  const s = openSheet(`
    <p class="sheet-title">${ex ? 'Edit exercise' : 'New exercise'}</p>
    <label class="field"><span>Name</span><input data-name value="${esc(e.name)}" maxlength="60" placeholder="e.g. Incline Row (Machine)"></label>
    <div class="row2">
      <label class="field"><span>Muscle</span><select data-muscle>${MUSCLES.map((m) => `<option${m === e.muscle ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      <label class="field"><span>Equipment</span><select data-equip>${EQUIPMENT.map((m) => `<option${m === e.equip ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
    </div>
    <div class="field"><span>Log it as</span>
      <div class="seg" data-kind>${[['wr', 'Weight × reps'], ['r', 'Reps'], ['t', 'Time']].map(([k, l]) => `<button data-k="${k}" class="${k === e.kind ? 'on' : ''}"${ex ? ' disabled' : ''}>${l}</button>`).join('')}</div>
    </div>
    <button class="btn primary block" data-save>Save</button>`, { name: ex ? 'edit-exercise' : 'new-exercise' });
  let kind = e.kind;
  const name = $('[data-name]', s.el);
  if (!ex) setTimeout(() => name.focus(), 260);
  s.el.addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-k]');
    if (k && !k.disabled) { kind = k.dataset.k; for (const b of s.el.querySelectorAll('[data-k]')) b.classList.toggle('on', b === k); }
    if (ev.target.closest('[data-save]')) {
      const n = name.value.trim();
      if (!n) { name.focus(); toast('Give it a name'); return; }
      const clash = allExercises().find((x) => x.name.toLowerCase() === n.toLowerCase() && x.id !== e.id);
      if (clash) { toast('That name is taken'); return; }
      const muscle = $('[data-muscle]', s.el).value, equip = $('[data-equip]', s.el).value;
      let saved;
      if (ex) { Object.assign(ex, { name: n, muscle, equip }); saved = ex; }
      else { saved = { id: 'c-' + uid(), name: n, muscle, equip, kind, custom: true }; db.custom.push(saved); }
      save();
      buildExMap();
      s.close();
      onSaved?.(saved);
    }
  });
}

// ---------- rest timer ----------
const rest = { end: 0, total: 0, doneAt: 0 };
let audio = null;
// 'ambient' lets the chime mix with Spotify instead of pausing it (iOS 17+);
// the context is suspended between chimes so it never holds the audio session.
function unlockAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    Promise.resolve(audio.resume?.()).then(() => audio.suspend?.()).catch(() => {});
  } catch {}
}
function chime() {
  if (!audio) return;
  Promise.resolve(audio.resume?.()).then(() => {
    const t0 = audio.currentTime;
    for (const [i, f] of [[0, 784], [1, 1047]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.18);
      g.gain.linearRampToValueAtTime(0.12, t0 + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(t0 + i * 0.18); o.stop(t0 + i * 0.18 + 0.55);
    }
    setTimeout(() => audio.suspend?.(), 1000);
  }).catch(() => {});
}
function startRest(sec) {
  if (!sec) return;
  rest.end = Date.now() + sec * 1000;
  rest.total = sec;
  rest.doneAt = 0;
  if (db.active) { db.active.rest = { end: rest.end, total: sec }; saveSoon(); }
  $('#rest').classList.remove('over');
  restUp(cur().view === 'active');
  tick();
}
function stopRest() {
  rest.end = 0;
  if (db.active) { db.active.rest = null; saveSoon(); }
  restUp(false);
}
// The rest bar glides up over --t-sheet and away over --t-exit (app.css .rest.up).
function restUp(on) { $('#rest').classList.toggle('up', !!on); }
$('#rest').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rest]');
  if (!b) return;
  if (b.dataset.rest === 'skip') { stopRest(); return; }
  const d = Number(b.dataset.rest);
  rest.end = Math.max(Date.now() + 1000, rest.end + d * 1000);
  rest.total = Math.max(rest.total + d, 1);
  if (db.active) { db.active.rest = { end: rest.end, total: rest.total }; saveSoon(); }
  tick();
});

// ---------- clock ----------
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (db.active) keepAwake(true); });

function tick() {
  const a = db.active;
  if (a) {
    const el = fmtClock((Date.now() - a.start) / 1000);
    for (const id of ['a-time', 'resume-time']) { const n = document.getElementById(id); if (n) n.textContent = el; }
  }
  if (rest.end) {
    const left = (rest.end - Date.now()) / 1000;
    if (left <= 0) {
      if (!rest.doneAt) {
        rest.doneAt = Date.now();
        chime();
        navigator.vibrate?.([180, 90, 180]);
        $('#rest').classList.add('over');
        $('#rest-label').textContent = 'Rest done';
        $('#rest-time').textContent = '0:00';
        $('#rest-fill').style.transform = 'scaleX(0)';
      } else if (Date.now() - rest.doneAt > 3000) stopRest();
    } else {
      $('#rest-label').textContent = 'Rest';
      $('#rest-time').textContent = fmtClock(Math.ceil(left));
      $('#rest-fill').style.transform = `scaleX(${Math.min(1, left / rest.total)})`;
    }
  }
}
setInterval(tick, 500);

// ---------- active workout ----------
const newSet = (type = 'n') => ({ type, w: null, r: null, t: null, done: false });

// Last time's set for row j: the nth warm-up pairs with the nth warm-up, work sets with work sets.
function prevMatch(prev, sets, j) {
  const warm = sets[j].type === 'w';
  let n = 0;
  for (let k = 0; k < j; k++) if ((sets[k].type === 'w') === warm) n++;
  return prev.filter((p) => (p.type === 'w') === warm)[n];
}
// Rows for a new exercise block: last time's warm-ups, then `work` work sets (or last time's count).
function setsFrom(prev, work) {
  const warm = prev.filter((p) => p.type === 'w').length;
  const n = work || prev.filter(isWork).length || 3;
  return [...Array.from({ length: warm }, () => newSet('w')), ...Array.from({ length: Math.min(n, 8) }, () => newSet())];
}

// One exercise block of a new workout. A routine item brings its rep range, and with it
// the weight to lift today (sug), worked out once at the start.
// `seen` holds the muscles already started in this workout: the first weighted exercise of a
// muscle, and every barbell lift, is a heavy lift and gets warm-up sets when its weight is 20 kg or more.
function activeEx(it, done, seen = new Set()) {
  const [lo, hi] = it.lo !== undefined || it.sets ? rangeOf(it) : [null, null];
  const sug = nextFor(it.exId, lo, hi, done);
  const prev = previousSets(done, it.exId);
  let sets = it.types ? it.types.map((t) => newSet(t)) : setsFrom(prev, it.sets);
  const e = getEx(it.exId);
  if (e.kind === 'wr') {
    const heavy = e.equip === 'Barbell' || !seen.has(e.muscle);
    seen.add(e.muscle);
    const work = sug?.w ?? prev.filter((s) => isWork(s) && s.w).reduce((m, s) => Math.max(m, s.w), 0);
    const wu = heavy ? warmups(work, stepFor(e.equip, unit()), { back: !!sug?.back, min: e.equip === 'Barbell' ? 20 : 0 }) : [];
    if (wu.length) sets = [...wu.map((aim) => ({ ...newSet('w'), aim })), ...sets.filter((s) => s.type !== 'w')];
  }
  return { exId: it.exId, note: '', rest: db.restFor[it.exId] ?? db.settings.rest, lo, hi, sug, sets, ...(it.target && !lo ? { target: it.target } : {}) };
}
const musclesIn = (a) => new Set(a.exercises.map((ex) => getEx(ex.exId)).filter((e) => e.kind === 'wr').map((e) => e.muscle));

function startWorkout({ name = 'Workout', items = [], routineId = null, routineIds = routineId ? [routineId] : [], extraId = null } = {}) {
  if (db.active) { toast('Finish or discard the current workout first'); go({ view: 'active' }); return; }
  const done = doneWorkouts();
  const seen = new Set();
  db.active = { id: uid(), name, start: Date.now(), routineId, routineIds, ...(extraId ? { extraId } : {}), exercises: items.map((it) => activeEx(it, done, seen)) };
  save();
  unlockAudio();
  if (tab !== 'today') { stack = []; tab = 'today'; }
  go({ view: 'active' });
  // AirPulse only measures while a workout runs: the "Lift start" Shortcut starts it.
  if (hrOn()) location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(HR_START_SHORTCUT);
}

function addToActive(ids) {
  const done = doneWorkouts();
  const seen = musclesIn(db.active);
  const from = db.active.exercises.length;
  for (const exId of ids) db.active.exercises.push(activeEx({ exId }, done, seen));
  // The first one added is the one to do now: it opens.
  if (ids.length) openEx = db.active.exercises[from];
  save();
  rerender();
  setTimeout(() => document.querySelector('.ex.open')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

// Two routines in one session: the second one's exercises go on the end (ones already in are kept
// as they are), the name joins up while it was never typed, and the rotation skips past both.
function addRoutineToActive(r) {
  const a = db.active;
  const ids = a.routineIds || (a.routineIds = a.routineId ? [a.routineId] : []);
  const names = ids.map((id) => db.routines.find((x) => x.id === id)?.name).filter(Boolean);
  const auto = !a.name.trim() || a.name.trim() === (names.join(' + ') || 'Workout');
  const done = doneWorkouts();
  const have = new Set(a.exercises.map((ex) => ex.exId));
  const from = a.exercises.length;
  const add = r.items.filter((it) => !have.has(it.exId));
  const seen = musclesIn(a);
  a.exercises.push(...add.map((it) => activeEx(it, done, seen)));
  ids.push(r.id);
  a.routineId = a.routineId || r.id;
  if (auto) a.name = [...names, r.name].join(' + ');
  save();
  rerender();
  const kept = r.items.length - add.length;
  toast(`Added ${r.name}${kept ? ` · ${kept} already in` : ''}`);
  if (add.length) setTimeout(() => document.querySelectorAll('.ex')[from]?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

function activeStats() {
  const a = db.active;
  let vol = 0, sets = 0;
  for (const ex of a.exercises) for (const s of ex.sets) if (s.done) { sets++; vol += (s.w || 0) * (s.r || 0); }
  return { vol, sets };
}
function paintStats() {
  if (!db.active) return;
  const { vol, sets } = activeStats();
  const v = $('#a-vol'), s = $('#a-sets');
  if (v) v.textContent = volText(vol);
  if (s) s.textContent = sets;
}

// Column headers and the two value fields of one kind of exercise.
const COLS = { wr: ['kg', 'Reps'], r: ['Reps'], t: ['Time'] };

// What an empty field means for set j: the suggested weight on work sets, else last
// time's numbers; reps from last time, else the bottom of the range.
function hintFor(ex, s, p) {
  if (s.aim) return { w: s.aim.w, up: false, r: s.aim.r, t: null };
  const sugW = ex.sug && s.type !== 'w' && s.type !== 'd' ? ex.sug.w : null;
  return { w: sugW ?? p?.w ?? null, up: sugW != null && ex.sug.up, r: p?.r ?? (s.type !== 'w' ? ex.lo : null) ?? null, t: p?.t ?? null };
}

// Heaviest work set before this workout, to light a PR as soon as a set beats it.
function recFor(exId, done) {
  return { had: previousSets(done, exId).length > 0, weight: bests(done, exId).weight };
}

// A set as the LAST TIME column and a closed card show it: "52.5 × 10" (kg is in the column title).
function shortSet(s, kind) {
  if (kind === 'wr') return `${fmtW(s.w || 0, unit())} × ${s.r ?? 0}`;
  return setText(s, kind);
}
// The tick is the kit's "cooked" glyph drawn as real children, so app.css styles its circle and its
// check apart (an empty ring; done, a filled disc and a check that draws). Generated: npm run icons-check -- --fix
const KIT_ICONS = {
// kit:begin
  'cooked': '<circle cx="12" cy="12" r="8.25"/><path d="M8.4 12.3l2.5 2.5 4.8-5"/>',
// kit:end
};
const TICK = `<svg class="tk" viewBox="0 0 24 24" aria-hidden="true">${KIT_ICONS.cooked}</svg>`;

function setRow(ex, s, j, prev, kind, rec) {
  let n = 0;
  for (let k = 0; k <= j; k++) if (ex.sets[k].type !== 'w') n++;
  const label = s.type === 'w' ? 'W' : s.type === 'd' ? 'D' : s.type === 'f' ? 'F' : n;
  const p = prevMatch(prev, ex.sets, j);
  const prevTxt = p ? shortSet(p, kind) : '—';
  const h = hintFor(ex, s, p);
  const pr = s.done && kind === 'wr' && s.type !== 'w' && rec?.had && s.w > rec.weight + 1e-9;
  const u = unit();
  let fields = '';
  if (kind === 'wr') fields = `<input class="in" data-f="w" inputmode="decimal" enterkeyhint="next" aria-label="Weight in ${u}" placeholder="${h.w != null ? fmtW(h.w, u) : ''}" value="${s.w != null ? fmtW(s.w, u) : ''}">
      <input class="in" data-f="r" inputmode="numeric" enterkeyhint="done" aria-label="Reps" placeholder="${h.r ?? ''}" value="${s.r ?? ''}">`;
  else if (kind === 'r') fields = `<input class="in" data-f="r" inputmode="numeric" enterkeyhint="done" aria-label="Reps" placeholder="${h.r ?? ''}" value="${s.r ?? ''}">`;
  else fields = `<input class="in" data-f="t" inputmode="numeric" enterkeyhint="done" aria-label="Time" placeholder="${h.t ? fmtClock(h.t) : '0:00'}" value="${s.t != null ? fmtClock(s.t) : ''}">`;
  const now = !s.done && ex.sets.findIndex((x) => !x.done) === j;
  return `<div class="set-swipe"><span class="set-del" aria-hidden="true">Delete</span><div class="set-row${s.done ? ' done' : ''}${now ? ' cur' : ''}${pr ? ' is-pr' : ''}" data-si="${j}">
    <button class="set-no t-${s.type}" data-setmenu aria-label="Set ${label} options">${label}</button>
    <button class="prev" data-prev ${p ? '' : 'disabled'}><span>${esc(prevTxt)}</span></button>
    ${pr ? '<i class="pr">PR</i>' : ''}${fields}
    <button class="tick" data-tick aria-label="${s.done ? 'Mark set not done' : 'Mark set done'}">${TICK}</button>
  </div></div>`;
}

// Today's target for an exercise: "↑ 95 kg" in the meta row; tapping it says why.
const weeksOff = (days) => `${Math.round(days / 7)} week${Math.round(days / 7) === 1 ? '' : 's'}`;
const sugWhy = (ex) => {
  const u = unit(), s = ex.sug, w = `${fmtW(s.w, u)} ${u}`;
  const warm = ex.sets.filter((x) => x.aim).length;
  const tail = warm ? ` ${warm} warm-up${warm === 1 ? '' : 's'} first.` : '';
  if (s.back) return `Back after ${weeksOff(s.back.days)}: ${w}, ${Math.round(s.back.cut * 100)}% under the ${fmtW(s.back.to, u)} ${u} you did last. It climbs back over the next sessions.${tail}`;
  if (s.climb) return `Climbing back to ${fmtW(s.climb.to, u)} ${u} after your break: ${w} today.${tail}`;
  return (s.up ? `Going up to ${w}. You hit ${ex.hi} on every set last time.` : `Staying at ${w}. Get ${ex.hi} on every set to go up.`) + tail;
};
function sugNote(ex) {
  if (!ex.sug) return '';
  const u = unit(), s = ex.sug;
  const mark = s.back ? `${weeksOff(s.back.days).replace(/ weeks?/, ' wk')} off · ↓ ` : s.up ? '↑ ' : '';
  return `<button class="goal${s.up ? ' up' : ''}${s.back ? ' down' : ''}" data-sug aria-label="${esc(sugWhy(ex))}">${mark}${fmtW(s.w, u)} ${u}</button>`;
}

// The exercise that is open: the one Paul tapped open, else the first with a set still to do
// (-1 once every set is ticked: then every exercise is a closed card). Kept in memory only.
let openEx = null;
function openIndex(a) {
  const i = a.exercises.indexOf(openEx);
  return i >= 0 ? i : a.exercises.findIndex((ex) => ex.sets.some((s) => !s.done));
}
const restText = (ex) => `Rest ${ex.rest ? fmtClock(ex.rest) : 'off'}`;
const restChip = (ex) => `<button class="rest-chip" data-restpick aria-label="${restText(ex)}, change it">${icon('timer')}${restText(ex)}</button>`;
const targetOf = (ex, work) => (ex.lo ? `${work} × ${rangeText(ex.lo, ex.hi)}` : ex.target ? `${work} × ${ex.target}` : '');
// The best work set of a list: heaviest, then most reps, then longest.
const topSet = (sets) => sets.filter(isWork).sort((x, y) => (y.w || 0) - (x.w || 0) || (y.r || 0) - (x.r || 0) || (y.t || 0) - (x.t || 0))[0];

// The open exercise: photo, name and ⋯; the blue rest, the rep target and today's weight; the sets.
function exCard(ex, i, done) {
  const e = getEx(ex.exId);
  const prev = previousSets(done, ex.exId);
  const rec = recFor(ex.exId, done);
  const cols = COLS[e.kind];
  const target = targetOf(ex, ex.sets.filter((s) => s.type !== 'w').length);
  return `<section class="ex open" data-ei="${i}">
    <div class="ex-head">
      <button class="ex-name" data-open="${ex.exId}">${thumb(e, 'round')}<span>${esc(e.name)}</span></button>
      <button class="icon-btn" data-exmenu aria-label="More for ${esc(e.name)}">${icon('more')}</button>
    </div>
    <div class="ex-meta">${restChip(ex)}${target ? `<span class="ex-target">${esc(target)}</span>` : ''}${sugNote(ex)}</div>
    ${ex.note || ex.noting ? `<input class="ex-note" data-note placeholder="Note" value="${esc(ex.note)}" maxlength="200">` : ''}
    <div class="sets k-${e.kind}">
      <div class="sets-head"><span>Set</span><span>Last time</span>${cols.map((c) => `<span>${c === 'kg' ? unit() : c}</span>`).join('')}<span></span></div>
      ${ex.sets.map((s, j) => setRow(ex, s, j, prev, e.kind, rec)).join('')}
    </div>
    <button class="add-set" data-addset>${icon('plus')}Add set</button>
  </section>`;
}

// A closed exercise: photo, name, its rest in blue, the target and last time's best set. Once sets
// are ticked it counts them; all ticked, a green tick and the best set. A tap anywhere opens it.
function exShut(ex, i, done) {
  const e = getEx(ex.exId);
  const ticked = ex.sets.filter((s) => s.done);
  const n = ex.sets.length;
  let sub;
  if (n && ticked.length === n) {
    const best = topSet(ticked);
    sub = `<span class="donec">${icon('check')}${n} set${n === 1 ? '' : 's'} done</span>${best ? ` · ${esc(shortSet(best, e.kind))}` : ''}`;
  } else if (ticked.length) {
    sub = `${restChip(ex)} · ${ticked.length} of ${n} sets done`;
  } else {
    const target = targetOf(ex, ex.sets.filter((s) => s.type !== 'w').length) || `${n} set${n === 1 ? '' : 's'}`;
    const last = topSet(previousSets(done, ex.exId));
    sub = `${restChip(ex)} · ${esc(target)}${last ? ` · last ${esc(shortSet(last, e.kind))}` : ''}`;
  }
  return `<section class="ex shut" data-ei="${i}">
    <button class="ex-open" data-expand aria-expanded="false" aria-label="Open ${esc(e.name)}"></button>
    ${thumb(e, 'round')}
    <span class="ex-txt"><b>${esc(e.name)}</b><span class="ex-meta ex-sub">${sub}</span></span>
    ${icon('chev')}
  </section>`;
}

VIEWS.active = () => {
  const a = db.active;
  if (!a) return `<div class="pad"><p class="empty">No workout running.</p><button class="btn soft block" onclick="history.back()">Back</button></div>`;
  const done = doneWorkouts();
  const { vol, sets } = activeStats();
  const open = openIndex(a);
  return `<header class="bar a-bar">
      <button class="icon-btn" data-min aria-label="Minimise workout">${icon('down')}</button>
      <span class="bar-mid a-mid"><input class="wk-name" data-wkname value="${esc(a.name)}" maxlength="60" aria-label="Workout name"><small id="a-time">${fmtClock((Date.now() - a.start) / 1000)}</small></span>
      <button class="btn primary a-finish" data-finish>Finish</button>
    </header>
    <div class="a-stats"><span>Volume<b id="a-vol">${volText(vol)}</b></span><span>Sets<b id="a-sets">${sets}</b></span></div>
    <div class="a-list">
      ${a.exercises.length ? a.exercises.map((ex, i) => (i === open ? exCard : exShut)(ex, i, done)).join('') : `<div class="empty-card"><p><b>Get started</b></p><p>Add an exercise to begin logging sets.</p></div>`}
    </div>
    <div class="pad a-foot">
      <button class="btn soft block" data-addex>${icon('plus')}Add exercise</button>
      ${db.routines.length ? `<button class="btn soft block" data-addroutine>${icon('plus')}Add a routine</button>` : ''}
      <button class="btn danger-ghost block" data-discard>Discard workout</button>
    </div>`;
};
VIEWS.active.after = () => { if (db.active) keepAwake(true); };

function exAt(el) {
  const card = el.closest('[data-ei]');
  return card ? { i: +card.dataset.ei, ex: db.active.exercises[+card.dataset.ei] } : {};
}

// Typing never re-renders, so the keyboard stays up.
$('#view').addEventListener('input', (e) => {
  const a = db.active;
  if (!a || cur().view !== 'active') return;
  const t = e.target;
  if (t.matches('[data-wkname]')) { a.name = t.value; saveSoon(); return; }
  const { ex } = exAt(t);
  if (!ex) return;
  if (t.matches('[data-note]')) { ex.note = t.value; saveSoon(); return; }
  const f = t.dataset.f;
  if (!f) return;
  const s = ex.sets[+t.closest('[data-si]').dataset.si];
  if (f === 't') s.t = parseTimeEntry(t.value);
  else {
    const n = parseNum(t.value);
    s[f] = n == null ? null : f === 'w' ? fromUnit(n, unit()) : Math.round(n);
  }
  saveSoon();
  if (s.done) paintStats();
});
// Time typed like a microwave: "130" is 1:30, "45" is 45 seconds.
function parseTimeEntry(v) {
  const t = String(v).trim();
  if (!t) return null;
  if (t.includes(':')) return parseTime(t);
  if (!/^\d+$/.test(t)) return null;
  if (t.length <= 2) return Number(t);
  return Number(t.slice(0, -2)) * 60 + Number(t.slice(-2));
}
$('#view').addEventListener('focusout', (e) => {
  const t = e.target;
  if (t.dataset?.f === 't' && db.active) {
    const { ex } = exAt(t);
    const s = ex?.sets[+t.closest('[data-si]').dataset.si];
    if (s) t.value = s.t != null ? fmtClock(s.t) : '';
  }
});
$('#view').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('.in, [data-wkname], [data-note]')) e.target.blur();
});

$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'active' || !db.active) return;
  const a = db.active;
  const t = e.target;
  if (t.closest('[data-min]')) { back(); return; }
  if (t.closest('[data-finish]')) { finishWorkout(); return; }
  if (t.closest('[data-addex]')) { pickExercises({ onDone: addToActive }); return; }
  if (t.closest('[data-addroutine]')) {
    // In rotation order from the one due next, without the ones already in this workout.
    const ids = a.routineIds || [a.routineId];
    const list = db.routines, k = Math.max(0, list.indexOf(next()));
    const left = [...list.slice(k), ...list.slice(0, k)].filter((r) => !ids.includes(r.id));
    if (!left.length) { toast('Every routine is in this workout'); return; }
    actionSheet('Add a routine', left.map((r) => ({ label: `${r.name} · ${r.items.length} exercise${r.items.length === 1 ? '' : 's'}`, fn: () => addRoutineToActive(r) })), 'add-routine');
    return;
  }
  if (t.closest('[data-discard]')) {
    confirmBox('Discard workout?', 'Nothing from this session will be saved.', 'Discard', true).then((ok) => {
      if (!ok) return;
      db.active = null; save(); stopRest(); keepAwake(false);
      stack = []; history.go(-(history.state?.n || 1)); render();
    });
    return;
  }
  const open = t.closest('[data-open]');
  if (open) { go({ view: 'exercise', id: open.dataset.open }); return; }
  const { i, ex } = exAt(t);
  if (!ex) return;
  anchorEx = ex;
  if (t.closest('[data-expand]')) { openEx = ex; rerender(); return; }
  const row = t.closest('[data-si]');
  const j = row ? +row.dataset.si : -1;

  if (t.closest('[data-tick]')) { toggleSet(ex, j, row); return; }
  if (t.closest('[data-prev]')) {
    const p = prevMatch(previousSets(doneWorkouts(), ex.exId), ex.sets, j);
    if (!p) return;
    Object.assign(ex.sets[j], { w: p.w ?? null, r: p.r ?? null, t: p.t ?? null });
    save(); rerender(); return;
  }
  if (t.closest('[data-addset]')) {
    const last = ex.sets[ex.sets.length - 1];
    const s = newSet(last && last.type !== 'w' ? last.type : 'n');
    if (last && (last.w != null || last.r != null || last.t != null)) Object.assign(s, { w: last.w, r: last.r, t: last.t });
    ex.sets.push(s);
    save(); rerender(); return;
  }
  if (t.closest('[data-setmenu]')) {
    const s = ex.sets[j];
    const setType = (type) => () => { s.type = type; save(); rerender(); };
    actionSheet(`Set ${j + 1}`, [
      { label: 'Normal set', fn: setType('n') },
      { label: 'Warm-up set', fn: setType('w') },
      { label: 'Drop set', fn: setType('d') },
      { label: 'Failure set', fn: setType('f') },
      { label: 'Remove set', danger: true, fn: () => { ex.sets.splice(j, 1); if (!ex.sets.length) ex.sets.push(newSet()); save(); rerender(); } },
    ], 'set-menu');
    return;
  }
  if (t.closest('[data-restpick]')) {
    const opts = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
    actionSheet(`Rest after each ${getEx(ex.exId).name} set`, opts.map((sec) => ({
      label: (sec ? fmtClock(sec) : 'Off') + (sec === ex.rest ? '  ✓' : ''),
      fn: () => { ex.rest = sec; db.restFor[ex.exId] = sec; save(); rerender(); },
    })), 'rest');
    return;
  }
  if (t.closest('[data-sug]')) { toast(sugWhy(ex)); return; }
  if (t.closest('[data-exmenu]')) {
    const list = a.exercises;
    const items = [];
    if (list.length > 1) items.push({ label: 'Reorder exercises', fn: () => reorderSheet(list, (x) => `${x.sets.length} set${x.sets.length === 1 ? '' : 's'}`, () => { save(); rerender(); }) });
    if (!ex.note && !ex.noting) items.push({ label: 'Add a note', fn: () => { ex.noting = true; rerender(); document.querySelectorAll('[data-ei]')[i]?.querySelector('[data-note]')?.focus(); } });
    items.push({ label: 'Replace exercise', fn: () => pickExercises({ multi: false, title: 'Replace with', onDone: ([id]) => { ex.exId = id; ex.rest = db.restFor[id] ?? ex.rest; save(); rerender(); } }) });
    items.push({ label: 'Remove exercise', danger: true, fn: () => { list.splice(i, 1); save(); rerender(); } });
    actionSheet(getEx(ex.exId).name, items, 'exercise-menu');
  }
});

function toggleSet(ex, j, row) {
  unlockAudio();
  const s = ex.sets[j];
  const kind = kindOf(ex.exId);
  if (!s.done) {
    // An empty field takes the grey hint: today's weight, last time's reps.
    const h = hintFor(ex, s, prevMatch(previousSets(doneWorkouts(), ex.exId), ex.sets, j));
    if (kind === 'wr') { s.w ??= h.w; s.r ??= h.r; }
    if (kind === 'r') s.r ??= h.r;
    if (kind === 't') s.t ??= h.t;
    const ok = kind === 'wr' ? s.r != null && s.w != null : kind === 'r' ? s.r != null : s.t != null;
    if (!ok) {
      row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake');
      toast(kind === 't' ? 'Enter a time first' : kind === 'r' ? 'Enter reps first' : 'Enter weight and reps first');
      return;
    }
    s.done = true;
    s.at = Date.now();
    navigator.vibrate?.(12);
    if (ex.rest) startRest(ex.rest);
  } else s.done = false;
  save();
  // Painted in place, not drawn again, so it moves: the tick fills and its check draws, the row's
  // green wash fades in, and the next set becomes the one you are on (app.css .set-row).
  const card = row.closest('.ex');
  const done = doneWorkouts();
  const prev = previousSets(done, ex.exId), rec = recFor(ex.exId, done);
  for (const r of card.querySelectorAll('.set-row')) { const k = +r.dataset.si; paintRow(r, setRow(ex, ex.sets[k], k, prev, kind, rec)); }
  paintStats();
  // Its last set ticked: the next exercise with sets to do opens below it. This one stays open
  // until the screen is drawn again, so nothing above the finger moves.
  const a = db.active, i = a.exercises.indexOf(ex);
  if (s.done && ex.sets.every((x) => x.done)) {
    const k = a.exercises.findIndex((x, n) => n > i && x.sets.some((y) => !y.done));
    openEx = k >= 0 ? a.exercises[k] : null;
    const shut = k >= 0 && document.querySelector(`.ex.shut[data-ei="${k}"]`);
    if (shut) { shut.outerHTML = exCard(a.exercises[k], k, done); document.querySelector(`.ex[data-ei="${k}"]`)?.classList.add('enter'); }
  }
}
// One set row brought up to date from freshly made HTML: its state, values, PR chip and label.
function paintRow(row, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const fresh = t.content.querySelector('.set-row');
  row.className = fresh.className;
  for (const f of row.querySelectorAll('.in')) {
    const n = fresh.querySelector(`.in[data-f="${f.dataset.f}"]`);
    if (document.activeElement !== f) f.value = n.value;
    f.placeholder = n.placeholder;
  }
  row.querySelector('.pr')?.remove();
  const pr = fresh.querySelector('.pr');
  if (pr) row.querySelector('.prev').after(pr);
  row.querySelector('.tick').setAttribute('aria-label', fresh.querySelector('.tick').getAttribute('aria-label'));
}

// Swipe a set left to delete it, as in Hevy, with Undo. pan-y on the row leaves up/down scrolling to the browser.
let swipedAt = -Infinity;
{
  let st = null;
  const view = $('#view');
  view.addEventListener('pointerdown', (e) => {
    const row = e.target.closest('.set-row');
    st = row && cur().view === 'active' && e.button <= 0 ? { row, wrap: row.parentElement, x0: e.clientX, y0: e.clientY, t0: performance.now(), dx: 0, on: false, id: e.pointerId } : null;
  });
  view.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
    if (!st.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dx > 0 || Math.abs(dy) > Math.abs(dx)) { st = null; return; }
      st.on = true;
      st.row.setPointerCapture?.(e.pointerId);
      st.wrap.classList.add('dragging');
      st.row.style.transition = 'none';
      document.activeElement?.blur?.();
    }
    st.dx = Math.min(0, dx);
    st.row.style.transform = `translateX(${st.dx}px)`;
  });
  const end = (e) => {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    st = null;
    if (!s.on) return;
    swipedAt = performance.now();
    const w = s.row.offsetWidth;
    const fast = -s.dx / (performance.now() - s.t0) > 0.5;
    if (e.type === 'pointerup' && (-s.dx > w * 0.4 || (fast && -s.dx > 60))) {
      s.row.style.transition = 'transform var(--t-exit) var(--ease)';
      s.row.style.transform = `translateX(${-w}px)`;
      setTimeout(() => removeSet(s.wrap), ms('--t-exit'));
    } else {
      s.row.style.transition = s.row.style.transform = '';
      setTimeout(() => s.wrap.classList.remove('dragging'), ms('--t-move') + 20);
    }
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  // A swipe that ends over a button must not also press it.
  view.addEventListener('click', (e) => { if (performance.now() - swipedAt < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
}
function removeSet(wrap) {
  const { ex } = exAt(wrap);
  if (!ex) return;
  const j = +wrap.querySelector('[data-si]').dataset.si;
  const [gone] = ex.sets.splice(j, 1);
  const filler = !ex.sets.length && newSet();
  if (filler) ex.sets.push(filler);
  save(); rerender();
  toast('Set deleted', () => {
    if (!db.active?.exercises.includes(ex)) return;
    if (filler) ex.sets.splice(ex.sets.indexOf(filler), 1);
    ex.sets.splice(j, 0, gone);
    save(); rerender();
  });
}

// Hevy's Reorder exercises: a short list in a sheet, hold a row and drag it. `list` is changed in place.
function reorderSheet(list, sub, onChange) {
  const s = openSheet(`<p class="sheet-title">Reorder exercises</p>
    <p class="sheet-text">Hold an exercise and drag it.</p>
    <div class="ro-list" data-rolist>${list.map((x, k) => {
      const e = getEx(x.exId);
      return `<div class="ro-row" data-k="${k}">${thumb(e)}<span class="ro-txt"><b>${esc(e.name)}</b><small>${esc(sub(x))}</small></span>${icon('grip', 'grip')}</div>`;
    }).join('')}</div>
    <button class="btn primary block" data-done>Done</button>`, { name: 'reorder' });
  s.el.addEventListener('click', (e) => { if (e.target.closest('[data-done]')) s.close(); });
  dragSort($('[data-rolist]', s.el), (from, to) => {
    const [x] = list.splice(from, 1);
    list.splice(to, 0, x);
    onChange();
  });
}
function dragSort(box, onMove) {
  box.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.ro-row');
    const rows = [...box.children];
    if (!el || e.button > 0 || rows.length < 2) return;
    e.preventDefault();
    const from = rows.indexOf(el);
    const tops = rows.map((r) => r.getBoundingClientRect().top);
    const step = tops[1] - tops[0];
    const y0 = e.clientY;
    let to = from;
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('lifted');
    box.classList.add('sorting');
    const move = (ev) => {
      const dy = Math.max(tops[0] - tops[from], Math.min(tops[rows.length - 1] - tops[from], ev.clientY - y0));
      el.style.transform = `translateY(${dy}px)`;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / step)));
      rows.forEach((r, k) => {
        if (r === el) return;
        const sh = k > from && k <= to ? -step : k < from && k >= to ? step : 0;
        r.style.transform = sh ? `translateY(${sh}px)` : '';
      });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      box.classList.remove('sorting');
      el.classList.remove('lifted');
      for (const r of rows) { r.style.transition = 'none'; r.style.transform = ''; }
      if (to !== from) box.insertBefore(el, to > from ? rows[to].nextSibling : rows[to]);
      void box.offsetWidth;
      for (const r of rows) r.style.transition = '';
      if (to !== from) { navigator.vibrate?.(10); onMove(from, to); }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
}

async function finishWorkout() {
  const a = db.active;
  const doneSets = a.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done).length, 0);
  if (!doneSets) {
    const ok = await confirmBox('No sets ticked', 'Tick the sets you did to save them. Discard this workout instead?', 'Discard', true);
    if (ok) { db.active = null; save(); stopRest(); keepAwake(false); stack = []; history.go(-(history.state?.n || 1)); render(); }
    return;
  }
  const open = a.exercises.reduce((n, ex) => n + ex.sets.filter((s) => !s.done && (s.w != null || s.r != null || s.t != null)).length, 0);
  const ok = await confirmBox('Finish workout?', open ? `${open} set${open > 1 ? 's' : ''} with numbers ${open > 1 ? 'are' : 'is'} not ticked and won't be saved.` : '', 'Finish');
  if (!ok) return;
  const wk = {
    id: a.id, name: a.name.trim() || 'Workout', start: a.start, end: Date.now(), routineId: a.routineId,
    ...(a.routineIds?.length > 1 ? { routineIds: a.routineIds } : {}),
    ...(a.extraId ? { extraId: a.extraId } : {}),
    exercises: a.exercises
      .map((ex) => ({ exId: ex.exId, note: ex.note.trim(), sets: ex.sets.filter((s) => s.done).map(({ type, w, r, t, at }) => ({ type, w, r, t, ...(at ? { at } : {}) })) }))
      .filter((ex) => ex.sets.length),
  };
  // What was planned for next time is kept with the workout, so the summary can show it.
  const ranges = Object.fromEntries(a.exercises.filter((ex) => ex.lo).map((ex) => [ex.exId, [ex.lo, ex.hi]]));
  if (Object.keys(ranges).length) wk.ranges = ranges;
  db.workouts.push(wk);
  if (wk.routineId) db.plan.pick = null;
  db.active = null;
  save();
  stopRest();
  keepAwake(false);
  const n = stack.length;
  Views.view('summary');
  stack = [{ view: 'summary', id: wk.id }];
  tab = 'today';
  if (n > 1) history.go(-(n - 1));
  render();
  scrollTo(0, 0);
}

// ---------- today ----------
// The routine due next, its weights for today, the rotation and the gym days.
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const longDayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
const next = () => nextRoutine(db.routines, db.workouts, db.plan.pick);

function whenText(ts) {
  if (ts == null) return '';
  const today = startOfDay(Date.now());
  if (ts === today) return 'today';
  if (ts === startOfDay(today + 36 * 3600000)) return 'tomorrow';
  return longDayFmt.format(ts);
}

function itemLine(it, done) {
  const e = getEx(it.exId);
  const [lo, hi] = rangeOf(it);
  const sug = nextFor(it.exId, lo, hi, done);
  const right = sug
    ? `${sug.up ? icon('up-arrow', 'upc') : sug.back ? '<i class="downc" aria-label="Lower after a break">↓</i>' : ''}<b>${fmtW(sug.w, unit())}</b><small>${unit()}</small>`
    : `<small>${lo ? 'new' : ''}</small>`;
  return `<button class="t-row" data-open="${it.exId}">
    ${thumb(e)}
    <span class="t-txt"><b>${esc(e.name)}</b><small>${esc(itemSets(it, lo, hi))}</small></span>
    <span class="t-wt">${right}</span>
  </button>`;
}

function emptyToday() {
  return `<div class="empty-card big">
      <p><b>Set up your rotation</b></p>
      <p>Build the routines you do, in the order you do them. Lift picks the next one each gym day.</p>
      <button class="btn primary block" data-newroutine>${icon('plus')}Build a routine</button>
      <button class="btn soft block" data-hevy>Import from Hevy</button>
      <input type="file" accept=".csv,text/csv" data-hevyfile hidden>
    </div>
    <button class="btn ghost block" data-empty>Start an empty workout</button>`;
}

VIEWS.today = () => {
  const a = db.active;
  const list = db.routines;
  const now = Date.now();
  const head = `<header class="head"><span class="brand">Lift</span><small class="head-date">${longDayFmt.format(now)}</small></header>`;
  const resume = a ? `<button class="card now" data-resume><span class="live-dot"></span><span><b>${esc(a.name)}</b><small>In progress · ${a.exercises.length} exercise${a.exercises.length === 1 ? '' : 's'}</small></span><span class="link">Resume</span></button>` : '';
  if (!list.length) return `${head}<div class="pad">${resume}${emptyToday()}</div>`;
  const r = next();
  const i = list.indexOf(r);
  const done = doneWorkouts();
  const when = whenText(nextGymDay(db.plan.days, db.workouts, now));
  const ups = r.items.filter((it) => { const [lo, hi] = rangeOf(it); return nextFor(it.exId, lo, hi, done)?.up; }).length;
  const last = done.find((w) => w.routineId && list.some((x) => x.id === w.routineId));
  const gymDays = db.plan.days.filter(Boolean).length;
  const thisWeek = new Set(db.workouts.filter((w) => weekStart(w.start) === weekStart(now)).map((w) => startOfDay(w.start))).size;
  const sub = [`${r.items.length} exercise${r.items.length === 1 ? '' : 's'}`, when, ups ? `<span class="rise">${ups} going up</span>` : ''].filter(Boolean).join(' · ');
  return `${head}<div class="pad">
    ${resume}
    <section class="next">
      <div class="next-top"><span class="label">Next up · ${i + 1} of ${list.length}</span><button class="link" data-editnext>Edit</button></div>
      <h1 class="next-name">${esc(r.name)}</h1>
      <p class="next-sub">${sub}</p>
    </section>
    <div class="card t-list">${r.items.map((it) => itemLine(it, done)).join('') || '<p class="empty">No exercises in this routine yet.</p>'}</div>
    ${a ? '' : `<button class="btn primary block big" data-startnext>${icon('play')}Start ${esc(r.name)}</button>`}
    <div class="row2 quiet"><button class="btn ghost" data-pick>Do another routine</button><button class="btn ghost" data-empty>Empty workout</button></div>

    <div class="sec-head"><h2>Rotation</h2><small>${gymDays ? `${thisWeek} of ${gymDays} this week` : `${thisWeek} this week`}</small></div>
    <div class="chain">${list.map((x) => { const was = last && (last.routineIds || [last.routineId]).includes(x.id); return `<span class="link-chip${x === r ? ' next' : ''}${was ? ' last' : ''}">${was ? icon('check') : ''}${esc(x.name)}</span>`; }).join(icon('chev', 'sep'))}</div>
    <div class="days" role="group" aria-label="Gym days">${db.plan.days.map((on, d) => `<button class="day${on ? ' on' : ''}${d === dayIndex(now) ? ' today' : ''}" data-day="${d}" aria-pressed="${on}" aria-label="${DAY_NAMES[d]}">${DAY_LETTERS[d]}</button>`).join('')}</div>
    <p class="hint">Tap your gym days. Miss one and the next gym day picks up ${esc(r.name)}.</p>
  </div>`;
};

$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'today') return;
  const t = e.target;
  if (t.closest('[data-resume]')) { go({ view: 'active' }); return; }
  if (t.closest('[data-empty]')) { startWorkout(); return; }
  if (t.closest('[data-newroutine]')) { go({ view: 'routine', draft: { id: null, name: '', items: [] } }); return; }
  if (t.closest('[data-hevy]')) { $('[data-hevyfile]').click(); return; }
  const open = t.closest('[data-open]');
  if (open) { go({ view: 'exercise', id: open.dataset.open }); return; }
  const r = next();
  if (t.closest('[data-startnext]')) { startWorkout({ name: r.name, items: r.items, routineId: r.id }); return; }
  if (t.closest('[data-editnext]')) { go({ view: 'routine', draft: structuredClone(r) }); return; }
  if (t.closest('[data-pick]')) {
    actionSheet('Make this one next', [...db.routines.map((x) => ({
      label: x.name + (x === r ? '  ✓' : ''),
      fn: () => { db.plan.pick = x.id; save(); rerender(); },
    })), ...(isOn('extras') ? db.extras : []).map((x) => ({ label: `Start ${x.name}`, fn: () => startExtra(x) }))], 'make-next');
    return;
  }
  const day = t.closest('[data-day]');
  if (day) {
    const d = +day.dataset.day;
    db.plan.days[d] = !db.plan.days[d];
    save(); rerender();
  }
});

// ---------- routines ----------
// The list order is the rotation order.
VIEWS.routines = () => {
  const list = db.routines;
  const r = next();
  return `<header class="head"><h1>Routines</h1><button class="link" data-newroutine>${icon('plus')}New</button></header>
  <div class="pad">
    ${list.length ? `<p class="hint top">This is your rotation. Lift goes through it in this order.</p>
    ${list.map((x, i) => `<div class="card routine" data-rid="${x.id}">
        <div class="routine-top"><span class="r-no">${i + 1}</span><b>${esc(x.name)}</b>${x === r ? '<span class="badge">Next</span>' : ''}<button class="icon-btn" data-rmenu aria-label="${esc(x.name)} options">${icon('more')}</button></div>
        <div class="r-thumbs">${x.items.slice(0, 6).map((it) => thumb(getEx(it.exId))).join('')}</div>
        <p class="routine-ex">${esc(x.items.map((it) => getEx(it.exId).name).join(', ')) || 'No exercises yet'}</p>
        <button class="btn soft block" data-rstart>Start ${esc(x.name)}</button>
      </div>`).join('')}
    <button class="btn ghost block" data-find>${icon('search')}Find exercises to add</button>` : emptyToday()}
    ${extrasHtml()}
  </div>`;
};

// ---------- extras ----------
function extrasHtml() {
  if (!isOn('extras') || !db.extras.length) return '';
  return `<div class="sec-head"><h2>Extras</h2><small>outside the rotation</small></div>
    ${db.extras.map((x) => `<div class="card routine" data-xid="${x.id}">
        <div class="routine-top"><b>${esc(x.name)}</b><button class="icon-btn" data-xmenu aria-label="${esc(x.name)} options">${icon('more')}</button></div>
        <div class="r-thumbs">${x.items.slice(0, 6).map((it) => thumb(getEx(it.exId))).join('')}</div>
        <p class="routine-ex">${esc(x.items.map((it) => getEx(it.exId).name).join(', ')) || 'No exercises yet'}</p>
        <button class="btn soft block" data-xstart>Start ${esc(x.name)}</button>
      </div>`).join('')}
    <p class="hint">Do one instead of the gym: it counts as that day's workout, and your next gym routine stays next.</p>`;
}
function startExtra(x) { startWorkout({ name: x.name, items: x.items, extraId: x.id }); }

$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'routines') return;
  const card = e.target.closest('[data-xid]');
  if (!card) return;
  const x = db.extras.find((r) => r.id === card.dataset.xid);
  if (!x) return;
  if (e.target.closest('[data-xstart]')) { startExtra(x); return; }
  if (e.target.closest('[data-xmenu]')) {
    actionSheet(x.name, [
      { label: 'Edit routine', fn: () => go({ view: 'routine', draft: { ...structuredClone(x), extra: true } }) },
      { label: 'Move to the rotation', fn: () => { db.extras = db.extras.filter((r) => r !== x); const { from, ...r } = x; db.routines.push(r); save(); rerender(); toast(`${x.name} is in the rotation now`); } },
      { label: 'Delete routine', danger: true, fn: () => confirmBox(`Delete ${x.name}?`, 'Past workouts stay in History.', 'Delete', true).then((ok) => { if (ok) { db.extras = db.extras.filter((r) => r !== x); save(); rerender(); } }) },
    ]);
  }
});

$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'routines') return;
  const t = e.target;
  if (t.closest('[data-newroutine]')) { go({ view: 'routine', draft: { id: null, name: '', items: [] } }); return; }
  if (t.closest('[data-empty]')) { startWorkout(); return; }
  if (t.closest('[data-hevy]')) { $('[data-hevyfile]').click(); return; }
  if (t.closest('[data-find]')) { go({ view: 'find' }); return; }
  const card = t.closest('[data-rid]');
  if (!card) return;
  const list = db.routines;
  const i = list.findIndex((x) => x.id === card.dataset.rid);
  const r = list[i];
  if (t.closest('[data-rstart]')) { startWorkout({ name: r.name, items: r.items, routineId: r.id }); return; }
  if (t.closest('[data-rmenu]')) {
    const items = [{ label: 'Edit routine', fn: () => go({ view: 'routine', draft: structuredClone(r) }) }];
    if (r !== next()) items.push({ label: 'Make it next', fn: () => { db.plan.pick = r.id; save(); rerender(); } });
    if (i > 0) items.push({ label: 'Move up', fn: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; save(); rerender(); } });
    if (i < list.length - 1) items.push({ label: 'Move down', fn: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; save(); rerender(); } });
    items.push({ label: 'Duplicate', fn: () => { list.splice(i + 1, 0, { ...structuredClone(r), id: uid(), name: r.name + ' copy' }); save(); rerender(); } });
    items.push({ label: 'Delete routine', danger: true, fn: () => confirmBox(`Delete ${r.name}?`, 'Past workouts stay in History.', 'Delete', true).then((ok) => { if (ok) { db.routines = list.filter((x) => x !== r); if (db.plan.pick === r.id) db.plan.pick = null; save(); rerender(); } }) });
    actionSheet(r.name, items, 'routine-menu');
  }
});

// ---------- routine editor ----------
VIEWS.routine = (v) => {
  const d = v.draft;
  return `<header class="bar">
      <button class="link" data-cancel>Cancel</button>
      <span class="bar-mid"><b>${d.id ? 'Edit routine' : 'New routine'}</b></span>
      <button class="btn primary sm" data-save>Save</button>
    </header>
    <div class="pad">
      <input class="wk-name" data-rname value="${esc(d.name)}" placeholder="Routine name" maxlength="60" aria-label="Routine name">
      ${d.items.map((it, i) => {
        const e = getEx(it.exId);
        const [lo, hi] = rangeOf(it);
        return `<div class="r-item" data-ri="${i}">
        <div class="r-top">
          ${thumb(e)}
          <span class="r-name"><b>${esc(e.name)}</b><small>${esc(e.muscle)}${!lo && it.target ? ` · ${esc(it.target)}` : ''}</small></span>
          <span class="r-tools">
            ${d.items.length > 1 ? `<button class="icon-btn sm" data-reorder aria-label="Reorder exercises">${icon('grip')}</button>` : ''}
            <button class="icon-btn sm" data-del aria-label="Remove ${esc(e.name)}">${icon('x')}</button>
          </span>
        </div>
        <div class="r-ctl">
          <span class="stepper"><button data-step="-1" aria-label="Fewer sets">${icon('minus')}</button><b>${it.sets}</b><small>sets</small><button data-step="1" aria-label="More sets">${icon('plus')}</button></span>
          ${lo ? `<label class="range"><span class="vh">Rep range</span><select data-range aria-label="Rep range">${RANGES.map(([a, b]) => `<option value="${a}-${b}"${a === lo && b === hi ? ' selected' : ''}>${a}–${b} reps</option>`).join('')}${RANGES.some(([a, b]) => a === lo && b === hi) ? '' : `<option value="${lo}-${hi}" selected>${lo}–${hi} reps</option>`}</select>${icon('down', 'sel-chev')}</label>` : ''}
        </div>
      </div>`;
      }).join('')}
      ${d.items.length ? '<p class="hint">Hit the top of the range on every set and Lift adds weight next time. Miss it and the weight stays.</p>' : ''}
      <button class="btn soft block" data-radd>${icon('plus')}Add exercise</button>
    </div>`;
};

$('#view').addEventListener('input', (e) => {
  if (cur().view === 'routine' && e.target.matches('[data-rname]')) cur().draft.name = e.target.value;
});
$('#view').addEventListener('change', (e) => {
  if (cur().view !== 'routine' || !e.target.matches('[data-range]')) return;
  const it = cur().draft.items[+e.target.closest('[data-ri]').dataset.ri];
  [it.lo, it.hi] = e.target.value.split('-').map(Number);
});
$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'routine') return;
  const d = cur().draft;
  const t = e.target;
  if (t.closest('[data-cancel]')) { back(); return; }
  if (t.closest('[data-save]')) {
    d.name = d.name.trim();
    if (!d.name) { $('[data-rname]').focus(); toast('Name the routine'); return; }
    if (!d.items.length) { toast('Add at least one exercise'); return; }
    if (d.extra) { const { extra, ...x } = d; db.extras[db.extras.findIndex((r) => r.id === d.id)] = x; }
    else if (d.id) db.routines[db.routines.findIndex((r) => r.id === d.id)] = d;
    else db.routines.push({ ...d, id: uid() });
    save();
    warmPhotos();
    back();
    return;
  }
  if (t.closest('[data-radd]')) {
    pickExercises({ onDone: (ids) => {
      d.items.push(...ids.map((exId) => (kindOf(exId) === 'wr' ? { exId, sets: 3, lo: DEFAULT_RANGE[0], hi: DEFAULT_RANGE[1] } : { exId, sets: 3 })));
      rerender();
    } });
    return;
  }
  const item = t.closest('[data-ri]');
  if (!item) return;
  const i = +item.dataset.ri;
  const step = t.closest('[data-step]');
  if (step) { d.items[i].sets = Math.min(12, Math.max(1, d.items[i].sets + Number(step.dataset.step))); rerender(); }
  if (t.closest('[data-reorder]')) { reorderSheet(d.items, (x) => `${x.sets} set${x.sets === 1 ? '' : 's'}`, rerender); return; }
  if (t.closest('[data-del]')) { d.items.splice(i, 1); rerender(); }
});

// ---------- summary ----------
VIEWS.summary = (v) => {
  const wk = db.workouts.find((w) => w.id === v.id);
  if (!wk) return '';
  const prs = prsFor(db.workouts, wk, kindOf);
  const fromRoutine = wk.routineId && db.routines.some((r) => r.id === wk.routineId);
  const count = db.workouts.length;
  return `<div class="pad summary">
    <div class="done-mark">${icon('check')}</div>
    <h1>Workout done</h1>
    <p class="sub">${esc(wk.name)} · your ${ordinal(count)} workout</p>
    <div class="stats3">
      <div><small>Duration</small><b>${fmtDuration(wk.end - wk.start)}</b></div>
      <div><small>Volume</small><b>${volText(workoutVolume(wk))}</b></div>
      <div><small>Sets</small><b>${workoutSetCount(wk)}</b></div>
    </div>
    ${hrCard(wk)}
    ${prs.length ? `<div class="card prs"><p class="prs-title">${icon('trophy')}${prs.length} personal record${prs.length > 1 ? 's' : ''}</p>
      ${prs.map((p) => `<div class="pr-row"><span>${esc(getEx(p.exId).name)}<small>${PR_LABEL[p.key]}</small></span><b>${prValue(p.key, p.value)}</b></div>`).join('')}</div>` : ''}
    ${nextTime(wk)}
    ${fromRoutine ? nextUpCard() : '<button class="btn soft block" data-asroutine>Save as routine</button>'}
    <button class="btn primary block big" data-done>Done</button>
  </div>`;
};

// For each exercise with a rep range: the weight next time, or what to aim for to earn it.
function nextTime(wk) {
  if (!wk.ranges) return '';
  const u = unit();
  const rows = wk.exercises.filter((ex) => wk.ranges[ex.exId]).map((ex) => {
    const [lo, hi] = wk.ranges[ex.exId];
    const e = getEx(ex.exId);
    const s = nextFor(ex.exId, lo, hi, db.workouts.filter((w) => w.start <= wk.start), wk.end);
    if (!s) return '';
    const right = s.up
      ? `<b class="rise">${fmtW(s.last, u)} → ${fmtW(s.w, u)} ${u}</b>`
      : `<span>${fmtW(s.w, u)} ${u} · aim for ${hi}s</span>`;
    return `<div class="nt-row"><span>${esc(e.name)}</span>${right}</div>`;
  }).join('');
  return rows ? `<div class="card nt"><p class="nt-title">Next time</p>${rows}</div>` : '';
}

function nextUpCard() {
  const r = next();
  if (!r) return '';
  const when = whenText(nextGymDay(db.plan.days, db.workouts));
  return `<div class="card upnext"><span><small>Next up</small><b>${esc(r.name)}</b></span>${when ? `<span class="upnext-when">${when.charAt(0).toUpperCase() + when.slice(1)}</span>` : ''}</div>`;
}
const setLabel = (s, next) => (s.type === 'w' ? 'W' : s.type === 'd' ? 'D' : s.type === 'f' ? 'F' : next());
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function prValue(key, v) {
  if (key === 'reps') return `${v} reps`;
  if (key === 'time') return fmtClock(v);
  return `${fmtW(v, unit())} ${unit()}`;
}
function saveAsRoutine(wk) {
  db.routines.push({ id: uid(), name: wk.name, items: wk.exercises.map((ex) => ({ exId: ex.exId, sets: ex.sets.filter(isWork).length || ex.sets.length })) });
  save();
  toast(`Saved “${wk.name}” to Routines`);
}
$('#view').addEventListener('click', (e) => {
  const v = cur();
  if (v.view !== 'summary') return;
  if (e.target.closest('[data-done]')) back();
  if (e.target.closest('[data-asroutine]')) { saveAsRoutine(db.workouts.find((w) => w.id === v.id)); e.target.closest('button').remove(); }
});

// ---------- history ----------
function workoutCard(wk) {
  const prs = prsFor(db.workouts, wk, kindOf).length;
  const lines = wk.exercises.slice(0, 4).map((ex) => `<li><span>${ex.sets.length} ×</span> ${esc(getEx(ex.exId).name)}</li>`).join('');
  const more = wk.exercises.length > 4 ? `<li class="more">and ${wk.exercises.length - 4} more</li>` : '';
  return `<button class="card wk" data-wid="${wk.id}">
    <span class="wk-top"><b>${esc(wk.name)}</b><small>${dayFmt.format(wk.start)} · ${timeFmt.format(wk.start)}</small></span>
    <span class="wk-stats"><span>${icon('clock')}${fmtDuration(wk.end - wk.start)}</span><span>${volText(workoutVolume(wk))}</span>${prs ? `<span class="gold">${icon('trophy')}${prs} PR${prs > 1 ? 's' : ''}</span>` : ''}</span>
    <ul class="wk-ex">${lines}${more}</ul>
  </button>`;
}

VIEWS.history = () => {
  const list = doneWorkouts();
  if (!list.length) return `<header class="head"><h1>History</h1></header><div class="pad"><div class="empty-card"><p><b>Nothing logged yet</b></p><p>Finished workouts show up here.</p></div></div>`;
  let html = '', month = '';
  for (const wk of list) {
    const m = monthFmt.format(wk.start);
    if (m !== month) { month = m; html += `<h2 class="month">${m}</h2>`; }
    html += workoutCard(wk);
  }
  return `<header class="head"><h1>History</h1></header><div class="pad">${html}</div>`;
};
$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'history') return;
  const c = e.target.closest('[data-wid]');
  if (c) go({ view: 'workoutDetail', id: c.dataset.wid });
});

VIEWS.workoutDetail = (v) => {
  const wk = db.workouts.find((w) => w.id === v.id);
  if (!wk) return `<header class="bar"><button class="icon-btn" data-back aria-label="Back">${icon('back')}</button></header><div class="pad"><p class="empty">This workout was deleted.</p></div>`;
  const prs = prsFor(db.workouts, wk, kindOf);
  return `<header class="bar">
      <button class="icon-btn" data-back aria-label="Back">${icon('back')}</button>
      <span class="bar-mid"></span>
      <button class="icon-btn" data-wmenu aria-label="Workout options">${icon('more')}</button>
    </header>
    <div class="pad">
      <h1 class="title">${esc(wk.name)}</h1>
      <p class="sub">${dayFmt.format(wk.start)} · ${timeFmt.format(wk.start)}–${timeFmt.format(wk.end)}</p>
      <div class="stats3">
        <div><small>Duration</small><b>${fmtDuration(wk.end - wk.start)}</b></div>
        <div><small>Volume</small><b>${volText(workoutVolume(wk))}</b></div>
        <div><small>Records</small><b>${prs.length}</b></div>
      </div>
      ${hrCard(wk)}
      ${wk.exercises.map((ex) => {
        const e = getEx(ex.exId);
        const mine = prs.filter((p) => p.exId === ex.exId);
        let n = 0;
        return `<section class="card d-ex">
          <button class="ex-name" data-open="${ex.exId}">${esc(e.name)}</button>
          ${ex.note ? `<p class="d-note">${esc(ex.note)}</p>` : ''}
          ${ex.sets.map((s) => {
            const label = s.type === 'w' ? 'W' : s.type === 'd' ? 'D' : s.type === 'f' ? 'F' : ++n;
            return `<div class="d-set"><span class="set-no t-${s.type}">${label}</span><span>${setText(s, e.kind)}</span>${e.kind === 'wr' && isWork(s) ? `<small>${fmtW(e1rm(s.w, s.r), unit())} 1RM</small>` : ''}</div>`;
          }).join('')}
          ${mine.length ? `<p class="d-pr">${icon('trophy')}${mine.map((p) => PR_LABEL[p.key]).join(' · ')}</p>` : ''}
        </section>`;
      }).join('')}
    </div>`;
};
$('#view').addEventListener('click', (e) => {
  const v = cur();
  if (e.target.closest('[data-back]')) { back(); return; }
  if (v.view !== 'workoutDetail') return;
  const open = e.target.closest('[data-open]');
  if (open) { go({ view: 'exercise', id: open.dataset.open }); return; }
  if (e.target.closest('[data-wmenu]')) {
    const wk = db.workouts.find((w) => w.id === v.id);
    actionSheet(wk.name, [
      { label: 'Repeat this workout', fn: () => startWorkout({ name: wk.name, items: wk.exercises.map((ex) => ({ exId: ex.exId, types: ex.sets.map((x) => x.type) })), routineId: wk.routineId, routineIds: wk.routineIds || (wk.routineId ? [wk.routineId] : []) }) },
      { label: 'Save as routine', fn: () => saveAsRoutine(wk) },
      { label: 'Delete workout', danger: true, fn: () => confirmBox('Delete this workout?', 'This can’t be undone.', 'Delete', true).then((ok) => { if (ok) { db.workouts = db.workouts.filter((w) => w !== wk); save(); back(); } }) },
    ], 'workout-menu');
  }
});

// ---------- exercises ----------
let exQuery = '', exMuscle = '';
function exList() {
  const words = searchWords(exQuery);
  const counts = {};
  for (const wk of db.workouts) for (const ex of wk.exercises) counts[ex.exId] = (counts[ex.exId] || 0) + 1;
  const fits = (e) => inMuscle(e, exMuscle) && words.every((w) => hay(e).includes(w));
  const good = exMuscle && !words.length ? goodPicks(exMuscle) : [];
  const rows = allExercises().filter(fits).filter((e) => !good.includes(e));
  const more = words.length || exMuscle ? moreExercises().filter(fits).slice(0, 120) : [];
  if (!rows.length && !more.length) return `<p class="empty">No match. Tap New to add “${esc(exQuery)}”.</p>`;
  const line = (e) => `<button class="row" data-open="${e.id}">
    ${thumb(e)}
    <span><b>${esc(e.name)}</b><small>${esc(e.muscle)} · ${esc(e.equip)}${e.custom ? ' · yours' : ''}</small></span>
    ${counts[e.id] ? `<em>${counts[e.id]}×</em>` : ''}${icon('chev', 'dim')}</button>`;
  return (good.length ? `<p class="pick-sec">Good picks</p>${good.map(line).join('')}<p class="pick-sec">All ${esc(exMuscle.toLowerCase())}</p>` : '')
    + rows.map(line).join('') + (more.length ? `<p class="pick-sec">More exercises · photos and steps</p>${more.map(line).join('')}` : '');
}
VIEWS.exercises = () => `<header class="bar"><button class="icon-btn" data-back aria-label="Back">${icon('back')}</button><span class="bar-mid"><b>Exercises</b></span><button class="link" data-newex>${icon('plus')}New</button></header>
  <div class="pad">
    <label class="search top">${icon('search')}<input type="search" data-exq placeholder="Search ${exMap.size} exercises" value="${esc(exQuery)}" autocomplete="off"></label>
    <div data-exchips>${muscleChips(exMuscle, 'exm')}</div>
    <div class="list card" data-exlist>${exList()}</div>
  </div>`;
$('#view').addEventListener('input', (e) => {
  if (cur().view === 'exercises' && e.target.matches('[data-exq]')) {
    exQuery = e.target.value;
    if (exQuery.trim() && exMuscle) { exMuscle = ''; $('[data-exchips]').innerHTML = muscleChips('', 'exm'); }
    $('[data-exlist]').innerHTML = exList();
  }
});
$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'exercises') return;
  const t = e.target;
  const m = t.closest('[data-exm]');
  if (m) { exMuscle = m.dataset.exm; $('[data-exchips]').innerHTML = muscleChips(exMuscle, 'exm'); $('[data-exlist]').innerHTML = exList(); return; }
  const open = t.closest('[data-open]');
  if (open) { go({ view: 'exercise', id: open.dataset.open }); return; }
  if (t.closest('[data-newex]')) editCustom(null, (ex) => { rerender(); go({ view: 'exercise', id: ex.id }); });
});

VIEWS.exercise = (v) => {
  const e = getEx(v.id);
  const sessions = doneWorkouts().filter((wk) => wk.exercises.some((x) => x.exId === e.id));
  const b = bests(db.workouts, e.id);
  const u = unit();
  const recs = e.kind === 'wr'
    ? [['Heaviest weight', b.weight ? `${fmtW(b.weight, u)} ${u}` : '—'], ['Best est. 1RM', b.e1rm ? `${fmtW(b.e1rm, u)} ${u}` : '—'], ['Best set volume', b.volume ? `${fmtW(b.volume, u)} ${u}` : '—'], ['Sessions', sessions.length]]
    : e.kind === 'r' ? [['Most reps', b.reps || '—'], ['Sessions', sessions.length]]
      : [['Longest', b.time ? fmtClock(b.time) : '—'], ['Sessions', sessions.length]];
  const chartTitle = e.kind === 'wr' ? `Best est. 1RM per session (${u})` : e.kind === 'r' ? 'Most reps per session' : 'Longest set per session';
  const info = infoFor(e);
  const tabSel = v.tab || (sessions.length ? 'summary' : info ? 'how' : 'summary');
  v.tab = tabSel;
  const tabs = [['summary', 'Summary'], ['history', 'History'], ...(info || e.ref ? [['how', 'How to']] : [])];
  const photos = photosHtml(e, info);
  let body = '';
  if (tabSel === 'how') {
    body = howToHtml(e, info);
  } else if (tabSel === 'history') {
    body = sessions.length ? sessions.map((wk) => `<button class="card d-ex hist" data-wid="${wk.id}">
        <span class="hist-top"><b>${esc(wk.name)}</b><small>${dayFmt.format(wk.start)}</small></span>
        ${(() => { let n = 0; return wk.exercises.filter((x) => x.exId === e.id).flatMap((x) => x.sets).map((s) => `<span class="d-set"><span class="set-no t-${s.type}">${setLabel(s, () => ++n)}</span><span>${setText(s, e.kind)}</span></span>`).join(''); })()}
      </button>`).join('') : '<p class="empty">Not logged yet.</p>';
  } else {
    body = `<div class="card chart-card">
        <p class="chart-title">${chartTitle}</p>
        <div class="chart" data-chart></div>
      </div>
      <div class="recs">${recs.map(([k, val]) => `<div class="card"><small>${k}</small><b>${val}</b></div>`).join('')}</div>`;
  }
  return `<header class="bar">
      <button class="icon-btn" data-back aria-label="Back">${icon('back')}</button>
      <span class="bar-mid"></span>
      ${e.custom ? `<button class="icon-btn" data-cmenu aria-label="Exercise options">${icon('more')}</button>` : '<span class="icon-btn"></span>'}
    </header>
    <div class="pad">
      <h1 class="title">${esc(e.name)}</h1>
      <p class="sub">${esc(e.muscle)} · ${esc(e.equip)}</p>
      ${db.routines.length ? `<button class="btn soft sm to-routine" data-toroutine>${icon('plus')}Add to a routine</button>` : ''}
    </div>
    ${photos}
    <div class="pad">
      <div class="seg-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${k === tabSel}" class="${k === tabSel ? 'on' : ''}" data-xtab="${k}">${l}</button>`).join('')}</div>
      ${body}
    </div>`;
};
VIEWS.exercise.after = (v) => {
  if (v.tab !== 'summary') return;
  const e = getEx(v.id);
  const pts = progression(db.workouts, e.id, e.kind);
  const fmt = e.kind === 'wr' ? (x) => `${fmtW(x, unit())} ${unit()}` : e.kind === 'r' ? (x) => `${x} reps` : (x) => fmtClock(x);
  lineChart($('[data-chart]'), pts.map((p) => ({ t: p.t, v: e.kind === 'wr' ? toUnit(p.v, unit()) : p.v, label: fmt(p.v) })));
};
$('#view').addEventListener('click', (e) => {
  const v = cur();
  if (v.view !== 'exercise') return;
  const xt = e.target.closest('[data-xtab]');
  if (xt) { v.tab = xt.dataset.xtab; rerender(); return; }
  const flip = e.target.closest('[data-flip]');
  if (flip) { tapFlip(flip); return; }
  const w = e.target.closest('[data-wid]');
  if (w) { go({ view: 'workoutDetail', id: w.dataset.wid }); return; }
  if (e.target.closest('[data-toroutine]')) { addToRoutine(v.id); return; }
  if (e.target.closest('[data-cmenu]')) {
    const ex = db.custom.find((c) => c.id === v.id);
    const used = db.workouts.some((wk) => wk.exercises.some((x) => x.exId === ex.id)) || db.routines.some((r) => r.items.some((it) => it.exId === ex.id));
    const items = [{ label: 'Edit exercise', fn: () => editCustom(ex, () => rerender()) }];
    if (!used) items.push({ label: 'Delete exercise', danger: true, fn: () => { db.custom = db.custom.filter((c) => c !== ex); save(); buildExMap(); back(); } });
    actionSheet(ex.name, items, 'custom-menu');
  }
});

// ---------- find exercises ----------
// What to add: the muscles that got little work in the last four weeks with good picks for each,
// and a question to Claude through paul-hub (POST /api/lift/:code/ask) that answers with
// exercises from Paul's own list where one fits.
const LOW = 4; // work sets a week under which a muscle counts as getting little work
const FIND_MUSCLES = MUSCLES.filter((m) => m !== 'Cardio' && m !== 'Other');
let ask = { q: '', busy: false, answer: '', picks: [], error: '' };
// Claude's routine (ask.routine: { name, items: [{ name, muscle, equip, sets, lo, hi | seconds }] }):
// shown with Start now / Save to extras. An exercise Lift does not know yet becomes one of his own.
const KIT = new Set(['Barbell', 'Dumbbell', 'Machine', 'Cable', 'Kettlebell']);
const findEx = (name) => matchExercise(name, allExercises()) || matchExercise(name, moreExercises());
function routineFromClaude(r) {
  const items = r.items.map((it) => {
    let e = findEx(it.name);
    if (!e) {
      e = { id: 'c-' + uid(), name: it.name, muscle: it.muscle, equip: it.equip, kind: it.seconds ? 't' : KIT.has(it.equip) ? 'wr' : 'r', custom: true };
      db.custom.push(e);
    }
    const item = { exId: e.id, sets: it.sets };
    if (e.kind === 'wr' && it.lo) Object.assign(item, { lo: it.lo, hi: it.hi });
    else if (targetText(it)) item.target = targetText(it);
    return item;
  });
  buildExMap();
  return { id: uid(), name: r.name, items, from: 'claude' };
}
function askRoutineHtml(r) {
  const rows = r.items.map((it) => {
    const e = findEx(it.name);
    return `<div class="t-row">${e ? thumb(e) : `<span class="thumb glyph">${icon('plus')}</span>`}<span class="t-txt"><b>${esc(it.name)}</b><small>${it.sets} × ${esc(targetText(it))}${e ? '' : ' · new to Lift'}</small></span></div>`;
  }).join('');
  return `<div class="card routine x-claude">
      <div class="routine-top"><b>${esc(r.name)}</b>${isOn('extras') ? '<span class="badge">Extra</span>' : ''}</div>
      <div class="x-rows">${rows}</div>
      ${isOn('extras') ? `<div class="row2"><button class="btn primary" data-xgo>${icon('play')}Start now</button><button class="btn soft" data-xkeep${ask.kept ? ' disabled' : ''}>${ask.kept ? 'Saved to extras' : 'Save to extras'}</button></div>`
        : `<button class="btn primary block" data-xgo>${icon('play')}Start now</button>`}
    </div>`;
}
// Saved once per answer; Start now saves it too, so the workout's extra is in the list.
function keepClaudeRoutine() {
  if (!ask.kept) {
    ask.kept = routineFromClaude(ask.routine);
    db.extras.push(ask.kept);
    save();
    teachAsk('approved', ask.routine.name, ask.q);
  }
  return ask.kept;
}
// Lessons (paul-hub src/lessons.js, 2026-10-19): which of Claude's picks Paul added and which he
// left. On Sundays Claude turns that into rules he keeps or drops on Morning; kept ones go into Ask.
function teachAsk(kind, before, note) {
  if (!db.settings.hub || !navigator.onLine || !before) return;
  timedFetch(`${HUB}/api/lessons/${db.settings.hub}/feedback`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'lift', kind, before, note }) }).catch(() => {});
}
// Once per answer: the picks still not added when he asks again or leaves the app.
function settleAsk() {
  if (!ask.picks.length || ask.settled) return;
  ask.settled = true;
  const left = ask.picks.map((p) => p.name).filter((n) => !(ask.added || []).includes(n));
  if (left.length) teachAsk('skipped', left.join(', '), ask.q);
}
addEventListener('pagehide', settleAsk);

function addToRoutine(exId, onAdded) {
  const e = getEx(exId);
  if (!db.routines.length) { toast('Build a routine first'); return; }
  actionSheet(`Add ${e.name} to`, db.routines.map((r) => {
    const has = r.items.some((it) => it.exId === exId);
    return {
      label: r.name + (has ? '  ✓' : ''),
      fn: () => {
        if (has) { toast(`Already in ${r.name}`); return; }
        r.items.push({ exId, sets: 3, ...(e.kind === 'wr' ? { lo: DEFAULT_RANGE[0], hi: DEFAULT_RANGE[1] } : {}) });
        save();
        toast(`Added to ${r.name}`);
        if (onAdded) onAdded();
        rerender();
      },
    };
  }), 'add-to-routine');
}

function findRow(e, why = '') {
  const inR = db.routines.find((r) => r.items.some((it) => it.exId === e.id));
  return `<div class="f-row">
    <button class="f-main" data-open="${e.id}">${thumb(e)}<span><b>${esc(e.name)}</b><small>${esc(why || `${e.muscle} · ${e.equip}`)}</small></span></button>
    ${inR ? `<span class="f-in">In ${esc(inR.name)}</span>` : `<button class="btn soft sm" data-add="${e.id}">Add</button>`}
  </div>`;
}

function askHtml() {
  if (!db.settings.hub) return '<p class="hint">Connect paul-hub in Profile to ask Claude.</p>';
  const picks = ask.picks.map((p) => {
    const e = matchExercise(p.name, allExercises()) || matchExercise(p.name, moreExercises());
    return e ? findRow(e, p.why) : `<div class="f-row"><button class="f-main" data-search="${esc(p.name)}"><span class="thumb glyph">${icon('search')}</span><span><b>${esc(p.name)}</b><small>${esc(p.why)}</small></span></button></div>`;
  }).join('');
  return (ask.busy ? '<p class="hint">Claude is thinking…</p>' : '')
    + (ask.error ? `<p class="hint warn">${esc(ask.error)}</p>` : '')
    + (ask.answer ? `<p class="ask-answer">${esc(ask.answer)}</p>` : '')
    + (ask.routine ? askRoutineHtml(ask.routine) : '')
    + (picks ? `<div class="card list">${picks}</div>` : '');
}

VIEWS.find = () => {
  const mw = muscleWeek(db.workouts, (id) => getEx(id).muscle);
  const max = Math.max(10, ...FIND_MUSCLES.map((m) => mw.sets[m] || 0));
  const low = mw.workouts ? FIND_MUSCLES.filter((m) => (mw.sets[m] || 0) < LOW) : [];
  // The four that get the least work, two picks each, so the list stays short.
  const worst = [...low].sort((x, y) => (mw.sets[x] || 0) - (mw.sets[y] || 0)).slice(0, 4);
  const inRoutine = new Set(db.routines.flatMap((r) => r.items.map((it) => it.exId)));
  const fill = worst.map((m) => {
    const picks = (STAPLES[m] || []).map(getEx).filter((e) => !inRoutine.has(e.id)).slice(0, 2);
    return picks.length ? `<p class="pick-sec">${m} · ${fmtNum(mw.sets[m] || 0)} sets a week</p><div class="card list">${picks.map((e) => findRow(e)).join('')}</div>` : '';
  }).join('');
  return `<header class="bar"><button class="icon-btn" data-back aria-label="Back">${icon('back')}</button><span class="bar-mid"><b>Find exercises</b></span><span class="icon-btn"></span></header>
  <div class="pad">
    <form class="ask" data-askform>
      <label class="search">${icon('search')}<input data-askq placeholder="Ask Claude: what's good for hamstrings?" value="${esc(ask.q)}" maxlength="500" autocomplete="off" enterkeyhint="send"></label>
      <button class="btn primary sm" data-askgo${ask.busy || !db.settings.hub ? ' disabled' : ''}>Ask</button>
    </form>
    <div data-askout>${askHtml()}</div>

    <div class="sec-head"><h2>Last 4 weeks</h2><small>work sets a week</small></div>
    ${mw.workouts ? `<div class="card mbars">${FIND_MUSCLES.map((m) => {
      const n = mw.sets[m] || 0;
      return `<div class="mbar${n < LOW ? ' low' : ''}"><span>${m}</span><i><b style="width:${Math.round((n / max) * 100)}%"></b></i><em>${fmtNum(n)}</em></div>`;
    }).join('')}</div>
    <p class="hint">About 10 hard sets a week per muscle is a common target. Under ${LOW} counts as little work.</p>`
    : '<div class="empty-card"><p><b>Nothing logged in 4 weeks</b></p><p>Log a few workouts and Lift shows which muscles get little work.</p></div>'}

    ${fill ? `<div class="sec-head"><h2>Worth adding</h2></div>${fill}` : mw.workouts ? '<p class="hint">Every muscle gets some work. Nice.</p>' : ''}
  </div>`;
};

async function askClaude() {
  const q = ask.q.trim();
  if (!q || ask.busy || !db.settings.hub) return;
  settleAsk();
  ask = { q, busy: true, answer: '', picks: [], error: '' };
  const out = () => { const el = $('[data-askout]'); if (cur().view === 'find' && el) { el.innerHTML = askHtml(); const go = $('[data-askgo]'); if (go) go.disabled = ask.busy; } };
  out();
  const since = Date.now() - 28 * 86400000;
  const recent = new Map();
  for (const w of db.workouts) if (w.start >= since) for (const ex of w.exercises) recent.set(ex.exId, (recent.get(ex.exId) || 0) + ex.sets.filter(isWork).length);
  const body = {
    question: q,
    library: allExercises().map((e) => e.name),
    // No-gym names from free-exercise-db, so "abs at home" can name real ones with photos.
    more: moreExercises().filter((e) => e.equip === 'Bodyweight' || e.muscle === 'Core').map((e) => e.name).slice(0, 300),
    recent: [...recent].map(([id, sets]) => ({ name: getEx(id).name, muscle: getEx(id).muscle, sets })),
    routines: db.routines.map((r) => ({ name: r.name, items: r.items.map((it) => getEx(it.exId).name) })),
  };
  try {
    // Every paul-hub call has a time limit (timedFetch): this one waits as long as paul-hub lets Claude take.
    const res = await timedFetch(`${HUB}/api/lift/${db.settings.hub}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, ASK_MS);
    const got = res.body || {};
    ask = res.ok ? { q, busy: false, answer: got.answer || '', picks: got.picks || [], routine: got.routine?.items?.length ? got.routine : null, error: '' }
      : { q, busy: false, answer: '', picks: [], error: askError(res.status, got.error) };
  } catch (err) {
    ask = { q, busy: false, answer: '', picks: [], error: askError(0, '', !!err?.late) };
  }
  out();
}

$('#view').addEventListener('input', (e) => { if (cur().view === 'find' && e.target.matches('[data-askq]')) ask.q = e.target.value; });
$('#view').addEventListener('submit', (e) => { if (cur().view === 'find' && e.target.matches('[data-askform]')) { e.preventDefault(); $('[data-askq]').blur(); askClaude(); } });
$('#view').addEventListener('click', (e) => {
  if (cur().view !== 'find') return;
  if (e.target.closest('[data-xkeep]') && ask.routine && isOn('extras')) { keepClaudeRoutine(); $('[data-askout]').innerHTML = askHtml(); toast('Saved under Routines › Extras'); return; }
  if (e.target.closest('[data-xgo]') && ask.routine) { startExtra(keepClaudeRoutine()); return; }
  const add = e.target.closest('[data-add]');
  if (add) {
    const name = getEx(add.dataset.add).name;
    const pick = ask.picks.find((p) => p.name.toLowerCase() === name.toLowerCase());
    addToRoutine(add.dataset.add, () => {
      if (pick && !(ask.added || []).includes(pick.name)) { ask.added = [...(ask.added || []), pick.name]; teachAsk('approved', pick.name, ask.q); }
    });
    return;
  }
  const open = e.target.closest('[data-open]');
  if (open) { go({ view: 'exercise', id: open.dataset.open }); return; }
  const s = e.target.closest('[data-search]');
  if (s) { exQuery = s.dataset.search; exMuscle = ''; go({ view: 'exercises' }); }
});

// ---------- charts ----------
// One series, one accent. Tap or drag across the plot to read a point.
function lineChart(host, pts) {
  if (!host) return;
  if (pts.length < 2) {
    host.innerHTML = `<p class="chart-empty">${pts.length ? 'One session so far. The line starts after the next one.' : 'Log this exercise to see your progress.'}</p>`;
    return;
  }
  const W = host.clientWidth || 320, H = 170, L = 40, R = 12, T = 14, B = 26;
  const vs = pts.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  const padV = (hi - lo) * 0.15 || hi * 0.1 || 1;
  lo = Math.max(0, lo - padV); hi += padV;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  host.innerHTML = `<svg data-art viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Progress chart, ${pts.length} sessions">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v < 100 ? v : Math.round(v))}</text>`).join('')}
    <text class="axis" x="${L}" y="${H - 6}">${shortFmt.format(t0)}</text>
    <text class="axis" x="${W - R}" y="${H - 6}" text-anchor="end">${shortFmt.format(t1)}</text>
    <path class="line" d="${d}"/>
    ${pts.length <= 30 ? pts.map((p) => `<circle class="dot" cx="${x(p.t)}" cy="${y(p.v)}" r="3.5"/>`).join('') : ''}
    <circle class="dot last" cx="${x(last.t)}" cy="${y(last.v)}" r="4.5"/>
    <g class="cross" hidden><line class="cross-line" y1="${T}" y2="${H - B}"/><circle class="cross-dot" r="5"/></g>
  </svg><div class="tip" hidden></div>`;
  const svg = host.querySelector('svg'), cross = svg.querySelector('.cross'), tip = host.querySelector('.tip');
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * (W / r.width);
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p.t) - px) < Math.abs(x(best.t) - px)) best = p;
    const cx = x(best.t), cy = y(best.v);
    cross.hidden = false;
    cross.querySelector('line').setAttribute('x1', cx); cross.querySelector('line').setAttribute('x2', cx);
    cross.querySelector('circle').setAttribute('cx', cx); cross.querySelector('circle').setAttribute('cy', cy);
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(best.label)}</b><small>${dayFmt.format(best.t)}</small>`;
    const left = Math.min(Math.max(cx * (r.width / W) - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth);
    tip.style.left = left + 'px';
  };
  const hide = () => { cross.hidden = true; tip.hidden = true; };
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons) show(ev); });
  svg.addEventListener('pointerleave', hide);
}

function barChart(host, weeks) {
  const W = host.clientWidth || 320, H = 150, L = 24, R = 8, T = 12, B = 24;
  const max = Math.max(3, ...weeks.map((w) => w.count));
  const lines = max <= 4 ? Array.from({ length: max }, (_, i) => i + 1) : [Math.round(max / 2), max];
  const slot = (W - L - R) / weeks.length, bw = Math.min(22, slot - 6);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  // A chart, not a glyph: data-art keeps it out of the icon check (scripts/icons-check.mjs).
  host.innerHTML = `<svg data-art viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Workouts per week, last ${weeks.length} weeks">
    <line class="grid" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>
    ${lines.map((v) => `<line class="grid faint" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    ${weeks.map((w, i) => {
      const cx = L + slot * (i + 0.5);
      const top = y(w.count), base = H - B;
      const h = base - top;
      const shape = w.count ? `<path class="bar${i === weeks.length - 1 ? ' now' : ''}" d="M${cx - bw / 2},${base} V${top + Math.min(4, h)} Q${cx - bw / 2},${top} ${cx - bw / 2 + 4},${top} H${cx + bw / 2 - 4} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + Math.min(4, h)} V${base} Z"/>` : '';
      const lbl = i % 3 === (weeks.length - 1) % 3 ? `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${i === weeks.length - 1 ? 'This wk' : shortFmt.format(w.start)}</text>` : '';
      return `${shape}${lbl}<rect class="hit" data-i="${i}" x="${cx - slot / 2}" y="${T}" width="${slot}" height="${H - T - B}"/>`;
    }).join('')}</svg><div class="tip" hidden></div>`;
  const tip = host.querySelector('.tip');
  host.querySelector('svg').addEventListener('pointerover', (ev) => {
    const h = ev.target.closest('.hit');
    if (!h) return;
    const w = weeks[+h.dataset.i];
    tip.hidden = false;
    tip.innerHTML = `<b>${w.count} workout${w.count === 1 ? '' : 's'}</b><small>Week of ${shortFmt.format(w.start)} · ${volText(w.volume)}</small>`;
    const r = host.getBoundingClientRect();
    const cx = (L + slot * (+h.dataset.i + 0.5)) * (r.width / W);
    tip.style.left = Math.min(Math.max(cx - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth) + 'px';
  });
  host.querySelector('svg').addEventListener('pointerleave', () => { tip.hidden = true; });
}

// ---------- profile ----------
VIEWS.profile = () => {
  const list = db.workouts;
  const thisWeek = list.filter((w) => weekStart(w.start) === weekStart(Date.now())).length;
  const total = list.reduce((v, w) => v + workoutVolume(w), 0);
  const hours = list.reduce((v, w) => v + (w.end - w.start), 0);
  const streak = streakWeeks(list);
  const s = db.settings;
  return `<header class="head"><h1>Profile</h1></header>
  <div class="pad">
    <div class="recs four">
      <div class="card"><small>Workouts</small><b>${list.length}</b></div>
      <div class="card"><small>This week</small><b>${thisWeek}</b></div>
      <div class="card"><small>Week streak</small><b>${streak}</b></div>
      <div class="card"><small>Time lifting</small><b>${fmtDuration(hours)}</b></div>
    </div>
    <div class="card chart-card">
      <p class="chart-title">Workouts per week</p>
      <div class="chart" data-bars></div>
      <p class="chart-foot">${volText(total)} lifted in total</p>
    </div>
    <div class="card list">
      <button class="row" data-exlib>${icon('list')}<span><b>Exercises</b><small>${allExercises().length} in your list · ${exdb.size || 868} more with photos</small></span>${icon('chev', 'dim')}</button>
      <button class="row" data-find>${icon('search')}<span><b>Find exercises</b><small>What gets little work · good picks · ask Claude</small></span>${icon('chev', 'dim')}</button>
    </div>
    ${hubCard()}
    <h2 class="month">Hevy</h2>
    <div class="card settings">
      <p class="set-note">In Hevy: Profile › Settings › Export &amp; Import Data › Export Workouts. Then pick that CSV file here. Importing twice is safe: workouts already in Lift are skipped.</p>
      <button class="btn soft block" data-hevy>Import from Hevy</button>
      <input type="file" accept=".csv,text/csv" data-hevyfile hidden>
    </div>
    <h2 class="month">Settings</h2>
    <div class="card settings">
      <div class="set-line"><span>Units</span><div class="seg sm" data-unit>${['kg', 'lb'].map((u) => `<button data-u="${u}" class="${s.unit === u ? 'on' : ''}">${u}</button>`).join('')}</div></div>
      <label class="set-line"><span>Default rest</span><select data-defrest>${[0, 30, 60, 90, 120, 180, 240, 300].map((sec) => `<option value="${sec}"${sec === s.rest ? ' selected' : ''}>${sec ? fmtClock(sec) : 'Off'}</option>`).join('')}</select></label>
    </div>
    ${hrSettings()}
    <h2 class="month">Backup</h2>
    <div class="card settings">
      <p class="set-note">Your workouts live on this phone only. Export a backup now and then, and after big sessions.</p>
      <div class="row2"><button class="btn soft" data-export>Export</button><button class="btn soft" data-import>Import</button></div>
      ${db.settings.hub ? '<button class="btn soft block" data-hubrestore>Restore from paul-hub</button>' : ''}
      <p class="set-note dim">${db.lastBackup ? `Last export ${dayFmt.format(db.lastBackup)}` : 'No export yet'}</p>
      <input type="file" accept="application/json,.json" data-file hidden>
    </div>
    <p class="foot">Lift 2</p>
  </div>`;
};
VIEWS.profile.after = () => barChart($('[data-bars]'), weeklyCounts(db.workouts, 12));

$('#view').addEventListener('click', async (e) => {
  if (cur().view !== 'profile') return;
  const t = e.target;
  const u = t.closest('[data-u]');
  if (u) { db.settings.unit = u.dataset.u; save(); rerender(); return; }
  if (t.closest('[data-export]')) { exportData(); return; }
  if (t.closest('[data-import]')) $('[data-file]').click();
  if (t.closest('[data-exlib]')) go({ view: 'exercises' });
  if (t.closest('[data-find]')) go({ view: 'find' });
  if (t.closest('[data-hevy]')) $('[data-hevyfile]').click();
});

// ---------- Hevy import ----------
// Hevy's CSV holds workouts, not routines. Lift adds the workouts (skipping ones it has),
// links each Hevy exercise name to a Lift exercise or makes it one of yours, then offers
// to build the rotation from the workouts you repeat.
$('#view').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-hevyfile]')) return;
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let found;
  try { found = hevyWorkouts(await f.text()); } catch { found = []; }
  if (!found.length) { toast('No workouts found in that file'); return; }
  const have = new Set(db.workouts.map((w) => Math.round(w.start / 60000) + '|' + w.name));
  const fresh = found.filter((w) => !have.has(Math.round(w.start / 60000) + '|' + w.name));
  const titles = [...new Set(found.flatMap((w) => w.exercises.map((x) => x.title)))];
  const plan = new Map(titles.map((t) => [t, planExercise(t, found.flatMap((w) => w.exercises.filter((x) => x.title === t).flatMap((x) => x.sets)))]));
  const newOnes = [...plan.values()].filter((p) => p.make);
  const range = `${shortFmt.format(found[0].start)} ${new Date(found[0].start).getFullYear()} – ${shortFmt.format(found[found.length - 1].start)} ${new Date(found[found.length - 1].start).getFullYear()}`;
  if (!fresh.length) { toast(`All ${found.length} workouts are already in Lift`); return; }
  const ok = await confirmBox(`Import ${fresh.length} workout${fresh.length === 1 ? '' : 's'}?`,
    `${range}. ${titles.length} exercises: ${titles.length - newOnes.length} matched to Lift's exercises${newOnes.length ? `, ${newOnes.length} added as your own` : ''}.${fresh.length < found.length ? ` ${found.length - fresh.length} already in Lift are skipped.` : ''}`,
    'Import');
  if (!ok) return;
  for (const p of newOnes) db.custom.push(p.make);
  for (const w of fresh) {
    db.workouts.push({
      id: uid(), name: w.name, start: w.start, end: w.end, routineId: null, src: 'hevy',
      exercises: w.exercises.map((x) => ({ exId: plan.get(x.title).id, note: x.note, sets: x.sets })),
    });
  }
  save();
  buildExMap();
  toast(`${fresh.length} workouts imported`);
  rerender();
  offerRotation();
});

// Hevy exercise → Lift id. An alias or a name match keeps one history and the photos.
// Logged differently in Hevy (a weighted back extension against a reps-only one), or no
// match at all: it becomes one of yours, still with the closest match's photos.
const EQUIP_WORDS = ['Dumbbell', 'Barbell', 'Cable', 'Machine', 'Kettlebell', 'Bodyweight'];
function planExercise(title, sets) {
  const kind = kindFromSets(sets);
  const alias = HEVY_ALIAS[title.toLowerCase()];
  const hit = (alias && getEx(alias)) || matchExercise(title, allExercises()) || matchExercise(title, moreExercises(), { exactOnly: true });
  if (hit && hit.kind === kind) return { id: hit.id };
  const equip = hit?.equip || EQUIP_WORDS.find((w) => title.toLowerCase().includes(w.toLowerCase())) || 'Other';
  const make = { id: 'c-' + uid(), name: title, muscle: hit?.muscle || 'Other', equip, kind, ref: hit?.ref || null, custom: true, fromHevy: true };
  return { id: make.id, make };
}

// Routines from the workouts you repeat (last 90 days), oldest-done first so the
// rotation carries on where Hevy left off. Past workouts with the same name get linked.
async function offerRotation() {
  const taken = new Set(db.routines.map((r) => r.name.toLowerCase()));
  const found = routinesFromHistory(db.workouts, Date.now() - 90 * 86400000, kindOf).filter((r) => !taken.has(r.name.toLowerCase()));
  if (!found.length) return;
  const days = daysFromHistory(db.workouts);
  const dayList = days.map((on, i) => (on ? DAY_NAMES[i].slice(0, 3) : '')).filter(Boolean).join(', ');
  const ok = await confirmBox('Make these your rotation?',
    `${found.map((r) => `${r.name} (${r.items.length} exercises)`).join(' → ')}. Built from your latest sessions, with rep ranges from what you did.${dayList ? ` Gym days: ${dayList}.` : ''} You can change all of it.`,
    'Use these');
  if (!ok) return;
  for (const r of found) {
    const id = uid();
    db.routines.push({ id, name: r.name, items: r.items });
    for (const w of db.workouts) if (!w.routineId && w.name === r.name) w.routineId = id;
  }
  if (days.some(Boolean)) db.plan.days = days;
  db.plan.pick = null;
  save();
  warmPhotos();
  stack = [];
  tab = 'today';
  history.replaceState({ n: 0 }, '');
  render();
  scrollTo(0, 0);
}

// ---------- paul-hub ----------
// After a workout and after any change to the plan, Lift sends paul-hub a summary and a full
// backup. The hub shows the next routine and the last workout on Morning, pays Strength XP in
// Hiscores and keeps the backup. The code is the to-do's: from a link ending ?c=<code>, from the
// to-do or Morning on this site, or typed in Profile. Without one, nothing leaves the phone.
const HUB = 'https://paul-hub.paul-o-a04.workers.dev';
const CODE_RE = /^[a-z0-9]{16}$/;
let syncTimer = 0;

function takeCode() {
  const params = new URLSearchParams(location.search);
  const fromLink = (params.get('c') || '').trim().toLowerCase();
  if (CODE_RE.test(fromLink)) {
    db.settings.hub = fromLink;
    persist(); // kept even when there is nothing to send yet
    params.delete('c');
    const rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    return;
  }
  if (db.settings.hub) return;
  for (const k of ['todo.code', 'morning.code']) {
    try { const c = JSON.parse(localStorage.getItem(k)); if (CODE_RE.test(c || '')) { db.settings.hub = c; persist(); return; } } catch {}
  }
}

const ymd = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function hubSummary() {
  const done = doneWorkouts();
  const r = next();
  const nd = nextGymDay(db.plan.days, db.workouts);
  return {
    next: r ? { name: r.name, items: r.items.map((it) => {
      const [lo, hi] = rangeOf(it);
      const s = nextFor(it.exId, lo, hi, done);
      return { name: getEx(it.exId).name, sets: it.sets, range: rangeText(lo, hi), kg: s ? s.w : null, up: !!s?.up };
    }) } : null,
    nextDay: nd ? ymd(nd) : null,
    rotation: db.routines.map((x) => x.name),
    days: db.plan.days,
    // Records only for the latest few: the feed only mentions recent workouts.
    workouts: done.slice(0, 500).map((w, i) => ({
      id: w.id, name: w.name, start: w.start, end: w.end, volume: Math.round(workoutVolume(w)), sets: workoutSetCount(w),
      prs: i < 10 ? prsFor(db.workouts, w, kindOf).length : 0,
      ...(w.extraId ? { extra: true } : {}),
    })),
  };
}

// "Changes waiting" goes to storage too, so a send that fails or never starts is tried again on the next launch.
function markDirty() {
  if (db.sync?.dirty) return;
  db.sync = { ...db.sync, dirty: true };
  persist();
}

function syncSoon(wait = 2500) {
  if (!autoSend(db)) return;
  markDirty();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncHub, wait);
}

// force: replace the backup paul-hub keeps even when this phone holds fewer workouts (only ever
// from Send now, after Paul said so). quiet: the caller says what happened itself.
async function syncHub(force = false, quiet = false) {
  clearTimeout(syncTimer);
  const code = db.settings.hub;
  syncHub.refused = false;
  // A phone with no workouts sends nothing: its empty backup would replace the one paul-hub keeps.
  const count = db.workouts.length;
  if (!code || !count || !navigator.onLine) return false;
  const { active, sync, settings, ...data } = db;
  const backup = { app: 'lift', version: 2, exported: new Date().toISOString(), ...data, settings: { ...settings, hub: undefined } };
  markDirty();
  try {
    const res = await timedFetch(`${HUB}/api/lift/${code}${force ? '?force=1' : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: hubSummary(), backup }),
    }, SEND_MS);
    const out = res.body || {};
    if (res.status === 409) {
      // paul-hub keeps the backup it has when this phone holds fewer workouts (the workouts
      // themselves, Morning and the gym task are still told). Everything here stays; say it once,
      // and do not send by itself again until the workouts here change. Send now can replace it.
      const first = db.sync?.held !== count;
      const error = Number.isFinite(out.stored) ? `paul-hub has ${out.stored} workouts, this phone ${count}. Its backup was kept.` : 'paul-hub has more workouts than this phone. Its backup was kept.';
      db.sync = { ...db.sync, dirty: false, error, held: count };
      syncHub.refused = true;
      persist();
      if (cur().view === 'profile') rerender();
      if (first && !quiet) toast(error);
      return false;
    }
    db.sync = res.ok ? { at: Date.now(), dirty: false, error: null } : { ...db.sync, dirty: true, error: res.status === 404 ? 'That code is not known to paul-hub' : `paul-hub said ${res.status}` };
    persist();
    if (cur().view === 'profile') rerender();
    return res.ok ? out : false;
  } catch {
    db.sync = { ...db.sync, dirty: true };
    persist();
    return false;
  }
}
addEventListener('online', () => { if (db.sync?.dirty) syncSoon(500); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && db.settings.hub && !db.active && (db.sync?.dirty || Date.now() - (db.sync?.at || 0) > 6 * 3600e3)) syncSoon(800);
});

function hubCard() {
  const s = db.sync || {};
  const status = !db.settings.hub ? 'Not connected. Workouts stay on this phone.'
    : s.error ? s.error
      : s.hold ? 'Connected, but not sending by itself: the saved data could not be read. Restore from paul-hub below, or Send now.'
      : s.at ? `Connected. Last sent ${dayFmt.format(s.at)} ${timeFmt.format(s.at)}${s.dirty ? ' · changes waiting' : ''}.`
        : 'Connected. Nothing sent yet.';
  return `<h2 class="month">paul-hub</h2>
    <div class="card settings">
      <p class="set-note">Sends each workout to Morning and Hiscores (Strength), and keeps a backup on paul-hub.</p>
      <p class="set-note${s.error || s.hold ? ' warn' : ' dim'}">${esc(status)}</p>
      ${db.settings.hub
        ? '<div class="row2"><button class="btn soft" data-hubsend>Send now</button><button class="btn ghost" data-hubforget>Disconnect</button></div>'
        : `<label class="field"><span>Code from your to-do link</span><input data-hubcode inputmode="text" autocapitalize="off" autocomplete="off" spellcheck="false" maxlength="16" placeholder="16 letters and digits"></label>
           <button class="btn soft block" data-hubsave>Connect</button>`}
    </div>`;
}

$('#view').addEventListener('click', async (e) => {
  if (cur().view !== 'profile') return;
  const t = e.target;
  if (t.closest('[data-hubsave]')) {
    const c = ($('[data-hubcode]').value || '').trim().toLowerCase();
    if (!CODE_RE.test(c)) { toast('The code is 16 letters and digits'); return; }
    db.settings.hub = c;
    db.sync = db.sync?.hold ? { hold: true } : {};
    save();
    const ok = db.sync.hold ? false : await syncHub();
    rerender();
    // Nothing to send from a phone with no workouts, or one that started empty after unreadable
    // data: look for a backup to bring back instead.
    if (!db.workouts.length || db.sync.hold) { restoreFromHub(); return; }
    toast(ok ? 'Connected to paul-hub' : syncHub.refused ? db.sync.error : 'Saved. Sending when paul-hub answers.');
  }
  if (t.closest('[data-hubrestore]')) { restoreFromHub(); return; }
  if (t.closest('[data-hubsend]')) {
    if (!db.workouts.length) { toast('No workouts to send yet'); return; }
    if (db.sync?.hold) db.sync = { ...db.sync, hold: false }; // Send now is Paul's own decision
    let ok = await syncHub(false, true);
    // Refused because this phone holds fewer workouts (one deleted on purpose, say): Paul may
    // replace the backup anyway. paul-hub keeps the one it had as the previous backup.
    if (!ok && syncHub.refused && await confirmBox('Replace the backup on paul-hub?', `${db.sync.error} Replace it with this phone's workouts?`, 'Replace', true)) ok = await syncHub(true, true);
    toast(ok ? `Sent${ok.xp ? ` · Strength XP for ${ok.xp} gym day${ok.xp === 1 ? '' : 's'}` : ''}` : syncHub.refused ? db.sync.error : 'Could not reach paul-hub');
  }
  if (t.closest('[data-hubforget]')) {
    if (await confirmBox('Disconnect paul-hub?', 'Lift stops sending. What paul-hub already has stays there.', 'Disconnect', true)) {
      db.settings.hub = null; db.sync = db.sync?.hold ? { hold: true } : {}; save(); rerender();
    }
  }
});

// ---------- restore from paul-hub ----------
// The backup paul-hub keeps, laid into this phone: what is missing here is added, nothing here is
// removed, and the code stays. From Restore in Profile; and offered by itself (quiet: it says nothing
// when there is nothing to offer) to a phone with a code and no workouts, once per backup.
let restoring = false;
async function restoreFromHub(quiet = false) {
  const code = db.settings.hub;
  if (!code || restoring) return;
  const say = (text) => { if (!quiet) toast(text); };
  if (!navigator.onLine) { say('Could not reach paul-hub'); return; }
  restoring = true;
  try {
    let res, body;
    try {
      res = await timedFetch(`${HUB}/api/lift/${code}/backup`, { cache: 'no-store' });
      body = res.body;
    } catch { say('Could not reach paul-hub'); return; }
    if (res.status === 404) { say(body?.error === 'no backup yet' ? 'paul-hub has no backup yet' : 'That code is not known to paul-hub'); return; }
    if (!res.ok) { say(`paul-hub said ${res.status}`); return; }
    const data = body?.data;
    if (!backupOk(data)) { say('The backup on paul-hub could not be read'); return; }
    if (quiet && (db.workouts.length || db.active || (body.at && db.sync?.asked === body.at))) return;
    const { added } = mergeBackup(db, data);
    const n = added.workouts;
    if (!n && !added.routines && !added.extras && !added.custom) { say('Everything in that backup is already on this phone'); return; }
    const count = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
    const at = Date.parse(body.at);
    const fresh = !db.workouts.length ? '' : n ? ` ${n} ${n === 1 ? 'is' : 'are'} not on this phone and will be added.` : ' Routines or exercises missing here will be added.';
    const ok = await confirmBox('Restore from paul-hub?',
      `The backup${Number.isFinite(at) ? ` from ${dayFmt.format(at)}` : ''} has ${count(data.workouts.length, 'workout')} and ${count(data.routines.length, 'routine')}.${fresh} Nothing on this phone is removed.`,
      'Restore');
    if (!ok) {
      if (quiet) { db.sync = { ...db.sync, asked: body.at }; persist(); }
      return;
    }
    db = mergeBackup(db, data).db; // merged again: the sheet was open for a while
    if (db.sync?.hold) db.sync = { ...db.sync, hold: false };
    save(); buildExMap(); warmPhotos(); rerender();
    toast(n ? `${count(n, 'workout')} restored` : 'Restored');
  } finally { restoring = false; }
}

// ---------- heart rate ----------
// AirPods measure it while AirPulse runs; starting a workout runs the "Lift start" Shortcut, which
// starts AirPulse (no start on every AirPods connect). The "Lift heart rate" Shortcut posts the last hours of
// Apple Health heart rate to paul-hub (run from the Get heart rate button, or by an automation
// when the AirPods disconnect). Lift asks paul-hub for the samples inside each workout and keeps
// average, peak, calories, the line and a number per exercise with the workout.
const HR_SHORTCUT = 'Lift heart rate';
const HR_START_SHORTCUT = 'Lift start';
const hrOn = () => isOn('hr') && !!(db.settings.hr?.on && db.settings.hub);
let hrWaiting = 0;
async function fetchHr(wk) {
  try {
    const res = await timedFetch(`${HUB}/api/lift/${db.settings.hub}/hr?from=${wk.start}&to=${wk.end}`, { cache: 'no-store' });
    if (!res.ok || !res.body) return false;
    const { samples } = res.body;
    const cardio = cardioSpans(wk.exercises, (id) => getEx(id).muscle === 'Cardio');
    const st = hrStats(samples || [], wk.start, wk.end, { kg: db.settings.hr?.kg, age: db.settings.hr?.age, cardio });
    if (!st) return false;
    wk.hr = { ...st, ex: hrPerExercise(samples, wk.exercises) };
    return true;
  } catch { return false; }
}
// Workouts from the last two days still without heart rate.
let hrBusy = false;
async function fillHr() {
  if (hrBusy || !hrOn() || !navigator.onLine) return 0;
  hrBusy = true;
  let got = 0;
  // Also the ones counted the old way (calories by the cardio formula all through).
  for (const w of db.workouts.filter((x) => (x.hr ? x.hr.v !== HR_V : Date.now() - x.end < 2 * 86400000))) if (await fetchHr(w)) got++;
  hrBusy = false;
  if (got) { save(); if (['summary', 'workoutDetail'].includes(cur().view)) rerender(); }
  return got;
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !isOn('hr')) return;
  const asked = hrWaiting && Date.now() - hrWaiting < 10 * 60000;
  hrWaiting = 0;
  const got = await fillHr();
  if (asked && !got) toast('No heart rate for this workout yet');
});

function hrLine(line) {
  if (line.length < 2) return '';
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), lo = Math.min(...ys) - 5, hi = Math.max(...ys) + 5;
  const pts = line.map(([x, y]) => `${(((x - x0) / (x1 - x0 || 1)) * 300).toFixed(1)},${(56 - ((y - lo) / (hi - lo)) * 52).toFixed(1)}`).join(' ');
  return `<svg class="hr-line" data-art viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
function hrCard(wk) {
  if (!isOn('hr')) return '';
  const h = wk.hr;
  if (!h) {
    if (!hrOn() || Date.now() - wk.end > 7 * 86400000) return '';
    return `<div class="card hr"><div class="hr-top"><p class="nt-title">Heart rate</p><button class="btn soft sm" data-hrget>Get heart rate</button></div></div>`;
  }
  const rows = wk.exercises.filter((ex) => h.ex?.[ex.exId]).map((ex) => `<div class="nt-row"><span>${esc(getEx(ex.exId).name)}</span><span><b>${h.ex[ex.exId].avg}</b> · peak ${h.ex[ex.exId].max}</span></div>`).join('');
  return `<div class="card hr">
    <p class="nt-title">Heart rate</p>
    <div class="hr-nums"><span><b>${h.avg}</b><small>avg bpm</small></span><span><b>${h.max}</b><small>peak</small></span>${h.kcal != null ? `<span><b>≈ ${h.kcal}</b><small>kcal</small></span>` : ''}</div>
    ${hrLine(h.line || [])}
    ${rows}
  </div>`;
}
$('#view').addEventListener('click', (e) => {
  if (!isOn('hr') || !e.target.closest('[data-hrget]')) return;
  hrWaiting = Date.now();
  location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(HR_SHORTCUT);
});

function hrSettings() {
  if (!isOn('hr')) return '';
  const h = db.settings.hr || {};
  return `<h2 class="month">Heart rate</h2>
    <div class="card settings">
      <div class="set-line"><span>From AirPods</span><div class="seg sm" data-hron>${['Off', 'On'].map((x) => `<button data-v="${x}" class="${(x === 'On') === !!h.on ? 'on' : ''}">${x}</button>`).join('')}</div></div>
      ${h.on ? `<label class="set-line"><span>Weight (kg)</span><input class="set-in" data-hrkg inputmode="decimal" maxlength="5" value="${h.kg ?? ''}" placeholder="—"></label>
      <label class="set-line"><span>Age</span><input class="set-in" data-hrage inputmode="numeric" maxlength="3" value="${h.age ?? ''}" placeholder="—"></label>
      <p class="set-note dim">${db.settings.hub ? `Weight and age give the calories. Starting a workout runs the “${HR_START_SHORTCUT}” Shortcut; heart rate comes in through “${HR_SHORTCUT}”.` : 'Connect paul-hub above first.'}</p>` : ''}
    </div>`;
}
$('#view').addEventListener('click', (e) => {
  const b = e.target.closest('[data-hron] button');
  if (!b || cur().view !== 'profile') return;
  db.settings.hr = { ...db.settings.hr, on: b.dataset.v === 'On' };
  save();
  rerender();
  fillHr();
});
$('#view').addEventListener('change', (e) => {
  const t = e.target;
  if (!t.matches('[data-hrkg], [data-hrage]')) return;
  const n = parseNum(t.value);
  const key = t.matches('[data-hrkg]') ? 'kg' : 'age';
  const ok = n != null && (key === 'kg' ? n >= 30 && n <= 250 : n >= 10 && n <= 100);
  db.settings.hr = { ...db.settings.hr, [key]: ok ? (key === 'age' ? Math.round(n) : n) : null };
  save();
  toast(ok ? 'Saved' : key === 'kg' ? 'Weight in kg, 30 to 250' : 'Age, 10 to 100');
  if (!ok) t.value = '';
});

// Fetch the photos of every routine exercise once, so they are there without signal.
function warmPhotos() {
  if (!navigator.onLine) return;
  const refs = new Set(db.routines.flatMap((r) => r.items.map((it) => getEx(it.exId).ref)).filter(Boolean));
  const urls = [...refs].flatMap((ref) => [photoUrl(ref, 0), photoUrl(ref, 1)]);
  const run = () => urls.forEach((u, i) => setTimeout(() => fetch(u, { mode: 'no-cors' }).catch(() => {}), i * 120));
  ('requestIdleCallback' in window) ? requestIdleCallback(run) : setTimeout(run, 2000);
}
$('#view').addEventListener('change', async (e) => {
  if (e.target.matches('[data-defrest]')) { db.settings.rest = Number(e.target.value); save(); toast('Default rest saved'); }
  if (e.target.matches('[data-file]')) {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.workouts) || !Array.isArray(data.routines)) throw new Error('shape');
      const ok = await confirmBox('Replace everything?', `The file has ${data.workouts.length} workouts and ${data.routines.length} routines. What's on this phone now will be replaced.`, 'Replace', true);
      if (!ok) return;
      db = { ...EMPTY(), ...data, active: db.active };
      save(); buildExMap(); rerender();
      toast('Backup restored');
    } catch { toast('That file is not a Lift backup'); }
    e.target.value = '';
  }
});

async function exportData() {
  const { active, ...data } = db;
  const text = JSON.stringify({ app: 'lift', version: 1, exported: new Date().toISOString(), ...data }, null, 1);
  const name = `lift-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([text], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Lift backup' });
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    db.lastBackup = Date.now(); save(); rerender();
  } catch (err) {
    if (err?.name !== 'AbortError') toast('Export failed');
  }
}

// ---------- start ----------
if (db.active?.rest && db.active.rest.end > Date.now()) { rest.end = db.active.rest.end; rest.total = db.active.rest.total; }
takeCode();
history.replaceState({ n: 0 }, '');
render();
if (db.active) go({ view: 'active' }, false); // back on the running workout: Views counts this as "open"
// Send on open when something is waiting or the hub has not heard for a while, once names are loaded.
loadExdb().then(() => { if (db.settings.hub && !db.active && (db.sync?.dirty || Date.now() - (db.sync?.at || 0) > 6 * 3600e3)) syncSoon(800); });
warmPhotos();
fillHr();
// Unreadable saved data: say it once. Writing the empty record now (only with the copy safely in
// lift.v1.bad) keeps the next launch from saying it again.
let told = Promise.resolve();
if (badLoad) {
  if (badKept) persist();
  told = notice('Saved data could not be read', `Lift starts empty. ${badKept ?'The unreadable data is kept on this phone. ' : ''}Nothing is sent to paul-hub by itself until you restore or tap Send now in Profile.`);
}
// A phone with a code and no workouts: offer the backup paul-hub keeps.
told.then(() => { if (db.settings.hub && !db.workouts.length && !db.active) restoreFromHub(true); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
