import { test, expect } from '@playwright/test';

test('@webgl watergate model loads on request and can be inspected without sensor permissions', async ({ page }) => {
  test.setTimeout(90_000);
  let models = 0;
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().endsWith('.glb')) models++; });
  await page.goto('/lab/gate-playback/');
  expect(models).toBe(0);
  await expect(page.getByRole('heading', { name: '船の通り道にもなる水門' })).toBeVisible();
  await expect(page.getByRole('link', { name: /岩手県「美しい県土づくりNEWS」/ })).toHaveAttribute('href', /2102_kendonews.pdf#page=7$/);
  await page.getByRole('button', { name: '3Dモデルを見る' }).click();
  await expect(page.locator('#viewer-controls')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#viewer-status')).toContainText('モデルを表示しました');
  expect(models).toBe(1);
  await page.getByRole('button', { name: '右から見る' }).click();
  await page.getByRole('button', { name: '拡大', exact: true }).click();
  await page.getByRole('button', { name: '視点を戻す' }).click();
  await page.getByRole('button', { name: '動きを再生' }).click();
  await expect(page.locator('#play-model')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '動きを止める' }).click();
  await page.getByLabel('動きの位置', { exact: true }).fill('75');
  await expect(page.locator('#play-model')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#seek-model')).toHaveValue('75');
  await page.getByLabel('動きの位置', { exact: true }).press('Home');
  await expect(page.locator('#seek-model')).toHaveValue('0');
  await expect(page.locator('#model-canvas')).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '視点を戻す' }).click();
  await expect(page.locator('#model-canvas')).toBeInViewport();
  await page.locator('#model-canvas').evaluate(canvas => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
  await expect(page.getByRole('button', { name: 'ページを再読み込み' })).toBeFocused();
  await expect(page.locator('#viewer-controls')).toBeHidden();
  expect(errors).toEqual([]);
});

test('@webgl stalled model request is cancelled and offers retry', async ({ page }) => {
  await page.clock.install();
  await page.route('**/*.glb', () => {});
  await page.goto('/lab/gate-playback/');
  const request = page.waitForRequest('**/*.glb');
  await page.getByRole('button', { name: '3Dモデルを見る' }).click();
  await request;
  await page.clock.fastForward(91000);
  await expect(page.getByRole('button', { name: 'もう一度読み込む' })).toBeFocused();
  await expect(page.locator('#viewer-controls')).toBeHidden();
});

test('@webgl failed model load can be retried', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/*.glb', route => route.abort(), { times: 1 });
  await page.goto('/lab/gate-playback/');
  await page.getByRole('button', { name: '3Dモデルを見る' }).click();
  await expect(page.locator('#viewer-status')).toContainText('表示できませんでした');
  await expect(page.getByRole('button', { name: 'もう一度読み込む' })).toBeEnabled();
  await expect(page.locator('#viewer-controls')).toBeHidden();
  await page.getByRole('button', { name: 'もう一度読み込む' }).click();
  await expect(page.locator('#viewer-controls')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#viewer-status')).toContainText('モデルを表示しました');
});

test('@webgl static viewer stops drawing and redraws for controls, resize and animation', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const state = window as typeof window & { viewerDrawCalls: number };
    state.viewerDrawCalls = 0;
    const original = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      state.viewerDrawCalls++;
      return original.apply(this, args);
    };
  });
  const draws = () => page.evaluate(() => (window as typeof window & { viewerDrawCalls: number }).viewerDrawCalls);
  const expectIdle = async () => {
    // Allow an already requested frame to finish before observing the idle interval.
    await page.waitForTimeout(250);
    const count = await draws();
    expect(count).toBeGreaterThan(0);
    await page.waitForTimeout(350);
    expect(await draws()).toBe(count);
    return count;
  };
  await page.goto('/lab/gate-playback/');
  await page.getByRole('button', { name: '3Dモデルを見る' }).click();
  await expect(page.locator('#viewer-controls')).toBeVisible({ timeout: 60_000 });
  let count = await expectIdle();
  await page.getByRole('button', { name: '右から見る' }).click();
  await expect.poll(draws).toBeGreaterThan(count);
  count = await expectIdle();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(draws).toBeGreaterThan(count);
  count = await expectIdle();
  await page.getByLabel('動きの位置', { exact: true }).fill('50');
  await expect.poll(draws).toBeGreaterThan(count);
  count = await expectIdle();
  await page.getByRole('button', { name: '動きを再生' }).click();
  await expect.poll(draws).toBeGreaterThan(count);
  count = await draws();
  await expect.poll(draws).toBeGreaterThan(count);
  await page.getByRole('button', { name: '動きを止める' }).click();
  await expectIdle();
});

test('@webgl 3Dビューアは音声合成がない端末でも閉門の字幕と終端姿勢まで進む', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'speechSynthesis', { value: undefined }));
  await page.goto('/lab/gate-playback/');
  await page.getByRole('button', { name: '3Dモデルを見る' }).click();
  const start = page.getByRole('button', { name: '閉門訓練を始める（音声付き）' });
  await start.click();
  await expect(page.locator('#viewer-status')).toContainText('災害が発生しました。避難してください。');
  await expect(page.locator('#viewer-status')).toContainText('水門がしまっています。');
  await expect(page.locator('#viewer-status')).toContainText('水門がしまりました。（字幕のみ）', { timeout: 18000 });
  await expect(page.locator('#seek-model')).toHaveValue('100');
  await start.click();
  await page.getByRole('button', { name: '動きを再生' }).click();
  await expect(start).toBeEnabled();
  await expect(page.locator('#viewer-status')).toBeEmpty();
});
