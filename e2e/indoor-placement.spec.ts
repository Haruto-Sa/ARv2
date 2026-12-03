import { expect, test } from '@playwright/test';
import type { Mesh, Scene, Camera, WebGLRenderer } from 'three';

type Observation = { x: number; z: number; cameraX: number; cameraZ: number; screenX: number; screenY: number; depth: number; draws: number };
declare global {
  interface Window { indoorTestPose?: Observation; indoorTestAlpha: number; indoorTestHoldSensor?: boolean }
}

test.use({
  // Playwright は screen の縦横から端末の回転角を決める。縦持ちでの水平回転を検証する。
  screen: { width: 390, height: 844 }, viewport: { width: 390, height: 844 },
  isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/136.0 Mobile Safari/537.36',
  permissions: ['geolocation', 'camera', 'accelerometer', 'gyroscope', 'magnetometer'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

for (const method of ['locar', 'arjs', 'deviceorientation']) {
  const placements = ['indoor', 'campus'];
  if (method !== 'arjs') placements.push('campus-building');
  if (method === 'deviceorientation') placements.push('miyako');
  for (const placement of placements) {
    test(`@webgl 固定地点で実GLBが描画され、回転と歩行で視点が変わる ${method} ${placement}`, async ({ page, context }) => {
      test.setTimeout(placement === 'miyako' ? 90_000 : 60_000);
      const indoor = placement === 'indoor';
      const miyako = placement === 'miyako';
      const campusBuilding = placement === 'campus-building';
      const latitude = indoor ? 35 : miyako ? 39.63925953 - 100 / 111319.49 : 39.80248362825951 - 25 / 111319.49;
      const longitude = indoor ? 139 : miyako ? 141.96414244 : 141.13550924026444;
      await context.setGeolocation({ latitude, longitude, accuracy: miyako ? 60 : 0.5 });
      await page.addInitScript(({ initialHeading, meshName }) => {
        window.indoorTestAlpha = initialHeading;
        setInterval(() => {
          if (window.indoorTestHoldSensor) return;
          for (const type of ['deviceorientationabsolute', 'deviceorientation']) {
            window.dispatchEvent(new DeviceOrientationEvent(type, { absolute: true, alpha: window.indoorTestAlpha, beta: 90, gamma: 0 }));
          }
        }, 60);
        // 実際に描画された扉とレンダラーのカメラを観測する。製品コードにテスト用座標を渡さない。
        const events = new EventTarget();
        Object.assign(window, { __THREE_DEVTOOLS__: events });
        events.addEventListener('observe', (event) => {
          const renderer = (event as CustomEvent).detail as WebGLRenderer;
          if (typeof renderer.render !== 'function' || !renderer.domElement) return;
          const render = renderer.render.bind(renderer);
          let observed: Mesh | undefined;
          let draws = 0;
          renderer.render = (scene: Scene, camera: Camera) => {
            const door = scene.getObjectByName(meshName) as Mesh | undefined;
            if (door?.isMesh && observed !== door) {
              observed = door;
              draws = 0;
              door.onAfterRender = () => { draws++; };
              door.geometry.computeBoundingSphere();
            }
            render(scene, camera);
            if (!door?.geometry?.boundingSphere) return;
            const centre = door.localToWorld(door.geometry.boundingSphere.center.clone());
            const pixel = centre.clone().project(camera);
            const eye = camera.getWorldPosition(centre.clone());
            window.indoorTestPose = { x: centre.x, z: centre.z, cameraX: eye.x, cameraZ: eye.z,
              screenX: pixel.x, screenY: pixel.y, depth: pixel.z, draws };
          };
        });
      }, { initialHeading: miyako ? 25 : 0, meshName: campusBuilding ? 'geometry_0' : 'mon3' });
      await page.route('https://tile.openstreetmap.org/**', route => route.abort());
      const base = process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '';
      if (miyako) {
        await page.goto(base + '/ar/onsite/?loc=lab-chiiki2&lat=35&lon=139&placement=indoor&debug=1');
        await expect(page.getByRole('heading', { name: '宮古市・閉伊川水門の現地AR' })).toBeVisible();
      } else if (campusBuilding) {
        await page.goto(base + '/lab/building/?site=campus&method=E-' + method);
        await page.locator('#start').click();
      } else if (indoor) {
        await page.goto(base + '/lab/compare/');
        await page.getByRole('button', { name: 'この向きに検証地点を固定' }).click();
        await page.locator(`#indoor-methods a[href*="/${method}/"]`).click();
      } else {
        await page.goto(base + '/lab/compare/');
        await page.getByText('この地点に閉伊川水門のモデルを配置').click();
        await page.locator(`details a[href*="/${method}/"]`).click();
      }
      await page.getByRole('button', { name: /ARを開始|開始する/ }).click();
      if (!indoor && method === 'deviceorientation') {
        if (miyako) {
          await expect(page.getByText(/GPS精度: 60.0 m/)).toBeVisible();
          await expect(page.getByRole('button', { name: '位置合わせを開始' })).toHaveCount(0);
          await context.setGeolocation({ latitude, longitude, accuracy: 0.5 });
          await expect(page.getByText(/距離: 100 m/)).toBeVisible({ timeout: 25000 });
        }
        await page.getByRole('button', { name: '位置合わせを開始' }).click();
        const confirm = page.getByRole('button', { name: 'この位置で確定' });
        if (miyako) {
          await context.setGeolocation({ latitude, longitude, accuracy: 60 });
          await expect(confirm).toBeDisabled();
          await page.locator('#align-touch-layer').tap();
          await expect(page.getByRole('button', { name: '合わせ直す' })).toHaveCount(0);
          await context.setGeolocation({ latitude, longitude, accuracy: 0.5 });
          await expect(confirm).toBeEnabled();
        }
        if (campusBuilding || miyako) await page.evaluate(() => {
          // The next relative sensor sample after confirmation represents a new heading.
          window.indoorTestHoldSensor = true;
          window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: window.indoorTestAlpha, beta: 90, gamma: 0 }));
        });
        if (miyako) await confirm.tap();
        else await page.locator('#align-touch-layer').tap();
        await expect(page.getByRole('button', { name: '合わせ直す' })).toBeVisible();
      }
      const pose = () => page.evaluate(() => window.indoorTestPose);
      // Location and orientation may settle after the first mesh draw.
      await expect.poll(async () => {
        const p = await pose();
        return p && p.draws > 1 ? Math.max(Math.abs(p.screenX), Math.abs(p.screenY), Math.abs(p.depth)) : Infinity;
      }, { timeout: 25_000 }).toBeLessThan(1);
      const start = (await pose())!;
      await page.evaluate(() => { window.indoorTestAlpha = (window.indoorTestAlpha + 315) % 360; window.indoorTestHoldSensor = false; });
      await expect.poll(async () => Math.abs((await pose())!.screenX - start.screenX)).toBeGreaterThan(0.5);
      await page.evaluate(() => { window.indoorTestAlpha = (window.indoorTestAlpha + 45) % 360; });
      await context.setGeolocation({ latitude, longitude: longitude + 3 / (111319.49 * Math.cos(latitude * Math.PI / 180)), accuracy: 0.5 });
      await expect.poll(async () => (await pose())!.cameraX - start.cameraX).toBeGreaterThan(1.5);
      const moved = (await pose())!;
      expect(Math.hypot(moved.cameraX - start.cameraX, moved.cameraZ - start.cameraZ)).toBeCloseTo(3, 1);
      expect(moved.x).toBeCloseTo(start.x, 4);
      expect(moved.z).toBeCloseTo(start.z, 4);
      expect(await page.evaluate(() => innerWidth)).toBe(390);
      if (miyako) {
        // mon3のローカル中心を実寸・方位で変換した位置。5m縮小や逆向きの配信も検出する。
        expect(start.x).toBeCloseTo(-0.54, 0);
        expect(start.z).toBeCloseTo(-120.5, 0);
        await page.getByRole('link', { name: '体験メニュー' }).click();
        await expect(page).toHaveURL(/#menu$/);
        return;
      }
      if (campusBuilding) {
        await page.getByRole('link', { name: '実験に戻る' }).click();
        await expect(page.locator('#baseline-outcome')).toBeVisible();
        return;
      }
      await page.getByRole('link', { name: '方式を選び直す' }).click();
      if (indoor) {
        await expect(page.locator('#indoor-methods')).toBeVisible();
        await page.getByRole('button', { name: '固定を解除' }).click();
        await expect(page.locator('#indoor-methods')).toBeHidden();
      }
    });
  }
}
