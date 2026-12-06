import { test, expect } from '@playwright/test';
test('six preview routes render without script errors or external requests', async ({ page }) => {
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4173/')) external.push(r.url()); });
  for (const route of ['/', '/our-story/', '/incubator/', '/join-the-beta/', '/partners/', '/your-wildest-dream/']) {
    await page.goto('/#' + route);
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page).toHaveTitle(/GNIST/);
    const current = page.locator('.site-header a[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAttribute('href', '#' + route);
  }
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
test('synthetic registration validates, reviews, finishes and resets', async ({ page }) => {
  await page.goto('/#/join-the-beta/');
  await page.locator('#review-demo').click();
  await expect(page.locator('#form-errors')).toBeVisible();
  await page.locator('input[name="role"][value="creator"]').check();
  await page.locator('#use-example').click();
  await expect(page.locator('#demo-email')).toHaveValue('alex@example.invalid');
  await page.locator('#demo-understand').check();
  await page.locator('#review-demo').click();
  await expect(page.locator('#review-list')).toContainText('Alex Example');
  await page.locator('#finish-demo').click();
  await expect(page.locator('#restart-demo')).toBeVisible();
  await page.locator('#restart-demo').click();
  await expect(page.locator('#demo-email')).toHaveValue('');
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});
test('dream demo requires an example and displays a fictional next step', async ({ page }) => {
  await page.goto('/#/your-wildest-dream/');
  await page.locator('#explore-dream').click();
  await expect(page.locator('#dream-error')).not.toBeEmpty();
  await page.locator('[data-dream="creative"]').click();
  await page.locator('#explore-dream').click();
  await expect(page.locator('#dream-result')).toBeVisible();
  await expect(page.locator('#dream-next')).toContainText('Sketch one short session');
});
