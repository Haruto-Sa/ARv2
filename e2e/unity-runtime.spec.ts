import { test, expect, type Page } from '@playwright/test';

async function openExperience(page: Page) {
  await page.goto('/unity/');
  await page.locator('[data-guide-next]').click();
  await page.locator('[data-guide-next]').click();
  await page.locator('#start-experience').click();
  await expect(page.locator('#controls')).toBeVisible({ timeout: 90_000 });
}

test('@webgl real shipped Unity build initializes in Chromium', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openExperience(page);
  await expect(page.locator('#unity-loading')).toBeHidden();
  await expect(page.locator('#readout')).toBeVisible();
  await expect(page.locator('#start')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('@webgl placement in the shipped Unity build locks when started', async ({ page }) => {
  // Opt in to reproduce the missing placement receiver in the existing public build.
  test.skip(process.env.VERIFY_UNITY_PLACEMENT !== '1', 'Known upstream failure. See the terrain fieldwork change record.');
  test.setTimeout(120_000);
  await openExperience(page);
  await page.locator('#unity-settings summary').click();
  await page.locator('#place-default').click();
  await page.locator('#start').click();
  await expect(page.locator('#place-default')).toBeDisabled({ timeout: 15_000 });
});
