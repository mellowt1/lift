// Drives the app in a phone-sized browser: seeds a Push/Pull rotation with six weeks of Push,
// follows the rotation, logs a workout with a suggested weight and a PR, finishes it, imports a
// Hevy CSV, then screenshots each screen to screenshots/. Needs `npm run serve` on PORT (default 8093).
//   node scripts/check.mjs            (ENGINE=webkit for Safari's engine)
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('../../kitchen/node_modules/playwright'); }
const engine = pw[process.env.ENGINE || 'chromium'];
const URL_ = `http://localhost:${process.env.PORT || 8093}/lift/`;
mkdirSync('screenshots', { recursive: true });
const out = `screenshots/${process.env.ENGINE || 'chromium'}-`;
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) fails++; };

// A one-finger vertical swipe (dy > 0 = down) starting in the middle of `sel`, as touch events.
async function swipe(page, sel, dy) {
  await page.evaluate(async ([sel, dy]) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 120);
    // Desktop WebKit has no Touch constructor: fake the touch list on a plain event there.
    const fire = (type, cy) => {
      const t = { identifier: 1, target: el, clientX: x, clientY: cy };
      const touches = type === 'touchend' ? [] : [t];
      let ev;
      try {
        const real = new Touch(t);
        ev = new TouchEvent(type, { bubbles: true, cancelable: true, touches: touches.length ? [real] : [], changedTouches: [real] });
      } catch {
        ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(ev, { touches: { value: touches }, changedTouches: { value: [t] } });
      }
      el.dispatchEvent(ev);
    };
    fire('touchstart', y);
    for (let i = 1; i <= 8; i++) { fire('touchmove', y + (dy * i) / 8); await new Promise((r) => setTimeout(r, 16)); }
    fire('touchend', y + dy);
  }, [sel, dy]);
  await page.waitForTimeout(400);
}

// Press on `loc`, move by (dx, dy) in small steps, let go: mouse pointer events.
async function dragBy(page, loc, dx, dy) {
  const b = await loc.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x + (dx * i) / 12, y + (dy * i) / 12);
  await page.mouse.up();
  await page.waitForTimeout(450);
}

const browser = await engine.launch();
const ctxOpts = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark', hasTouch: true, isMobile: process.env.ENGINE !== 'firefox' };
const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() === 404 && process.env.DEBUG) console.log('404', r.url()); });
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|jsdelivr|ERR_/.test(m.text())) errors.push(m.text()); });
};
// Views (app.js) sends its counts with navigator.sendBeacon whenever the page is hidden, and a reload
// hides it. A check must never reach the real paul-hub, and a beacon can slip past page.route: the
// beacon stays on the page instead (window.__beacons), and /api/views is answered here as well.
const beacons = [];
async function noBeacons(ctx) {
  await ctx.addInitScript(() => {
    window.__beacons = [];
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: (url) => { window.__beacons.push(String(url)); return true; } });
  });
  await ctx.route('https://paul-hub.paul-o-a04.workers.dev/api/views/**', (route) => { beacons.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"ok":true}' }); });
}

// First launch: nothing saved yet.
{
  const ctx = await browser.newContext(ctxOpts);
  await noBeacons(ctx);
  const page = await ctx.newPage();
  watch(page);
  await page.goto(URL_);
  await page.waitForSelector('[data-hevy]');
  ok(await page.locator('[data-newroutine]').isVisible(), 'first launch offers to build a routine');
  await page.screenshot({ path: out + '0-first-launch.png' });
  await ctx.close();
}

const ctx = await browser.newContext(ctxOpts);
await noBeacons(ctx);
const page = await ctx.newPage();
watch(page);

// Six weeks of Push. Bench hit 8 on every set last time (range 6–8), so it goes up today.
const DAY = 86400000, now = Date.now();
const workouts = [];
for (let i = 6; i >= 1; i--) {
  const start = now - i * 7 * DAY + 3600000;
  const w = 80 + (6 - i) * 2.5;
  workouts.push({ id: 'seed' + i, name: 'Push', start, end: start + 58 * 60000, routineId: 'r1', exercises: [
    { exId: 'bench-bb', note: '', sets: [{ type: 'w', w: 40, r: 10 }, { type: 'n', w, r: 8 }, { type: 'n', w, r: 8 }, { type: 'n', w, r: 8 }] },
    { exId: 'ohp-bb', note: '', sets: [{ type: 'n', w: 40, r: 8 }, { type: 'n', w: 40, r: 8 }] },
    { exId: 'pull-up', note: '', sets: [{ type: 'n', r: 8 + (6 - i) }, { type: 'n', r: 7 }] },
    { exId: 'plank', note: '', sets: [{ type: 'n', t: 60 + (6 - i) * 5 }] },
  ] });
}
const seed = {
  custom: [], workouts, active: null, restFor: {}, settings: { unit: 'kg', rest: 90 }, lastBackup: null,
  routines: [
    { id: 'r1', name: 'Push', items: [{ exId: 'bench-bb', sets: 3, lo: 6, hi: 8 }, { exId: 'ohp-bb', sets: 2, lo: 8, hi: 10 }, { exId: 'pull-up', sets: 2 }, { exId: 'plank', sets: 1 }] },
    { id: 'r2', name: 'Pull', items: [{ exId: 'lat-pulldown', sets: 3, lo: 8, hi: 10 }, { exId: 'row-bb', sets: 3, lo: 6, hi: 8 }, { exId: 'face-pull', sets: 3, lo: 12, hi: 15 }] },
  ],
  plan: { days: [true, false, true, false, true, true, false], pick: null },
};
await page.addInitScript((s) => { if (!localStorage.getItem('lift.v1')) localStorage.setItem('lift.v1', s); }, JSON.stringify(seed));
// paul-hub stand-in: keep what Lift sends.
const sent = [];
await page.route('https://paul-hub.paul-o-a04.workers.dev/api/lessons/**', (route) => { sent.push({ url: route.request().url(), body: JSON.parse(route.request().postData() || '{}') }); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }); });
await page.route('https://paul-hub.paul-o-a04.workers.dev/api/lift/**', async (route) => {
  sent.push({ url: route.request().url(), body: JSON.parse(route.request().postData() || '{}') });
  if (route.request().url().endsWith('/ask') && JSON.parse(route.request().postData()).question.includes('home')) {
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({
      answer: 'Twenty minutes, no kit.', picks: [],
      routine: { name: 'Home abs', items: [
        { name: 'Dead Bug', muscle: 'Core', equip: 'Bodyweight', sets: 3, lo: 10, hi: 12 },
        { name: 'Plank', muscle: 'Core', equip: 'Bodyweight', sets: 3, seconds: 40 },
        { name: 'Hollow Body Hold', muscle: 'Core', equip: 'Bodyweight', sets: 3, seconds: 30 },
      ] },
    }) });
  }
  if (route.request().url().endsWith('/ask')) {
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({
      answer: 'Your hamstrings get no direct work. Add one hinge and one curl.',
      picks: [{ name: 'Romanian Deadlift (Barbell)', why: 'The main hinge. 3 x 6-10' }, { name: 'Nordic Hamstring Curl', why: 'Bodyweight, hard on the way down. 3 x 5' }],
    }) });
  }
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, xp: 1, feed: 1 }) });
});
await page.goto(URL_ + '?c=abcdefgh23456789');
await page.waitForSelector('.next-name');
ok((await page.textContent('.next-name')) === 'Pull', 'rotation: Pull comes after Push');
await page.waitForTimeout(1200); // photos
await page.screenshot({ path: out + '1-today.png' });
await page.screenshot({ path: out + '1b-today-full.png', fullPage: true });

// Gym day toggle
const tue = page.locator('[data-day="1"]');
await tue.click();
ok(await page.locator('[data-day="1"]').getAttribute('aria-pressed') === 'true', 'tapping a day makes it a gym day');
await page.locator('[data-day="1"]').click();

// Do Push instead: it becomes next and shows today's weights.
await page.click('[data-pick]');
await page.locator('.sheet .menu button', { hasText: 'Push' }).click();
await page.waitForTimeout(300);
ok((await page.textContent('.next-name')) === 'Push', 'picking another routine makes it next');
const benchLine = await page.locator('.t-row').first().textContent();
ok(/95\s*kg/.test(benchLine.replace(/\s+/g, ' ')), `bench shows 95 kg today (${benchLine.replace(/\s+/g, ' ').trim()})`);
ok(await page.locator('.t-row').first().locator('.upc').count() === 1, 'bench is marked going up');

// Start it
await page.click('[data-startnext]');
await page.waitForSelector('.ex');
ok(await page.locator('.ex').count() === 4, 'routine starts with 4 exercises');
const bench = page.locator('.ex').first();
ok((await bench.locator('.goal.up').textContent()) === '↑ 95 kg' && (await bench.locator('.goal').getAttribute('aria-label')).includes('Going up to 95 kg'), 'bench says it is going up (↑ 95 kg)');
ok(await bench.locator('.set-no.t-w').count() === 2, 'bench (a heavy lift) starts with two warm-up sets');
ok(await bench.locator('[data-f="w"]').nth(0).getAttribute('placeholder') === '47.5' && await bench.locator('[data-f="r"]').nth(1).getAttribute('placeholder') === '5', 'warm-ups aim at 47.5 × 10 and 72.5 × 5');
ok(await bench.locator('[data-f="w"]').nth(2).getAttribute('placeholder') === '95', 'weight hint is the suggested 95');
// The mockup (2026-12-06): the exercise you are on is open, the rest are closed cards with a blue rest.
ok(await page.locator('.ex.open').count() === 1 && await page.locator('.ex.shut').count() === 3, 'bench is open, the other three are closed cards');
const pressCard = await page.locator('.ex').nth(1).innerText();
ok(await page.locator('.ex').nth(1).locator('.rest-chip').count() === 1 && pressCard.includes('2 × 8–10') && pressCard.includes('last 40 × 8'), `a closed card has its rest, target and last time (${pressCard.split('\n').join(' / ')})`);
ok(await page.locator('.stats3').count() === 0 && await page.locator('.ex-note').count() === 0, 'no stat tiles, no empty note fields');
const firstRow = await page.locator('.set-row').first().boundingBox();
ok(firstRow && firstRow.y < 330, `the first set row sits high on the screen (y ${Math.round(firstRow?.y)})`);
const tickBox = await page.locator('.tick').first().boundingBox();
ok(tickBox && tickBox.height >= 44, `tick buttons are at least 44 px tall (${tickBox?.height})`);
ok(await page.locator('.set-row.cur').count() === 1 && await bench.locator('.set-row').first().evaluate((n) => n.classList.contains('cur')), 'the set you are on is marked in the open exercise');
await bench.locator('[data-tick]').nth(2).click();
ok(await bench.locator('.set-row').nth(2).evaluate((n) => n.classList.contains('done')), 'tick with empty fields uses the hint');
ok(await bench.locator('.set-row').nth(2).locator('.pr').count() === 1, 'beating 92.5 lights a PR');
ok(await page.locator('#rest').isVisible() && await page.locator('#rest.up').count() === 1, 'rest timer starts after a set');
await bench.locator('.set-row').nth(3).locator('[data-f="w"]').fill('97.5');
await bench.locator('.set-row').nth(3).locator('[data-f="r"]').fill('8');
await bench.locator('.set-row').nth(3).locator('[data-tick]').click();
const vol = await page.textContent('#a-vol');
ok(vol === '1,540 kg', `volume counts ticked sets (${vol})`);
// Tapping a closed card opens it: the press holds at 40.
await page.locator('.ex').nth(1).locator('[data-expand]').click();
ok((await page.locator('.ex').nth(1).locator('.goal').textContent()) === '40 kg' && await page.locator('.ex').nth(1).locator('.goal.up').count() === 0 && await page.locator('.ex.open').count() === 1, 'press opens on a tap and holds at 40');
const plank = page.locator('.ex').nth(3);
await plank.locator('[data-expand]').click();
await plank.locator('[data-f="t"]').fill('130');
await plank.locator('[data-f="t"]').blur();
await plank.locator('[data-tick]').click();
ok(await plank.locator('[data-f="t"]').inputValue() === '1:30', 'time "130" reads 1:30');
await page.evaluate(() => scrollTo(0, 0));
await page.screenshot({ path: out + '2-active.png' });
await page.screenshot({ path: out + '2b-active-full.png', fullPage: true });

// Picker: own list first, the database once you search
await page.click('[data-addex]');
await page.waitForSelector('.pick-row');
await page.fill('[data-q]', 'side laying leg raises');
await page.waitForTimeout(200);
ok((await page.locator('.pick-row').first().textContent()).includes('Side Lying Leg Raise'), '"side laying leg raises" finds Side Lying Leg Raise');
await page.locator('.pick-peek').first().click();
await page.waitForSelector('.peek-body .steps li');
ok(await page.locator('.peek-body .steps li').count() === 4 && await page.locator('.peek-body .flip').count() === 0, 'it has its own steps and no wrong photo');
await page.waitForTimeout(300);
await page.screenshot({ path: out + '3a-side-lying.png' });
await page.click('.peek-go [data-no]');
await page.waitForTimeout(300);
await page.fill('[data-q]', 'winged scapula');
await page.waitForTimeout(200);
const scap = await page.locator('.pick-row b').allTextContents();
ok(scap.length === 8 && scap.includes('Push-Up Plus') && scap.includes('Dumbbell Scaption'), `"winged scapula" finds the 8 exercises (${scap.join(', ')})`);
// Legs holds every leg muscle; its muscles show in a row under it
await page.fill('[data-q]', '');
await page.click('[data-m="Legs"]');
await page.waitForTimeout(200);
const legM = (await page.locator('.pick-row small').allTextContents()).map((t) => t.split(' ·')[0]);
ok(legM.length > 10 && legM.every((m) => ['Quads', 'Hamstrings', 'Glutes', 'Calves'].includes(m)) && new Set(legM).size >= 3, `Legs lists every leg muscle (${[...new Set(legM)].join(', ')})`);
ok(await page.locator('.chips.sub [data-m]').count() === 5, 'Legs shows All legs + its 4 muscles below');
ok((await page.locator('.pick-sec').first().textContent()) === 'Good picks' && (await page.locator('.pick-row b').first().textContent()) === 'Squat (Barbell)', 'Legs starts with Good picks, Squat first');
await page.screenshot({ path: out + '3d-legs.png' });
await page.click('[data-m="Hamstrings"]');
await page.waitForTimeout(200);
const ham = (await page.locator('.pick-row small').allTextContents()).map((t) => t.split(' ·')[0]);
ok(ham.length > 3 && ham.every((m) => m === 'Hamstrings') && await page.locator('[data-m="Legs"].on').count() === 1, 'Hamstrings narrows it, Legs stays lit');
await page.click('[data-m="Arms"]');
await page.waitForTimeout(200);
const arm = new Set((await page.locator('.pick-row small').allTextContents()).map((t) => t.split(' ·')[0]));
ok(arm.has('Biceps') && arm.has('Triceps') && arm.size === 2, 'Arms is biceps and triceps');
await page.click('[data-m="Chest"]');
ok(await page.locator('.chips.sub').count() === 0, 'Chest has no row below');
await page.fill('[data-q]', 'pulldown');
await page.waitForTimeout(200);
ok(await page.locator('[data-m=""].on').count() === 1 && await page.locator('.pick-row').count() > 1, 'typing a search drops the Chest filter and searches everything');
await page.waitForTimeout(200);
ok(await page.locator('.pick-sec').count() === 1, 'search shows More exercises from the database');
await page.screenshot({ path: out + '3-picker.png' });
await page.fill('[data-q]', 'lateral');
// Look before adding: the photo opens photos + steps, Add from there selects it
await page.locator('.pick-peek').first().click();
await page.waitForSelector('.peek-body .steps li');
await page.waitForTimeout(400);
ok(await page.locator('.peek-body .flip img').count() >= 1, 'preview shows the exercise photos');
await page.screenshot({ path: out + '3b-peek.png' });
await page.click('.peek-go [data-yes]');
await page.waitForTimeout(300);
ok(await page.locator('.pick-row.on').count() === 1, 'Add in the preview selects the exercise');
await page.locator('.pick-peek').first().click();
await page.waitForSelector('.peek-body .steps li');
await page.waitForTimeout(300);
await swipe(page, '.peek-body .steps', 260);
ok(await page.locator('.sheet-wrap').count() === 1, 'swiping down closes the preview, the picker stays');
await swipe(page, '.pick-list', -200);
ok(await page.locator('.sheet-wrap').count() === 1, 'swiping up in the list does not close the picker');
await page.click('[data-go]');
await page.waitForTimeout(300);
ok(await page.locator('.ex').count() === 5, 'picker adds an exercise');
await page.click('[data-addex]');
await page.waitForSelector('.pick-row');
await page.waitForTimeout(300);
await swipe(page, '.pick-list', 260);
ok(await page.locator('.sheet-wrap').count() === 0, 'swiping down on the list closes the picker');

// Swipe a set left to delete it, then Undo
const lat = page.locator('.ex').nth(4);
await lat.locator('[data-addset]').click();
const latSets = await lat.locator('.set-row').count();
await dragBy(page, lat.locator('.set-row').first().locator('.set-no'), -260, 0);
ok(await lat.locator('.set-row').count() === latSets - 1, 'swiping a set left deletes it');
ok(await page.locator('.sheet-wrap').count() === 0, 'the swipe does not open the set menu');
await page.screenshot({ path: out + '3c-set-deleted.png' });
await page.click('.toast-undo');
await page.waitForTimeout(200);
ok(await lat.locator('.set-row').count() === latSets, 'Undo brings the set back');
await dragBy(page, lat.locator('.set-row').first().locator('.set-no'), -40, 0);
ok(await lat.locator('.set-row').count() === latSets, 'a short swipe springs back');
// Ticking moves the blue edge on to the next set; unticking brings it back.
await lat.locator('.set-row').first().locator('[data-f="w"]').fill('50');
await lat.locator('.set-row').first().locator('[data-f="r"]').fill('10');
await lat.locator('.set-row').first().locator('[data-tick]').click();
ok(await lat.locator('.set-row').nth(1).evaluate((n) => n.classList.contains('cur')) && await lat.locator('.set-row.done').count() === 1, 'ticking a set makes the next one the set you are on');
await lat.locator('.set-row').first().locator('[data-tick]').click();
ok(await lat.locator('.set-row').first().evaluate((n) => n.classList.contains('cur') && !n.classList.contains('done')), 'unticking it makes it the set you are on again');
// The ⋯ menu belongs to the open exercise.
await page.locator('.ex.open [data-exmenu]').click();
ok(await page.locator('.sheet .menu button', { hasText: 'Reorder exercises' }).count() === 1, 'workout menu offers Reorder exercises');
// Sheets close with the round close in their head (the kit), not a Cancel row.
ok(await page.locator('.sheet .sheet-head [data-x]').count() === 1 && await page.locator('.sheet [data-cancel]').count() === 0, 'the menu has one round close in its head');
await page.locator('.sheet [data-x]').click();
await page.waitForTimeout(300);

// Minimise, resume, reload
await page.click('[data-min]');
await page.waitForSelector('#resume:not([hidden])');
await page.click('#resume');
await page.waitForSelector('.ex');
await page.reload();
await page.waitForSelector('.ex');
ok(await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')).active.exercises.flatMap((x) => x.sets).filter((s) => s.done).length) === 3 && (await page.textContent('#a-vol')) === '1,540 kg', 'reload keeps ticked sets');

// Finish, from a few screens deep: minimise, open a past workout in History, come back through the
// resume bar. The history steps back to the summary used to pop the summary too and land on Today.
await page.click('[data-min]');
await page.click('[data-tab="history"]');
await page.locator('.card.wk').first().click();
await page.waitForSelector('[data-wmenu]');
await page.click('#resume');
await page.waitForSelector('.ex');
await page.click('[data-finish]');
await page.click('[data-yes]');
await page.waitForSelector('.summary');
await page.waitForTimeout(700);
ok(await page.locator('.summary').count() === 1 && await page.locator('#tabs').isHidden(), 'finishing from deep in History stays on the summary');
ok((await page.locator('.prs').textContent().catch(() => '')).includes('Bench Press'), 'summary shows a bench record');
const nt = (await page.locator('.nt').textContent().catch(() => '')).replace(/\s+/g, ' ');
ok(nt.includes('97.5 → 100 kg'), `next time: bench 97.5 → 100 kg (${nt.trim()})`);
ok((await page.locator('.upnext').textContent()).includes('Pull'), 'summary says Pull is next');
await page.waitForTimeout(400);
await page.screenshot({ path: out + '4-summary.png' });
await page.screenshot({ path: out + '4b-summary-full.png', fullPage: true });
await page.waitForTimeout(3500);
const last = sent[sent.length - 1];
ok(last && last.url.endsWith('/api/lift/abcdefgh23456789'), 'finishing sends to paul-hub with the code from the link');
ok(last && last.body.summary.workouts.length === 7 && last.body.summary.workouts[0].name === 'Push' && last.body.summary.workouts[0].prs >= 1, 'the summary has the new workout and its records');
ok(last && last.body.summary.next.name === 'Pull' && last.body.backup.workouts.length === 7 && !('hub' in last.body.backup.settings), 'next up is Pull; the backup has every workout and not the code');
ok(!page.url().includes('c='), 'the code is taken out of the address bar');
await page.click('[data-done]');
await page.waitForSelector('.next-name');
ok((await page.textContent('.next-name')) === 'Pull', 'Today moves on to Pull');
ok(await page.locator('#resume').isHidden(), 'no resume bar after finishing');

// Routines, editor
await page.click('[data-tab="routines"]');
await page.waitForSelector('.routine');
ok(await page.locator('.routine .badge').count() === 1, 'one routine marked Next');
await page.screenshot({ path: out + '5-routines.png' });
await page.locator('.routine').nth(1).locator('[data-rmenu]').click();
await page.locator('.sheet .menu button', { hasText: 'Edit routine' }).click();
await page.waitForSelector('[data-range]');
ok(await page.locator('[data-range]').first().inputValue() === '8-10', 'editor shows the rep range');
await page.waitForTimeout(800);
await page.screenshot({ path: out + '6-editor.png' });
// Reorder: hold the first exercise and drag it one place down
const names = () => page.locator('.r-item .r-name b').allTextContents();
const before = await names();
await page.locator('[data-reorder]').first().click();
await page.waitForSelector('.ro-row');
await page.waitForTimeout(350);
const step = await page.locator('.ro-row').nth(1).evaluate((n) => n.getBoundingClientRect().top - n.previousElementSibling.getBoundingClientRect().top);
await dragBy(page, page.locator('.ro-row').first(), 0, step * 1.2);
await page.screenshot({ path: out + '6b-reorder.png' });
await page.click('.sheet [data-done]');
await page.waitForTimeout(300);
const after = await names();
ok(after[0] === before[1] && after[1] === before[0], `dragging reorders the routine (${after.slice(0, 2).join(', ')})`);
await page.click('[data-cancel]');

// History
await page.click('[data-tab="history"]');
await page.waitForSelector('.wk');
ok(await page.locator('.wk').count() === 7, 'history lists 7 workouts');
await page.screenshot({ path: out + '7-history.png' });

// Exercise: summary chart, then how-to with photos and steps
await page.click('[data-tab="profile"]');
await page.click('[data-exlib]');
await page.fill('[data-exq]', 'bench barbell');
await page.locator('[data-open="bench-bb"]').click();
await page.waitForSelector('.chart svg');
const box = await page.locator('.chart svg').boundingBox();
await page.mouse.move(box.x + box.width - 20, box.y + 60);
await page.waitForTimeout(100);
ok(await page.locator('.chart .tip').isVisible(), 'chart tooltip shows');
await page.screenshot({ path: out + '8-exercise.png' });
await page.click('[data-xtab="how"]');
await page.waitForSelector('.steps li');
ok(await page.locator('.steps li').count() >= 3, 'how-to lists steps');
ok((await page.locator('a', { hasText: 'Watch on YouTube' }).getAttribute('href')).includes('youtube.com/results'), 'YouTube button links to a search');
await page.waitForTimeout(1200);
await page.screenshot({ path: out + '9-howto.png' });
await page.goBack();
await page.goBack();

// Hevy import: two Upper days become a routine
const csv = ['"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"'];
for (const [d, w] of [[3, 60], [10, 62.5]]) {
  const day = new Date(now - d * DAY);
  const s = `${day.getDate()} ${day.toLocaleString('en-GB', { month: 'short' })} ${day.getFullYear()}, 07:30`;
  const e = `${day.getDate()} ${day.toLocaleString('en-GB', { month: 'short' })} ${day.getFullYear()}, 08:25`;
  csv.push(`"Upper","${s}","${e}","","Bench Press (Barbell)",,"",0,"normal",${w},10,,,`);
  csv.push(`"Upper","${s}","${e}","","Bench Press (Barbell)",,"",1,"normal",${w},9,,,`);
  csv.push(`"Upper","${s}","${e}","","Cable Pec Fly",,"",0,"normal",20,12,,,`);
}
writeFileSync('screenshots/hevy-test.csv', csv.join('\n'));
await page.waitForSelector('[data-hevyfile]', { state: 'attached' });
await page.setInputFiles('[data-hevyfile]', 'screenshots/hevy-test.csv');
await page.waitForSelector('.sheet [data-yes]');
const msg = await page.locator('.sheet-text').textContent();
ok(msg.includes('1 matched to Lift') && msg.includes('1 added as your own'), `import matches names (${msg})`);
await page.waitForTimeout(300);
await page.screenshot({ path: out + '10-hevy.png' });
await page.click('.sheet [data-yes]');
await page.waitForSelector('.sheet-title >> text=Make these your rotation?');
await page.waitForTimeout(300);
await page.screenshot({ path: out + '11-hevy-rotation.png' });
await page.click('.sheet [data-yes]');
await page.waitForSelector('.next-name');
const r = await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')).routines.map((x) => x.name));
ok(r.join(',') === 'Push,Pull,Upper', `Upper added to the rotation (${r})`);
await page.click('[data-tab="history"]');
ok(await page.locator('.wk').count() === 9, 'history has the 2 imported workouts');

// Two routines in one session: Pull, then add Upper; the rotation skips past both
await page.click('[data-tab="today"]');
await page.waitForSelector('.next-name');
ok((await page.textContent('.next-name')) === 'Pull', 'Pull is next before the double session');
await page.click('[data-startnext]');
await page.waitForSelector('.ex');
await page.click('[data-addroutine]');
await page.waitForSelector('.sheet .menu button');
const offered = (await page.locator('.sheet .menu button').allTextContents()).map((t) => t.split(' ·')[0]);
ok(offered.join(',') === 'Upper,Push', `Add a routine offers the rest in rotation order (${offered})`);
await page.locator('.sheet .menu button', { hasText: 'Upper' }).click();
await page.waitForTimeout(400);
ok(await page.inputValue('[data-wkname]') === 'Pull + Upper' && await page.locator('.ex').count() === 5, 'Upper joins: named Pull + Upper, 3 + 2 exercises');
await page.locator('.ex').nth(3).scrollIntoViewIfNeeded();
await page.screenshot({ path: out + '13-double.png' });
const ub = page.locator('.ex').nth(3);
await ub.locator('[data-expand]').click();
await ub.locator('.set-row').first().locator('[data-f="w"]').fill('60');
await ub.locator('.set-row').first().locator('[data-f="r"]').fill('10');
await ub.locator('.set-row').first().locator('[data-tick]').click();
await page.click('[data-finish]');
await page.click('[data-yes]');
await page.waitForSelector('.summary');
ok((await page.locator('.upnext').textContent()).includes('Push'), 'after Pull + Upper the summary says Push is next');
await page.click('[data-done]');
await page.waitForSelector('.next-name');
ok((await page.textContent('.next-name')) === 'Push' && await page.locator('.link-chip.last').count() === 2, 'Today: Push next, Pull and Upper both ticked');
await page.screenshot({ path: out + '14-today-after-double.png' });

// Find exercises: little-worked muscles with good picks, Add puts one in a routine, Ask Claude
await page.click('[data-tab="routines"]');
await page.click('.pad > [data-find]');
await page.waitForSelector('.mbars');
const lowM = await page.locator('.mbar.low span').allTextContents();
ok(lowM.includes('Quads') && lowM.includes('Hamstrings') && !lowM.includes('Chest'), `legs show as little work, chest does not (${lowM.join(', ')})`);
ok(await page.locator('.pick-sec', { hasText: 'Quads' }).count() === 1, 'Worth adding lists Quads');
await page.locator('[data-add="squat-bb"]').click();
await page.locator('.sheet .menu button', { hasText: 'Pull' }).click();
await page.waitForTimeout(300);
ok(await page.locator('[data-add="squat-bb"]').count() === 0 && await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')).routines.find((r) => r.name === 'Pull').items.some((it) => it.exId === 'squat-bb' && it.lo === 8)), 'Add puts Squat in Pull with an 8–12 range');
await page.fill('[data-askq]', 'what is good for hamstrings?');
await page.click('[data-askgo]');
await page.waitForSelector('.ask-answer');
const asked = sent.find((x) => x.url.endsWith('/ask'));
ok(asked && asked.body.question === 'what is good for hamstrings?' && asked.body.library.includes('Squat (Barbell)') && asked.body.routines.length === 3, 'Ask sends the question, the library and the routines');
ok(await page.locator('[data-askout] [data-add="rdl-bb"]').count() === 1 && await page.locator('[data-askout] [data-search="Nordic Hamstring Curl"]').count() === 1, 'answer: RDL matched with Add, Nordic curl offered as a search');
await page.waitForTimeout(800);
await page.screenshot({ path: out + '15-find.png' });
await page.screenshot({ path: out + '15b-find-full.png', fullPage: true });
await page.locator('[data-askout] [data-open="rdl-bb"]').click();
await page.waitForSelector('[data-toroutine]');
ok(true, 'an answer opens the exercise page, with Add to a routine');
await page.goBack();
await page.goBack();


// Ask for a home routine: it comes back as an extra, outside the rotation
await page.click('[data-tab="routines"]');
await page.click('.pad > [data-find]');
await page.fill('[data-askq]', 'ab routine at home');
await page.click('[data-askgo]');
await page.waitForSelector('.x-claude');
const askedHome = sent.filter((x) => x.url.endsWith('/ask')).pop();
ok(askedHome.body.more.includes('Dead Bug') && !askedHome.body.more.includes('Plank'), 'Ask sends no-gym names Lift has only in More');
ok((await page.textContent('.x-claude')).includes('3 × 40 s') && (await page.textContent('.x-claude')).includes('new to Lift'), 'routine card: holds in seconds, a new exercise marked');
await page.screenshot({ path: out + '16-ask-routine.png' });
// Extras can be switched off (OFF in app.js): then the card has Start now only, and the routine is
// still kept in extras, out of sight.
const extrasOn = (await page.locator('[data-xkeep]').count()) > 0;
if (extrasOn) await page.click('[data-xkeep]');
else {
  ok(!(await page.locator('.x-claude .badge').count()), 'extras off: no Save to extras, no Extra badge');
  await page.click('[data-xgo]');
  await page.waitForSelector('.ex-meta');
}
const ex = await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')));
const home = ex.extras[0];
ok(ex.extras.length === 1 && ex.routines.length === 3 && home.items.length === 3 && home.items[1].exId === 'plank' && home.items[1].target === '40 s' && home.items[0].target === '10–12 reps'
  && ex.custom.some((c) => c.name === 'Hollow Body Hold' && c.kind === 't'), 'Ask routine kept: three items, rotation untouched, Hollow Body Hold made');
if (extrasOn) {
  await page.click('[data-xkeep]').catch(() => {});
  ok((await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')).extras.length)) === 1, 'saved once');
  await page.goBack();
  await page.waitForSelector('[data-xid]');
  await page.screenshot({ path: out + '17-extras.png', fullPage: true });
  await page.click('[data-xid] [data-xstart]');
  await page.waitForSelector('.ex-meta');
}
const act = await page.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')).active);
ok(act.name === 'Home abs' && act.extraId === home.id && !act.routineId, 'Start runs the extra with no routine');
ok((await page.locator('.ex-meta', { hasText: '× 40 s' }).count()) >= 1, 'workout shows the hold time');
await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('lift.v1')); d.active = null; localStorage.setItem('lift.v1', JSON.stringify(d)); });
await page.reload();
await page.waitForSelector('.next-name');
ok((await page.textContent('.next-name')) === 'Push', 'rotation still has Push next (the extra did not move it)');
if (!extrasOn) {
  await page.click('[data-pick]');
  await page.waitForTimeout(400);
  ok(!(await page.getByText('Start Home abs').count()), 'extras off: Do another routine lists the rotation only');
  await page.reload();
  await page.waitForSelector('.next-name');
  await page.click('[data-tab="routines"]');
  ok(!(await page.locator('[data-xid]').count()), 'extras off: Routines has no Extras section');
}
if (process.env.DEBUG) console.log(JSON.stringify(home), ex.routines.length, JSON.stringify(ex.custom));

await page.click('[data-tab="profile"]');
await page.waitForSelector('[data-bars] svg');
await page.screenshot({ path: out + '12-profile.png' });
// Features switched off in app.js (const OFF) must not show.
if (/const OFF = new Set\(\[[^\]]*'hr'/.test(readFileSync(new URL('../app/app.js', import.meta.url), 'utf8'))) ok(!(await page.locator('[data-hron]').count()), 'heart rate off: Profile has no Heart rate settings');
// Views: the Profile tab just tapped is counted, under names only.
const views = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('lift.views') || '{}')).pop() || {});
ok(views.profile >= 1 && Object.keys(views).every((k) => /^[a-z0-9][a-z0-9:._-]{0,39}$/.test(k)), 'views: the Profile tab is counted, names only: ' + Object.keys(views).join(' '));
ok(!beacons.length, 'views: no beacon reached a network route');
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
ok(!overflow, 'no sideways scroll');
ok(!errors.length, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
