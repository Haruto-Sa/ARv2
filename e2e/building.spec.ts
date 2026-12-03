import { test, expect, type Page } from '@playwright/test';
const base = (process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '') + '/lab/building/';
const fixture = `
const get=()=>window.THREE;
let modules=[],timer,scene,camera,cnv;
window.testPoseX=0;window.testNormal=true;
const empty=()=>({});
window.XR8={loadChunk:async()=>{},clearCameraPipelineModules(){modules=[]},addCameraPipelineModules(m){modules=m},
GlTextureRenderer:{pipelineModule:empty},XrController:{configure(c){if(c.scale!=='absolute')throw Error('scale')},pipelineModule:empty,updateCameraProjectionMatrix(){}},
Threejs:{pipelineModule:empty,xrScene:()=>({scene,camera})},run({canvas}){
 const T=get();cnv=canvas;scene=new T.Scene();camera=new T.PerspectiveCamera(60,canvas.width/canvas.height,.1,200);const mod=modules.at(-1);
 mod.onStart();timer=setInterval(()=>{const ctx=canvas.getContext('2d');ctx.fillStyle='#425755';ctx.fillRect(0,0,canvas.width,canvas.height);
 const r={trackingStatus:window.testNormal?'NORMAL':'LIMITED',trackingReason:'test',position:{x:window.testPoseX,y:1,z:0},rotation:{x:0,y:0,z:0,w:1},intrinsics:camera.projectionMatrix.elements};
 mod.onUpdate({processCpuResult:{reality:r}});mod.onRender();},30);},stop(){clearInterval(timer)}};
`;
async function mock(page: Page) {
  await page.route('**/vendor/xr/xr.js', (r) => r.fulfill({ contentType: 'text/javascript', body: fixture }));
}
async function points(page: Page) {
  await expect(page.locator('#still')).toBeVisible();
  const taps = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#still')!,
      r = c.getBoundingClientRect();
    const h = c.height / (2 * Math.tan(Math.PI / 6));
    return [
      [-1, 0, 0.5],
      [1, 0, 0.5],
      [-1, 2, 0.5],
      [1, 2, 0.5],
      [1, 0, -0.5],
      [1, 2, -0.5],
      [0, 2, 0.5],
    ].map(([x, y, z]) => ({
      x: r.left + r.width * (0.5 + (x * h) / (5 - z) / c.width),
      y: r.top + r.height * (0.5 - ((y - 1) * h) / (5 - z) / c.height),
    }));
  });
  for (const t of taps) await page.mouse.click(t.x, t.y);
}
test('building field PnP freezes a camera frame, validates an independent point and invalidates on loss', async ({
  page,
}) => {
  await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base);
  await page.locator('#method').selectOption('B');
  await page.locator('#config summary').first().click();
  await page.locator('#measured').check();
  await page.locator('#start').click();
  await expect(page.locator('#state')).toHaveText('位置合わせ待ち');
  await page.locator('#align').click();
  await expect(page.locator('#freeze')).toBeVisible();
  await page.evaluate(() => Object.assign(window, { testPoseX: 0.25 }));
  await points(page);
  await expect(page.locator('#state')).toHaveText('追跡中');
  await page.evaluate(() => Object.assign(window, { testNormal: false }));
  await expect(page.locator('#state')).toHaveText('追跡喪失');
  await page.evaluate(() => Object.assign(window, { testNormal: true }));
  await expect(page.locator('#state')).toHaveText('位置合わせ待ち');
  await page.locator('#end').click();
  await page.locator('#results summary').click();
  await expect(page.locator('#saved')).toContainText('1 件');
  const dl = page.waitForEvent('download');
  await page.locator('#json').click();
  const stream = await (await dl).createReadStream();
  const buffers = [];
  for await (const b of stream!) buffers.push(b);
  const result = JSON.parse(Buffer.concat(buffers).toString())[0];
  expect(result.events.find((e: { event: string }) => e.event === 'validation').fractionShort).toBeLessThan(
    0.01,
  );
  const fit = result.events.find((e: { event: string }) => e.event === 'aligned');
  expect(fit.matrix[14]).toBeCloseTo(-5, 1);
  expect(result.events.filter((e: { event: string }) => e.event === 'recovered')).toHaveLength(1);
});
test('building site scope, setup errors, and library network failure @touch', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(base);
  await page.locator('#method').selectOption('B');
  await page.locator('#start').click();
  await expect(page.locator('#message')).toContainText('独立検証点');
  await page.locator('#site').selectOption('miyako');
  await expect(page.locator('#model')).toHaveValue('gate');
  await page.locator('#method').selectOption('A');
  await page.route('**/vendor/xr/xr.js', (r) => r.abort());
  await page.locator('#start').click();
  await expect(page.locator('#state')).toHaveText('エラー');
  await expect(page.locator('#guide')).toContainText('読み込めません');
  await page.locator('#end').click();
});

test('building records a real gate model with fixed manual pose and classifies camera rejection', async ({
  page,
}) => {
  await mock(page);
  await page.goto(base);
  await page.locator('#site').selectOption('miyako');
  await page.locator('#start').click();
  await expect(page.locator('#state')).toHaveText('位置合わせ待ち', { timeout: 20000 });
  await page.locator('#align').click();
  await expect(page.locator('#state')).toHaveText('位置調整中');
  await page.getByRole('button', { name: 'この位置で確定' }).click();
  await expect(page.locator('#state')).toHaveText('追跡中');
  await page.locator('#tools').click();
  await page.locator('#animate').click();
  await page.locator('#end').click();
  await page.route('**/vendor/xr/xr.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: fixture.replace(
        'mod.onStart();timer=',
        "mod.onCameraStatusChange({status:'failed'});return;timer=",
      ),
    }),
  );
  await page.reload();
  await page.locator('#start').click();
  await expect(page.locator('#guide')).toContainText('カメラ権限');
  await page.locator('#end').click();
});

for (const method of ['C', 'D'])
  test(
    'building ' + method + ' uses the registered image and an independent off-plane landmark',
    async ({ page }) => {
      const code = fixture
        .replace('configure(c){', 'configure(c){window.targetData=c.imageTargetData;')
        .replace(
          'mod.onStart();timer=',
          `
  const img=new Image();if(window.targetData?.[0])img.src=window.targetData[0].imagePath;else img.src=window.testPattern;
  mod.onStart();timer=`,
        )
        .replace(
          'mod.onRender();',
          `
  const s=canvas.height/Math.tan(Math.PI/6)/4.5;
  if(img.complete&&img.naturalWidth)ctx.drawImage(img,(canvas.width-s)/2,(canvas.height-s)/2,s,s);
  if(window.targetData?.length)mod.listeners[0].process({detail:{name:'onsite',scale:1,scaledWidth:2,position:{x:0,y:1,z:-4.5},rotation:{x:0,y:0,z:0,w:1}}});
  mod.onRender();`,
        );
      await page.route('**/vendor/xr/xr.js', (r) =>
        r.fulfill({ contentType: 'text/javascript', body: code }),
      );
      await page.setViewportSize({ width: 480, height: 760 });
      await page.goto(base);
      const png = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = c.height = 320;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 320, 320);
        let seed = 73;
        const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
        for (let i = 0; i < 480; i++) {
          ctx.fillStyle = 'rgb(' + Math.round(rand() * 255) + ' 45 35)';
          ctx.fillRect(rand() * 312, rand() * 312, 3 + rand() * 22, 3 + rand() * 18);
        }
        const data = c.toDataURL('image/png');
        Object.assign(window, { testPattern: data });
        return data;
      });
      const adjust = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 };
      const profile = {
        version: 1,
        name: 'synthetic plane',
        model: 'box',
        dimensions: [2, 2, 1],
        measured: true,
        adjust,
        points: [{ name: 'rear', xyz: [0, 1, -0.5], check: true }],
        target: { image: png, width: 2, modelFromTarget: { ...adjust, y: 1, z: 0.5 } },
      };
      await page.locator('#import-profile').setInputFiles({
        name: 'calibration.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(profile)),
      });
      await expect(page.locator('#message')).toContainText('読み込みました');
      await page.locator('#method').selectOption(method);
      await page.locator('#start').click();
      if (method === 'C') await expect(page.locator('#state')).toHaveText('追跡中');
      else await expect(page.locator('#guide')).toContainText('参照面を検出', { timeout: 15000 });
      await expect(page.locator('#align')).toBeHidden();
      await page.locator('#validate').click();
      const still = page.locator('#still');
      await expect(still).toBeVisible();
      await still.click();
      await expect(page.locator('#guide')).toContainText('独立点の最大ずれ');
      await expect(page.locator('#state')).toHaveText('追跡中');
      await page.locator('#end').click();
    },
  );

test('building field kit reloads a real model and the engine binaries with the network disconnected', async ({
  page,
  context,
}) => {
  await page.goto(base);
  await page.getByText('現地用に端末へ保存', { exact: true }).click();
  await page.locator('#offline').click();
  await expect(page.locator('#offline-status')).toContainText('保存しました', { timeout: 60000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: '建造物AR位置合わせ実験' })).toBeVisible();
  const assets = await page.evaluate(async () => {
    const root = new URL('./', location.href);
    const urls = [
      'vendor/xr/xr.js',
      'vendor/xr/xr-slam.js',
      'vendor/opencv.js',
      '../../models/suimon-kousin.glb',
      'target.svg',
    ];
    return Promise.all(
      urls.map(async (p) => {
        const r = await fetch(new URL(p, root));
        return [r.status, (await r.arrayBuffer()).byteLength];
      }),
    );
  });
  expect(assets.every(([status, length]) => status === 200 && length > 1000)).toBe(true);
});

test('full camera frame stays visible on a high-density screen, after rotation and during point selection', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
  });
  try {
    const page = await context.newPage();
    const camera = fixture.replace(
      'mod.onStart();timer=',
      `
      const size={videoWidth:480,videoHeight:640};
      mod.onCameraStatusChange({status:'hasVideo',video:size});
      // XR8.Threejs uses renderer.setSize(bufferWidth,bufferHeight), including inline CSS pixels.
      canvas.style.width=canvas.width+'px';canvas.style.height=canvas.height+'px';
      mod.onStart(size);
      window.rotateFeed=()=>{size.videoWidth=640;size.videoHeight=480;mod.onVideoSizeChange(size);camera.aspect=canvas.width/canvas.height;camera.updateProjectionMatrix()};
      camera.aspect=canvas.width/canvas.height;camera.updateProjectionMatrix();timer=`,
    );
    await page.route('**/vendor/xr/xr.js', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: camera }),
    );
    await page.goto(base);
    await page.locator('#method').selectOption('B');
    await page.locator('#prepare').click();
    await expect(page.locator('#config')).toHaveAttribute('open', '');
    await page.locator('#measured').check();
    await page.locator('#start').click();
    await expect(page.locator('#state')).toHaveText('位置合わせ待ち');
    async function fit(ratio: number) {
      const box = await page.locator('#feed').boundingBox(),
        view = await page.locator('#camera-window').boundingBox();
      expect(box).not.toBeNull();
      expect(view).not.toBeNull();
      expect(box!.width / box!.height).toBeCloseTo(ratio, 2);
      expect(box!.x).toBeGreaterThanOrEqual(view!.x - 1);
      expect(box!.y).toBeGreaterThanOrEqual(view!.y - 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(view!.x + view!.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(view!.y + view!.height + 1);
    }
    await fit(480 / 640);
    await page.getByRole('button', { name: '角を写して撮影' }).click();
    await expect(page.locator('#prompt')).toContainText('正面・左下');
    await expect(page.locator('#point-map')).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.evaluate(() => (window as unknown as { rotateFeed(): void }).rotateFeed());
    await expect(page.locator('#freeze')).not.toBeVisible();
    await fit(640 / 480);
    await page.getByRole('button', { name: '角を写して撮影' }).click();
    await points(page);
    await expect(page.locator('#state')).toHaveText('追跡中');
  } finally {
    await context.close();
  }
});

test('each method explains the next action and the target preset uses measured box dimensions @touch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(base);
  const guide = page.locator('#steps');
  for (const [method, wording] of [
    ['A', 'ここに置く'],
    ['B', '順にタップ'],
    ['C', '読み取りは自動'],
    ['D', '自動検出'],
    ['E', '成功・失敗'],
  ]) {
    await page.locator('#method').selectOption(method);
    await expect(guide).toContainText(wording);
    await expect(guide.locator('li')).toHaveCount(3);
  }
  await page.locator('#prepare').click();
  await expect(page.locator('#model')).toBeFocused();
  await page.locator('#method').selectOption('D');
  await page.locator('#prepare').click();
  await expect(page.locator('#use-print')).toBeFocused();
  await page.locator('#front-target').click();
  await expect(page.locator('#target-y')).toHaveValue('1');
  await expect(page.locator('#target-z')).toHaveValue('0.5');
  await expect(page.locator('#points')).toHaveValue(/右側面・上辺中央/);
  await expect(page.locator('#measured')).not.toBeChecked();
});
