import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const path = JSON.parse(readFileSync('src/content/generated/path.json', 'utf8')) as { units: { lessons: unknown[] }[] };

const LESSON_COUNT = path.units.reduce((n, u) => n + u.lessons.length, 0);
const UNITS_TO_COME = path.units.filter(u => !u.lessons.length).length;

type Snap = { wrong: number; state: string; tab: string; layers: number; correctEdge: string; path: { screen: string; step: string; lesson: string | null } | null };
const snap = (page: Page) => page.evaluate(() => window.__squish!.snapshot() as unknown as Snap);

async function until(page: Page, pred: (s: Snap) => boolean, label: string): Promise<Snap> {
  const end = Date.now() + 60_000;
  for (;;) {
    const s = await snap(page);
    if (pred(s)) return s;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}; last ${JSON.stringify(s)}`);
    await page.waitForTimeout(150);
  }
}

/** Screenshots for looking at by eye: set SHOTS to a folder. */
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

/** Pops bubbles by pulling to the right answer until the drill (or checkpoint) is over. */
async function popAll(page: Page, screen: 'drill' | 'checkpoint'): Promise<number> {
  let pops = 0;
  for (;;) {
    const s = await until(page, x => x.path?.screen !== screen || x.state === 'live', 'a live layer or the end of the drill');
    if (s.path?.screen !== screen) return pops;
    await page.click(`.ans[data-edge="${s.correctEdge}"]`);
    await until(page, x => x.path?.screen !== screen || x.layers < s.layers || x.state !== 'live', 'the layer to pop');
    pops++;
  }
}

test('the path: lesson 1 from its culture note to done, and its words join the reviews', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?e2e');
  await page.waitForFunction(() => !!window.__squish);
  await until(page, s => s.state === 'home', 'home');
  // one layer a bubble keeps the drills short
  await page.click('.tabbtn[data-tab="you"]');
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('#tab-you details').forEach(d => { d.open = true; }));
  await page.click('[data-ask="meaning"]');
  await page.click('[data-ask="pinyin"]');
  await page.click('.tabbtn[data-tab="path"]');

  // the path is the Path tab itself
  await until(page, s => s.state === 'home' && s.tab === 'path', 'the path tab');
  await expect(page.locator('.stop.open')).toHaveCount(1);
  await expect(page.locator('.stop.open [data-lesson="hello-1"]')).toHaveCount(1);
  await expect(page.locator('.stop.locked')).toHaveCount(LESSON_COUNT - 1);
  await expect(page.locator('.punit-later')).toHaveCount(UNITS_TO_COME);
  await shot(page, '1-map');

  await page.click('[data-lesson="hello-1"]');
  // the unit's culture note comes first
  await expect(page.locator('#lStep')).toContainText('Unit 1');
  await expect(page.locator('#lBody')).toContainText('您');
  await shot(page, '2-note');
  await page.click('#lNext');

  // the ten words come in two halves, each met and then popped, with a place to stop after it.
  // eight bubbles in all: 吗 and 呢 are grammar particles, met and used in sentences but not drilled
  let popped = 0;
  for (const half of [0, 1]) {
    for (let i = half * 5 + 1; i <= half * 5 + 5; i++) {
      await expect(page.locator('#lStep')).toHaveText(`Meet · ${i} of 10`);
      await expect(page.locator('.meet-h')).not.toBeEmpty();
      if (i === 3) await shot(page, '3-meet');
      await page.click('#lNext');
    }
    await expect(page.locator('#lStep')).toHaveText('Pop');
    await page.click('#lNext');
    await until(page, s => s.path?.screen === 'drill' && s.state === 'live', 'the drill');
    if (!half) await shot(page, '4-drill');
    popped += await popAll(page, 'drill');
    await expect(page.locator('#lStep')).toHaveText(`Part ${half + 1} of 3 done`);
    if (!half) await shot(page, '4-rest');
    await page.click('#lNext');
  }
  expect(popped).toBe(8);

  // a point of grammar, then the dialogue without its English
  await expect(page.locator('#lStep')).toHaveText('Grammar');
  await expect(page.locator('.gline')).toHaveCount(2);
  await shot(page, '4-grammar');
  await page.click('#lNext');
  await expect(page.locator('#lStep')).toHaveText('In context');
  await expect(page.locator('.dline .den')).toHaveCount(0);
  expect(await page.locator('.dline').count()).toBeGreaterThanOrEqual(6);
  await shot(page, '5-dialogue');
  await page.click('#lNext');
  for (let i = 1; i <= 2; i++) {
    await expect(page.locator('#lStep')).toHaveText(`In context · question ${i} of 2`);
    await expect(page.locator('#lNext')).toBeDisabled();
    // the first is by ear: its words wait until it is answered
    await expect(page.locator('#lBody .dzh')).toBeVisible({ visible: i === 2 });
    if (i === 1) await shot(page, '6-listen');
    await page.locator('.lopt').first().click();
    await expect(page.locator('#lBody .dzh')).toBeVisible();
    await expect(page.locator('.lopt.yes')).toHaveCount(1);
    if (i === 1) await shot(page, '6-question');
    await page.click('#lNext');
  }

  // the dialogue again, now in English too
  await expect(page.locator('#lStep')).toHaveText('In context · in English');
  expect(await page.locator('.dline .den').count()).toBeGreaterThanOrEqual(6);
  await page.click('#lNext');

  // put four sentences in order: tiles carry their place in data-k
  for (let i = 1; i <= 4; i++) {
    await expect(page.locator('#lStep')).toHaveText(`Build · ${i} of 4`);
    await expect(page.locator('#lNext')).toBeDisabled();
    const n = await page.locator('.bpool .btile').count();
    for (let k = 0; k < n; k++) await page.click(`.bpool .btile[data-k="${k}"]`);
    await expect(page.locator('.banswer.right')).toHaveCount(1);
    if (i === 1) await shot(page, '7-build');
    await page.click('#lNext');
  }

  // say two sentences in Chinese: one in pinyin after a miss, one given up on
  await expect(page.locator('#lStep')).toHaveText('Say it · 1 of 2');
  await expect(page.locator('#lNext')).toBeDisabled();
  await page.fill('.say input', 'ni hao');
  await page.keyboard.press('Enter');
  await expect(page.locator('.saysaid')).toContainText('Not quite');
  await expect(page.locator('.sayword')).toHaveCount(4);
  await shot(page, '7-say-miss');
  await page.fill('.say input', 'wo ye hen hao');
  await page.keyboard.press('Enter');
  await expect(page.locator('.say.right')).toHaveCount(1);
  await shot(page, '7-say-right');
  await page.click('#lNext');
  await expect(page.locator('#lStep')).toHaveText('Say it · 2 of 2');
  await page.getByRole('button', { name: 'Show the answer' }).click();
  await expect(page.locator('.say.shown')).toHaveCount(1);
  await page.click('#lNext');

  // the checkpoint: one bubble, a layer per word
  await expect(page.locator('#lStep')).toHaveText('Checkpoint');
  await page.click('#lNext');
  const cp = await until(page, s => s.path?.screen === 'checkpoint' && s.state === 'live', 'the checkpoint');
  expect(cp.layers).toBe(6);
  await shot(page, '8-checkpoint');
  expect(await popAll(page, 'checkpoint')).toBe(6);

  // done: ticked on the map, the next lesson open, and the words in Today's reviews
  await expect(page.locator('#lStep')).toHaveText('Lesson complete');
  await expect(page.locator('.ldone li')).toHaveCount(10);
  await shot(page, '9-done');
  await page.click('#lNext');
  await until(page, s => s.state === 'home' && s.tab === 'path', 'back on the path');
  await expect(page.locator('.stop.done [data-lesson="hello-1"]')).toHaveCount(1);
  await expect(page.locator('.stop.open [data-lesson="hello-2"]')).toHaveCount(1);

  // the Write side lesson: trace the first character along its own stroke centre-lines
  await page.click('[data-write="hello-1"]');
  await expect(page.locator('#lStep')).toHaveText(/^Write · 1 of \d+$/);
  await expect(page.locator('#lNext')).toHaveText('Skip');
  await expect(page.locator('.wstatus')).toHaveText('Now trace it.', { timeout: 30_000 });
  await shot(page, '10-write');
  const strokes = await page.evaluate(async () => {
    const ch = document.querySelector('.lbody h3')!.textContent!.replace('Write ', '');
    const r = await fetch(`strokes/u${ch.codePointAt(0)!.toString(16)}.json`);
    return (await r.json()).medians as number[][][];
  });
  const box = (await page.locator('.strokebox .strokes svg').boundingBox())!;
  // Hanzi Writer's layout: the data's box (0,-124)-(1024,900) scaled into the padded square, y up
  const size = box.width, pad = Math.round(size * 0.06), scale = (size - 2 * pad) / 1024;
  const at = ([x, y]: number[]) => ({ x: box.x + pad + x * scale, y: box.y + size - (pad + 124 * scale) - y * scale });
  for (const median of strokes) {
    const pts = median.map(at);
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const pt of pts.slice(1)) await page.mouse.move(pt.x, pt.y, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(250);
  }
  await expect(page.locator('.wstatus')).toHaveText(/Clean!|Done, with/);
  await expect(page.locator('#lNext')).toHaveText('Next');
  await page.click('#lQuit');
  await until(page, s => s.state === 'home' && s.tab === 'path', 'back on the path');
  await expect(page.locator('#pathIntro')).toContainText(`1 of ${LESSON_COUNT} lessons done`);
  await page.click('.tabbtn[data-tab="you"]');
  await expect(page.locator('#wordStrip .wcard')).toHaveCount(8);
  expect(errors).toEqual([]);
});

test('the path: a lesson goes on from where it was left, or starts again', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?e2e');
  await page.waitForFunction(() => !!window.__squish);
  await until(page, s => s.state === 'home', 'home');
  await page.click('[data-lesson="hello-1"]');
  await page.click('#lNext');                        // past the culture note
  for (let i = 1; i <= 2; i++) await page.click('#lNext');
  await expect(page.locator('#lStep')).toHaveText('Meet · 3 of 10');
  await page.click('#lQuit');
  await until(page, s => s.state === 'home' && s.tab === 'path', 'back on the path');
  await expect(page.locator('.stop.open [data-lesson="hello-1"]')).toContainText('Part 1 of 3');
  await expect(page.locator('#lesson')).toBeHidden();

  // Escape in the middle of the bubbles keeps the ones already popped
  await page.click('[data-lesson="hello-1"]');
  for (let i = 3; i <= 5; i++) { await expect(page.locator('#lStep')).toHaveText(`Meet · ${i} of 10`); await page.click('#lNext'); }
  await expect(page.locator('#lBody')).toContainText('5 bubbles');
  await page.click('#lNext');
  const word = () => page.evaluate(() => (window.__squish!.snapshot() as unknown as { word: string }).word);
  await until(page, s => s.path?.screen === 'drill' && s.state === 'live', 'the drill');
  const first = await word();
  for (let layer = 0; layer < 3; layer++) {
    const s = await until(page, x => x.state === 'live', 'a live layer');
    await page.click(`.ans[data-edge="${s.correctEdge}"]`);
    await until(page, x => x.layers < s.layers || x.state !== 'live', 'the layer to pop');
  }
  await expect.poll(word, { timeout: 30_000 }).not.toBe(first);
  await until(page, s => s.state === 'live', 'the second bubble');
  await page.keyboard.press('Escape');
  await until(page, s => s.state === 'home', 'home');
  await page.click('[data-lesson="hello-1"]');
  await expect(page.locator('#lBody')).toContainText('Pop the rest');
  await expect(page.locator('#lBody')).toContainText('4 bubbles');
  await page.click('#lQuit');
  await until(page, s => s.state === 'home', 'home');

  await page.click('[data-again="hello-1"]');
  await expect(page.locator('#lStep')).toContainText('Unit 1');
  await page.click('#lQuit');
  await until(page, s => s.state === 'home', 'home');
  await expect(page.locator('[data-again="hello-1"]')).toHaveCount(0);
});

test('the path: testing out of a unit finishes the lessons you know', async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto('/?e2e');
  await page.waitForFunction(() => !!window.__squish);
  await until(page, s => s.state === 'home', 'home');
  await page.click('[data-test="hello"]');
  await expect(page.locator('#lBody')).toContainText('Know this already?');
  await shot(page, '11-test');
  await page.click('#lNext');
  // everything right
  const n = await popAll(page, 'checkpoint');
  expect(n).toBeGreaterThan(12);
  await expect(page.locator('#lStep')).toHaveText('Test done');
  await expect(page.locator('.ldone .pass')).toHaveCount(2);
  await shot(page, '12-tested');
  await page.click('#lNext');
  await until(page, s => s.state === 'home' && s.tab === 'path', 'back on the path');
  await expect(page.locator('.stop.done')).toHaveCount(2);
  await expect(page.locator('.stop.open [data-lesson="me-1"]')).toHaveCount(1);
  await expect(page.locator('[data-test="hello"]')).toHaveCount(0);
  // known words are spaced out, not all due again in minutes
  expect(await page.evaluate(() => (window.__squish!.snapshot() as unknown as { due: number }).due)).toBe(0);

  // forgetting everything passes nothing, and records nothing
  await page.click('[data-test="me"]');
  await page.click('#lNext');
  for (;;) {
    const s = await until(page, x => x.path?.screen !== 'checkpoint' || x.state === 'live', 'a layer or the result');
    if (s.path?.screen !== 'checkpoint') break;
    const wrong = ['top', 'right', 'bottom', 'left'].find(e => e !== s.correctEdge)!;
    await page.click(`.ans[data-edge="${wrong}"]`);
    await until(page, x => x.wrong > 0, 'the miss');
    // pulls are ignored for a moment after a miss, longer on slow frames: try until one takes
    for (;;) {
      await page.click(`.ans[data-edge="${s.correctEdge}"]`);
      await page.waitForTimeout(1500);
      const x = await snap(page);
      if (x.path?.screen !== 'checkpoint' || x.layers < s.layers || x.state !== 'live') break;
    }
  }
  await expect(page.locator('#lBody')).toContainText('Not yet');
  await expect(page.locator('.ldone .pass')).toHaveCount(0);
  await page.click('#lNext');
  await until(page, s => s.state === 'home', 'home');
  await expect(page.locator('.stop.done')).toHaveCount(2);
});

test('the path: sounds and tones, from start to finish', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?e2e');
  await page.waitForFunction(() => !!window.__squish);
  await until(page, s => s.state === 'home', 'home');
  await expect(page.locator('[data-sounds]')).toContainText('Start here');
  await shot(page, '13-sounds-card');
  await page.click('[data-sounds]');
  let asked = 0, seen = 0;
  for (; await page.locator('#lNext').textContent() !== 'Back to the path'; seen++) {
    expect(seen).toBeLessThan(30);
    // nothing sticks out sideways on a phone
    expect(await page.evaluate(() => { const c = document.getElementById('lcard')!; return c.scrollWidth - c.clientWidth; })).toBeLessThanOrEqual(0);
    await shot(page, `13-sounds-${seen}`);
    if (await page.locator('.lopt.ear').count()) {
      await expect(page.locator('#lNext')).toBeDisabled();
      await page.locator(asked++ % 2 ? '.lopt.ear:not([data-right])' : '.lopt.ear[data-right]').first().click();
      await expect(page.locator('.lopt.yes')).toHaveCount(1);
    }
    await page.click('#lNext');
    await page.waitForTimeout(300);
  }
  expect(asked).toBe(10);
  await page.click('#lNext');
  await until(page, s => s.state === 'home', 'home');
  await expect(page.locator('[data-sounds]')).toContainText('Done');
  // it is not one of the lessons
  await expect(page.locator('#pathIntro')).toContainText('0 of ');
  expect(errors).toEqual([]);
});
