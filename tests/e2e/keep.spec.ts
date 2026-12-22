import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

type Snap = { state: string; layers: number; correctEdge: string; word: string | null; mode: string | null };
const snap = (page: Page) => page.evaluate(() => window.__squish!.snapshot() as unknown as Snap);
const until = (page: Page, pred: (s: Snap) => boolean, message: string) =>
  expect.poll(async () => pred(await snap(page)), { message, timeout: 60_000, intervals: [100] }).toBe(true);

async function home(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`/?e2e${query}`);
  await page.waitForFunction(() => window.__squish?.snapshot().state === 'home');
  return errors;
}
async function words(page: Page) {
  await page.click('.tabbtn[data-tab="practice"]');
  await page.click('[data-mode="words"]');
  await until(page, s => s.state === 'live', 'the first bubble');
}

/* ---------- nothing carries on after a mode is left ---------- */

test('leaving just as a layer pops leaves no question behind on the home screen', async ({ page }) => {
  const errors = await home(page);
  await words(page);
  const s = await snap(page);
  await page.click(`.ans[data-edge="${s.correctEdge}"]`);
  await until(page, x => x.state === 'between', 'the layer to pop');
  await page.evaluate(() => window.__squish!.home());
  await page.waitForTimeout(1000);
  expect((await snap(page)).state).toBe('home');
  await expect(page.locator('.ans.off')).toHaveCount(4);
  // and the next game starts as it should
  await page.click('[data-mode="words"]');
  await until(page, x => x.state === 'live' && x.layers === 3, 'a new bubble');
  expect(errors).toEqual([]);
});

test('Escape twice on the slip goes home, and no bubble follows', async ({ page }) => {
  await home(page);
  await words(page);
  for (let left = 3; left > 0; left--) {
    await until(page, s => s.state === 'live' && s.layers === left, `layer ${left}`);
    await page.click(`.ans[data-edge="${(await snap(page)).correctEdge}"]`);
  }
  await until(page, s => s.state === 'note', 'the slip');
  await page.evaluate(() => { for (let i = 0; i < 2; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  const { word } = await snap(page);
  await page.waitForTimeout(1000);
  const s = await snap(page);
  expect(s.state).toBe('home');
  expect(s.word).toBe(word);
});

test('the arrow keys work as soon as a game starts', async ({ page }) => {
  await home(page);
  await words(page);
  await expect(page.locator('#stage')).toBeFocused();
  // the heading a screen reader announces doesn't give the answer away
  await expect(page.locator('#title')).toHaveText('Squish: Words');
  const arrow = { top: 'ArrowUp', right: 'ArrowRight', bottom: 'ArrowDown', left: 'ArrowLeft' }[(await snap(page)).correctEdge]!;
  await page.keyboard.down(arrow);
  await until(page, s => s.layers === 2, 'the layer to pop');
  await page.keyboard.up(arrow);
});

test('leaving a story puts the page title back', async ({ page }) => {
  await home(page);
  const title = await page.title();
  await page.evaluate(() => window.__squish!.finishLessons(30));
  await page.click('.tabbtn[data-tab="read"]');
  await page.locator('.scard:enabled').first().click();
  await expect.poll(() => page.title()).not.toBe(title);
  await page.click('#homeBtn');
  await expect.poll(() => page.title()).toBe(title);
});

/* ---------- progress ---------- */

/** The saved-progress pages: without ?e2e, in this test's own empty browser profile. */
async function real(page: Page) { await page.goto('/'); await expect(page.locator('#tabbar')).toBeVisible(); }
const openYou = async (page: Page) => {
  await page.click('.tabbtn[data-tab="you"]');
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('#tab-you details').forEach(d => { d.open = true; }));
};

test('settings last, and a backup brings them to another browser', async ({ page, browser }) => {
  await real(page);
  await openYou(page);
  await page.click('#sound');
  await page.click('#slowToggle');
  await page.click('[data-new="15"]');
  await page.waitForTimeout(300);
  await page.reload();
  await openYou(page);
  await expect(page.locator('#sound')).toHaveText('Sound off');
  await expect(page.locator('#slowToggle')).toHaveText('Slow voice on');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#backupSave')]);
  expect(file.suggestedFilename()).toMatch(/^squish-backup-\d{4}-\d\d-\d\d\.json$/);
  const path = await file.path();
  expect(JSON.parse(readFileSync(path, 'utf8')).app).toBe('squish');

  const other = await browser.newContext(), page2 = await other.newPage();
  await real(page2);
  await openYou(page2);
  await page2.setInputFiles('#restoreFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nope') });
  await expect(page2.locator('#backupNote')).toHaveText('That file isn’t a Squish backup.');
  await page2.setInputFiles('#restoreFile', path);
  await expect(page2.locator('#backupNote')).toContainText('Restored');
  await expect(page2.locator('#sound')).toHaveText('Sound off');
  await expect(page2.locator('[data-new="15"]')).toHaveAttribute('aria-checked', 'true');
  await other.close();
});

test('another open tab follows along', async ({ page, context }) => {
  await real(page);
  const other = await context.newPage();
  await real(other);
  await openYou(other);
  await openYou(page);
  await other.click('[data-new="20"]');
  await expect(page.locator('[data-new="20"]')).toHaveAttribute('aria-checked', 'true');
});

test('progress that cannot be opened is said, and left alone', async ({ page }) => {
  await real(page);
  const put = (v: unknown) => page.evaluate(v => new Promise<void>((ok, no) => {
    const r = indexedDB.open('squish');
    r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, 'progress'); t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => no(t.error); };
  }), v);
  const get = () => page.evaluate(() => new Promise(ok => {
    const r = indexedDB.open('squish');
    r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('progress'); q.onsuccess = () => { r.result.close(); ok(q.result); }; };
  }));
  await put({ version: 9, precious: true });
  await page.reload();
  await expect(page.locator('#saveNote')).toContainText('newer Squish');
  await openYou(page);
  await page.click('[data-new="5"]');
  await page.waitForTimeout(300);
  expect(await get()).toEqual({ version: 9, precious: true });
});

/* ---------- offline ---------- */

test('opens and plays without a connection once visited', async ({ page, context }) => {
  const errors = await home(page, '&sw');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => { if (!navigator.serviceWorker.controller) return new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r)); return null; }).then(() => null));
  // a file used once is kept, and can be asked for in ranges as Safari does
  const file = `strokes/u${'好'.codePointAt(0)!.toString(16)}.json`;
  expect(await page.evaluate(async f => (await fetch(f)).status, file)).toBe(200);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__squish?.snapshot().state === 'home');
  const part = await page.evaluate(async f => {
    const r = await fetch(f, { headers: { range: 'bytes=2-5' } });
    return { status: r.status, range: r.headers.get('content-range'), length: (await r.text()).length };
  }, file);
  expect(part.status).toBe(206);
  expect(part.length).toBe(4);
  expect(part.range).toMatch(/^bytes 2-5\/\d+$/);
  await words(page);
  expect(errors).toEqual([]);
});
