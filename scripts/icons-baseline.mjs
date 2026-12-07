// Screenshot baselines for this app's icon-heavy screens (Kit v2 icons). Compares each screen with
// test/icons-baseline/<name>.png and fails on a visible change; --update writes new baselines.
//   node scripts/icons-baseline.mjs            compare
//   node scripts/icons-baseline.mjs --update   accept the current look as the baseline
// Deterministic: fixed clock, mocked data, fonts loaded, animations finished. 390x844 at DPR 3.
// Needs `npm run serve` on PORT (default 8093), as scripts/check.mjs does. Lift's data is made up here
// (a Push/Pull rotation, eight weeks back from a fixed Monday 18:00); exercise photos are one grey
// stand-in image and paul-hub is never reached (no code in the link, and its routes answered here).
import { createRequire } from 'node:module';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'package.json'));
const tryReq = (m) => { for (const p of [ROOT, resolve(ROOT, '../morning'), resolve(ROOT, '../kitchen'), resolve(ROOT, '../todo')]) { try { return createRequire(resolve(p, 'package.json'))(m); } catch {} } throw new Error('cannot find ' + m); };
const { chromium } = tryReq('playwright');
const { PNG } = tryReq('pngjs');
const UPDATE = process.argv.includes('--update');
const DIR = resolve(ROOT, 'test/icons-baseline');
mkdirSync(resolve(DIR, '_diff'), { recursive: true });

// A pixel counts as changed when a channel moves more than 24/255; a screen fails past 0.1 %.
const THRESH = 24, MAX = 0.001;
function compare(name, buf) {
  const file = resolve(DIR, name + '.png');
  if (UPDATE || !existsSync(file)) { writeFileSync(file, buf); return { name, status: UPDATE ? 'updated' : 'new baseline' }; }
  const a = PNG.sync.read(readFileSync(file)), b = PNG.sync.read(buf);
  if (a.width !== b.width || a.height !== b.height) return { name, status: 'FAIL', why: `size ${b.width}x${b.height} vs ${a.width}x${a.height}` };
  const d = new PNG({ width: a.width, height: a.height });
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const diff = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const hit = diff > THRESH; if (hit) n++;
    d.data[i] = hit ? 255 : b.data[i] * 0.3; d.data[i + 1] = hit ? 0 : b.data[i + 1] * 0.3; d.data[i + 2] = hit ? 80 : b.data[i + 2] * 0.3; d.data[i + 3] = 255;
  }
  const share = n / (a.width * a.height);
  if (share > MAX) { writeFileSync(resolve(DIR, '_diff', name + '.png'), PNG.sync.write(d)); return { name, status: 'FAIL', why: `${(share * 100).toFixed(2)} % of pixels changed (diff in test/icons-baseline/_diff/)` }; }
  return { name, status: 'ok', why: n ? `${n} px within tolerance` : '' };
}

// ---- fill in for this app ----
const URL_ = `http://localhost:${process.env.PORT || 8093}/lift/`;
const NOW = Date.parse('2026-12-07T18:00:00+01:00'); // a Monday
const DAY = 86400000;
// Eight weeks back: Push and Pull in turn, Push last, so Pull is next. Bench hit the top of its range
// (going up today), lat pulldown too.
const workouts = [];
for (let i = 8; i >= 1; i--) {
  const start = NOW - i * 3.5 * DAY - 9 * 3600000;
  const k = 8 - i;
  workouts.push(i % 2 === 0
    ? { id: 'pull' + i, name: 'Pull', start, end: start + 52 * 60000, routineId: 'r2', exercises: [
        { exId: 'lat-pulldown', note: '', sets: [{ type: 'n', w: 50 + k * 1.25, r: 10 }, { type: 'n', w: 50 + k * 1.25, r: 10 }, { type: 'n', w: 50 + k * 1.25, r: 10 }] },
        { exId: 'row-bb', note: '', sets: [{ type: 'n', w: 60, r: 8 }, { type: 'n', w: 60, r: 7 }, { type: 'n', w: 60, r: 6 }] },
        { exId: 'face-pull', note: '', sets: [{ type: 'n', w: 20, r: 15 }, { type: 'n', w: 20, r: 14 }] },
      ] }
    : { id: 'push' + i, name: 'Push', start, end: start + 58 * 60000, routineId: 'r1', exercises: [
        { exId: 'bench-bb', note: '', sets: [{ type: 'w', w: 40, r: 10 }, { type: 'n', w: 80 + k * 2.5, r: 8 }, { type: 'n', w: 80 + k * 2.5, r: 8 }, { type: 'n', w: 80 + k * 2.5, r: 8 }] },
        { exId: 'ohp-bb', note: '', sets: [{ type: 'n', w: 40, r: 8 }, { type: 'n', w: 40, r: 8 }] },
        { exId: 'pull-up', note: '', sets: [{ type: 'n', r: 8 + (k % 3) }, { type: 'n', r: 7 }] },
        { exId: 'plank', note: '', sets: [{ type: 'n', t: 60 + k * 5 }] },
      ] });
}
const SEED = JSON.stringify({
  custom: [], workouts, active: null, restFor: {}, settings: { unit: 'kg', rest: 90 }, lastBackup: NOW - 2 * DAY,
  routines: [
    { id: 'r1', name: 'Push', items: [{ exId: 'bench-bb', sets: 3, lo: 6, hi: 8 }, { exId: 'ohp-bb', sets: 2, lo: 8, hi: 10 }, { exId: 'pull-up', sets: 2 }, { exId: 'plank', sets: 1 }] },
    { id: 'r2', name: 'Pull', items: [{ exId: 'lat-pulldown', sets: 3, lo: 8, hi: 10 }, { exId: 'row-bb', sets: 3, lo: 6, hi: 8 }, { exId: 'face-pull', sets: 3, lo: 12, hi: 15 }] },
  ],
  plan: { days: [true, false, true, false, true, true, false], pick: null },
});
// One grey photo for every exercise image (made here, so the run needs no network for photos).
const PHOTO = (() => { const p = new PNG({ width: 8, height: 8 }); for (let i = 0; i < p.data.length; i += 4) p.data.set([118, 124, 132, 255], i); return PNG.sync.write(p); })();

async function open(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: 'dark', hasTouch: true, isMobile: true,
    locale: 'en-GB', timezoneId: 'Europe/Amsterdam', serviceWorkers: 'block' });
  await ctx.addInitScript((s) => {
    localStorage.setItem('lift.v1', s);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: () => true });
  }, SEED);
  await ctx.route('https://cdn.jsdelivr.net/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PHOTO }));
  await ctx.route('https://paul-hub.paul-o-a04.workers.dev/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  await page.goto(URL_);
  await page.waitForSelector('.next-name');
  return page;
}
const tab = async (page, name, sel) => { await page.click(`[data-tab="${name}"]`); await page.waitForSelector(sel); };
// Push, started: bench done (a closed card, "3 sets done"), the press open with one set done, the set
// you are on and a later one, then two closed cards. Every tick state, the rest chip and Add set.
async function workout(page) {
  await page.click('[data-pick]');
  await page.locator('.sheet .menu button', { hasText: 'Push' }).click();
  await page.waitForTimeout(450);
  await page.click('[data-startnext]');
  await page.waitForSelector('.ex.open');
  const bench = page.locator('.ex').first();
  const n = await bench.locator('[data-tick]').count();
  for (let i = 0; i < n; i++) { await bench.locator('[data-tick]').nth(i).click(); await page.waitForTimeout(350); }
  const press = page.locator('.ex').nth(1);
  if (!(await press.evaluate((el) => el.classList.contains('open')))) await press.locator('[data-expand]').click();
  await press.locator('[data-addset]').click();
  await press.locator('[data-tick]').first().click();
  await page.waitForTimeout(500);
  await page.evaluate(() => scrollTo(0, 0));
}
const SCREENS = [
  { name: 'today', go: async (page) => { await page.waitForTimeout(600); } },
  { name: 'active', go: workout },
  { name: 'picker', go: async (page) => { await workout(page); await page.click('[data-addex]'); await page.waitForSelector('.pick-row'); } },
  { name: 'summary', go: async (page) => { await workout(page); await page.click('[data-finish]'); await page.click('[data-yes]'); await page.waitForSelector('.summary'); await page.waitForTimeout(400); } },
  { name: 'routines', go: (page) => tab(page, 'routines', '.routine') },
  { name: 'editor', go: async (page) => {
    await tab(page, 'routines', '.routine');
    await page.locator('.routine').nth(1).locator('[data-rmenu]').click();
    await page.locator('.sheet .menu button', { hasText: 'Edit routine' }).click();
    await page.waitForSelector('[data-range]');
  } },
  { name: 'history', go: (page) => tab(page, 'history', '.wk') },
  { name: 'exercise', go: async (page) => {
    await tab(page, 'profile', '[data-exlib]');
    await page.click('[data-exlib]');
    await page.fill('[data-exq]', 'bench barbell');
    await page.locator('[data-open="bench-bb"]').click();
    await page.waitForSelector('.chart svg');
  } },
];
// ------------------------------

const browser = await chromium.launch();
const results = [];
for (const s of SCREENS) {
  const page = await open(browser);
  await s.go(page);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  results.push(compare(s.name, await page.screenshot({ animations: 'disabled', caret: 'hide' })));
  await page.context().close();
}
await browser.close();
for (const r of results) console.log(`${r.status.padEnd(12)} ${r.name} ${r.why || ''}`);
const bad = results.filter((r) => r.status === 'FAIL').length;
console.log(bad ? `${bad} screen(s) changed` : 'icon screens match their baselines');
process.exit(bad ? 1 : 0);
