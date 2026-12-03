import { test, expect } from '@playwright/test';

const modelUrl = 'https://my.matterport.com/show/?m=iv6KVjdHh2e';

test('external viewer loads only after starting and can be closed and restarted', async ({ page }) => {
  const requests: string[] = [];
  await page.route('https://my.matterport.com/**', route => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<button>探索を開始する（試験用）</button>' });
  });
  await page.goto('/lab/scan-viewer/');
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(requests).toEqual([]);
  await page.locator('#load-embed').focus();
  await page.keyboard.press('Enter');
  await expect(page.frameLocator('iframe').getByRole('button')).toBeVisible();
  expect(requests).toEqual([modelUrl]);
  await expect(page.locator('#embed-intro')).toBeHidden();
  await page.locator('#close-embed').click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.locator('#load-embed')).toBeFocused();
  await page.locator('#load-embed').click();
  await expect(page.frameLocator('iframe').getByRole('button')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(1);
});

test('blocked embedding keeps external and local alternatives available at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://my.matterport.com/**', route => route.abort());
  await page.goto('/lab/scan-viewer/');
  await page.locator('#load-embed').click();
  const external = page.getByRole('link', { name: 'Matterportを別タブで開く' });
  await expect(external).toBeVisible();
  await expect(external).toHaveAttribute('href', modelUrl);
  await expect(external).toHaveAttribute('target', '_blank');
  await expect(external).toHaveAttribute('rel', /noopener/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: '水門の3Dビューア' }).click();
  await expect(page).toHaveURL(/\/viewer\/$/);
});

test('JavaScript-disabled visitors can still use the external link', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  try {
    await page.goto('/lab/scan-viewer/');
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Matterportを別タブで開く' })).toHaveAttribute('href', modelUrl);
    await expect(page.locator('noscript')).toBeVisible();
  } finally { await context.close(); }
});
