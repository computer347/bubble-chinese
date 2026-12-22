import { test, expect, type Page } from '@playwright/test';

/** Relative luminance (0 black … 1 white) of the page's ground and text colours. */
const lum = (page: Page) => page.evaluate(() => {
  const L = (c: string) => {
    const probe = document.createElement('i');
    probe.style.color = c; document.body.append(probe);
    const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    probe.remove();
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const s = getComputedStyle(document.documentElement);
  return { bg: L(s.getPropertyValue('--bg')), ui: L(s.getPropertyValue('--ui')) };
});
/** WCAG contrast ratio between two luminances. */
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

test('light and dark: pale ground with dark text, or deep ground with light text, in both styles', async ({ page }) => {
  await page.goto('/?e2e');
  await page.waitForFunction(() => window.__squish?.snapshot().state === 'home');
  await page.click('.tabbtn[data-tab="you"]');
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('#tab-you details').forEach(d => { d.open = true; }));
  for (const style of ['bubble', 'ink']) {
    await page.click(`[data-style="${style}"]`);
    for (const look of ['dark', 'light']) {
      await page.click(`[data-look="${look}"]`);
      await expect(page.locator('body')).toHaveClass(new RegExp(`look-${look}`));
      // the colours ease across: wait until two readings agree
      let last = '';
      await expect.poll(async () => { const was = last; last = JSON.stringify(await lum(page)); return was === last; }, { intervals: [600, 300] }).toBe(true);
      const { bg, ui } = await lum(page);
      if (look === 'dark') expect(bg).toBeLessThan(ui); else expect(bg).toBeGreaterThan(ui);
      expect(ratio(bg, ui), `${style} ${look}`).toBeGreaterThan(7);
    }
  }
  await page.click('[data-look="auto"]');
  await expect(page.locator('[data-look="auto"]')).toHaveAttribute('aria-checked', 'true');
});

test('Clear: the word rides inside the bubble, and a wrong answer says what it means', async ({ page }) => {
  await page.goto('/?e2e');
  await page.waitForFunction(() => window.__squish?.snapshot().state === 'home');
  await page.click('.tabbtn[data-tab="practice"]');
  await page.click('[data-mode="words"]');
  type S = { state: string; layers: number; correctEdge: string; ball: { x: number; y: number; r: number } };
  const snap = () => page.evaluate(() => window.__squish!.snapshot() as unknown as S);
  await expect.poll(async () => (await snap()).state, { timeout: 30_000 }).toBe('live');
  await page.evaluate(() => document.fonts.ready);
  // the word's middle is the bubble's, and it stays within the rim
  await expect.poll(async () => {
    const { ball } = await snap(), b = (await page.locator('.inword span').boundingBox())!;
    return Math.hypot(b.x + b.width / 2 - ball.x, b.y + b.height / 2 - ball.y) < ball.r * 0.2 && b.width < ball.r * 2;
  }, { timeout: 15_000 }).toBe(true);
  // work through the layers until one asks for a meaning or for characters: those wrong answers have a meaning to tell
  for (let i = 0; i < 3; i++) {
    await expect.poll(async () => (await snap()).state).toBe('live');
    const s = await snap();
    if (!/said/.test((await page.locator('#ask').textContent())!)) {
      const wrong = ['top', 'right', 'bottom', 'left'].find(e => e !== s.correctEdge)!;
      const text = (await page.locator(`.ans[data-edge="${wrong}"]`).textContent())!;
      await page.click(`.ans[data-edge="${wrong}"]`);
      await expect(page.locator('#sayLine')).toContainText(text);
      await expect(page.locator(`.ans[data-edge="${wrong}"]`)).toHaveClass(/tried/);
      return;
    }
    await page.click(`.ans[data-edge="${s.correctEdge}"]`);
    await expect.poll(async () => (await snap()).layers).toBe(s.layers - 1);
  }
  throw new Error('no layer asked for a meaning or characters');
});

test('changing the look keeps the tab bar in the middle of the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/?e2e');
  await page.waitForFunction(() => window.__squish?.snapshot().state === 'home');
  await page.click('.tabbtn[data-tab="you"]');
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('#tab-you details').forEach(d => { d.open = true; }));
  for (const style of ['ink', 'bubble', 'ink']) {
    await page.click(`[data-style="${style}"]`);
    await expect.poll(async () => { const b = (await page.locator('#tabbar, .tabbar').first().boundingBox())!; return Math.abs(b.x + b.width / 2 - 195); }).toBeLessThan(2);
  }
});
