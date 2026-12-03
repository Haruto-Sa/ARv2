import { expect, test } from '@playwright/test';

const base = process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '';
test('宮古から離れているときはモデル・カメラの起動前に案内し、3D表示を選べる', async ({ page, context }) => {
  await context.grantPermissions(['geolocation', 'accelerometer', 'gyroscope', 'magnetometer']);
  await context.setGeolocation({ latitude: 39.80248, longitude: 141.13551, accuracy: 5 });
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto(base + '/ar/onsite/?loc=lab-chiiki2&lat=39.80248&lon=141.13551&placement=indoor&debug=1');
  await page.getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText(/水門から300 m以内で開始してください/)).toBeVisible();
  await expect(page.locator('video, canvas')).toHaveCount(0);
  expect(requests.filter(url => /\.glb$|lab-chiiki2\.json/.test(url))).toEqual([]);
  await page.getByRole('link', { name: '3Dで見る' }).click();
  await expect(page).toHaveURL(/\/viewer\/$/);
});

test('カメラの許可がないときは位置合わせを開始せず、再試行を案内する', async ({ page, context }) => {
  await context.grantPermissions(['geolocation', 'accelerometer', 'gyroscope', 'magnetometer']);
  await context.setGeolocation({ latitude: 39.639, longitude: 141.964, accuracy: 2 });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  });
  await page.goto(base + '/ar/onsite/');
  await page.getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('カメラを起動できません。カメラの許可を確認してください。')).toBeVisible();
  await expect(page.getByRole('button', { name: 'もう一度試す' })).toBeVisible();
  await expect(page.locator('video, canvas')).toHaveCount(0);
});

test('開始中に測位が拒否されたら、その後に許可されたカメラも停止する', async ({ page, context }) => {
  await context.grantPermissions(['geolocation', 'accelerometer', 'gyroscope', 'magnetometer']);
  await context.setGeolocation({ latitude: 39.639, longitude: 141.964, accuracy: 2 });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      window.addEventListener('test-camera-granted', () => resolve({
        getTracks: () => [{ stop: () => document.body.dataset.cameraStopped = 'true' }],
      } as unknown as MediaStream), { once: true });
    });
    navigator.geolocation.watchPosition = (_, onError) => {
      setTimeout(() => onError?.({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError), 0);
      return 1;
    };
  });
  await page.goto(base + '/ar/onsite/');
  await page.getByRole('button', { name: '開始する' }).click();
  await expect(page.getByText('位置情報の利用が許可されていません。')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('test-camera-granted')));
  await expect(page.locator('body')).toHaveAttribute('data-camera-stopped', 'true');
  await expect(page.locator('video, canvas')).toHaveCount(0);
});
