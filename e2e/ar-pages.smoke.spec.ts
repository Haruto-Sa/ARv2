import { test, expect } from '@playwright/test';

/**
 * 各ARページは getUserMedia/位置情報の実機許可が要るため、ここでは「導入画面が
 * エラーなくマウントされるか」だけを軽く検証する。開始ボタンの文言はエンジンごとに
 * 異なる(「ARを開始」「開始する」等、多段階フローもある)ため、文言には依存しない。
 */
const base = process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '';
const arPages = ['/lab/ar/locar', '/lab/ar/arjs', '/lab/ar/deviceorientation', '/lab/ar/marker'];

for (const path of arPages) {
  test(`${path} loads its intro UI with no console errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    const response = await page.goto(base + path);
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole('button').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

const sites = [
  { id: 'heigawa-suimon', name: '閉伊川水門' },
  { id: 'lab-chiiki2', name: '第二地域連携棟（検証用）' },
];

for (const site of sites) {
  test(`比較地図から${site.name}の3方式が同じ地点設定を読む`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
    await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
    await page.goto(`${base}/lab/`);
    await page.getByRole('link', { name: 'ロケーションAR 3方式比較' }).click();
    await page.getByRole('button', { name: site.name, exact: true }).click();
    const links = page.getByRole('region', { name: site.name });

    for (const method of ['locar', 'arjs', 'deviceorientation']) {
      const path = `${base}/lab/ar/${method}/?loc=${site.id}`;
      const response = page.waitForResponse(`**${base}/config/locations/${site.id}.json`);
      await links.locator(`a[href="${path}"]`).click();
      await expect(page).toHaveURL((url) => url.pathname + url.search === path);
      const start = page.getByRole('button', { name: /ARを開始|開始する/ });
      await expect(start).toBeEnabled();
      if (method === 'deviceorientation') await start.click();
      const config = await response;
      expect(config.ok()).toBe(true);
      expect((await config.json()).id).toBe(site.id);
      await page.goBack();
      await expect(links).toBeInViewport();
    }
  });
}

test('@touch 屋内固定は方位拒否から再試行でき、Safari形式の方位で同じ地点を選び直せる', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 35, longitude: 139, accuracy: 25 });
  await page.addInitScript(() => {
    let attempts = 0;
    Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {
      value: async () => ++attempts === 1 ? 'denied' : 'granted',
    });
    setInterval(() => {
      const sample = new Event('deviceorientation');
      Object.assign(sample, { beta: 90, gamma: 0, alpha: 15, absolute: false, webkitCompassHeading: 90 });
      window.dispatchEvent(sample);
    }, 80);
  });
  await page.route('https://tile.openstreetmap.org/**', route => route.abort());
  await page.goto(base + '/lab/compare/');
  const place = page.getByRole('button', { name: 'この向きに検証地点を固定' });
  await place.click();
  await expect(page.locator('#indoor-status')).toContainText('許可して');
  await expect(page.locator('#indoor-methods')).toBeHidden();
  await place.click();
  await expect(page.locator('#indoor-status')).toContainText('90°');
  await expect(page.locator('#indoor-status')).toContainText('25m');
  await page.reload();
  await expect(page.locator('#indoor-methods a')).toHaveCount(3);
  await expect(place).toBeHidden();
  await page.getByRole('button', { name: '固定を解除' }).click();
  await expect(place).toBeVisible();
});
