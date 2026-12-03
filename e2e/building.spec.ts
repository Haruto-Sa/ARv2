import { test, expect, type Page } from '@playwright/test';
import { guideVertices } from '../src/lib/building/camera-registration';
const base = (process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '') + '/lab/building/';
const fixture = `
const get=()=>window.THREE;
let modules=[],timer,scene,camera,cnv;
window.testPoseX=0;window.testNormal=true;
const empty=()=>({});
window.XR8={loadChunk:async()=>{},clearCameraPipelineModules(){modules=[]},addCameraPipelineModules(m){modules=m},
GlTextureRenderer:{pipelineModule:empty},XrController:{configure(c){if(c.scale && c.scale!=='absolute')throw Error('scale')},pipelineModule:empty,updateCameraProjectionMatrix(){}},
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
  await page.locator('#model').selectOption('box');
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
  await mock(page);
  await page.locator('#start').click();
  await expect(page.locator('#align')).toBeVisible();
  await page.locator('#end').click();
  await page.reload();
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
    await page.locator('#model').selectOption('box');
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
  await page.locator('#model').selectOption('box');
  await page.locator('#method').selectOption('D');
  await page.locator('#prepare').click();
  await expect(page.locator('#use-print')).toBeFocused();
  await page.locator('#front-target').click();
  await expect(page.locator('#target-y')).toHaveValue('1');
  await expect(page.locator('#target-z')).toHaveValue('0.5');
  await expect(page.locator('#points')).toHaveValue(/右側面・上辺中央/);
  await expect(page.locator('#measured')).not.toBeChecked();
});

for (const method of ['C', 'D'])
  test(
    method + ' registers a real camera crop on an empty profile and places the selected model',
    async ({ page }) => {
      const code = fixture
        .replace('configure(c){', 'configure(c){window.registered=c.imageTargetData;')
        .replace(
          'mod.onStart();timer=',
          `
    window.sceneForTest=scene;
    const patch=document.createElement('canvas');patch.width=patch.height=320;
    const q=patch.getContext('2d');q.fillStyle='white';q.fillRect(0,0,320,320);let seed=38;
    const rand=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
    for(let i=0;i<500;i++){q.fillStyle='rgb('+Math.round(rand()*255)+',50,25)';q.fillRect(rand()*319,rand()*319,5+rand()*24,5+rand()*24);}
    mod.onStart();timer=`,
        )
        .replace(
          'mod.onRender();',
          `
    const side=Math.round(.6*Math.min(canvas.width,canvas.height));
    ctx.drawImage(patch,(canvas.width-side)/2,(canvas.height-side)/2,side,side);
    if(window.registered?.length)mod.listeners[0].process({detail:{name:'onsite',scale:1,scaledWidth:2,position:{x:0,y:1,z:-4},rotation:{x:0,y:0,z:0,w:1}}});
    mod.onRender();`,
        );
      await page.route('**/vendor/xr/xr.js', (r) =>
        r.fulfill({ contentType: 'text/javascript', body: code }),
      );
      await page.setViewportSize({ width: 412, height: 824 });
      await page.goto(base);
      await page.locator('#method').selectOption(method);
      await page.locator('#start').click();
      await expect(page.getByRole('button', { name: '枠内の写真を登録', exact: true })).toBeVisible();
      const anchor = () =>
        page.evaluate(() => {
          const obj = (
            window as unknown as { sceneForTest: import('three').Scene }
          ).sceneForTest.children.find((x) => x.type === 'Group')!;
          return {
            visible: obj.visible,
            mesh: obj.getObjectByProperty('isMesh', true) !== undefined,
            x: obj.position.x,
          };
        });
      await expect.poll(anchor).toMatchObject({ visible: true, mesh: true });
      const x = (await anchor()).x;
      await page.locator('#feed').click({ position: { x: 110, y: 165 } });
      expect((await anchor()).x).not.toBeCloseTo(x);
      await page.locator('#capture-ref').click();
      await page.getByRole('button', { name: '候補を見て固定' }).click();
      await expect(page.locator('#state')).toHaveText('追跡中');
      const fixed = (await anchor()).x;
      await page.evaluate(() => Object.assign(window, { testPoseX: 1 }));
      await expect.poll(async () => (await anchor()).x).toBe(fixed);
      await page.locator('#end').click();
      await page.locator('#start').click();
      await expect(page.getByRole('button', { name: '候補を見て固定' })).toBeVisible();
      await page.locator('#end').click();
      await page.locator('#results summary').click();
      await expect(page.locator('#saved')).toContainText('2 件');
    },
  );

for (const site of ['campus', 'miyako'])
  test('B uses the ' + site + ' GLB vertices and a held-out camera tap with no setup', async ({ page }) => {
    await mock(page);
    await page.setViewportSize({ width: 840, height: 600 });
    await page.goto(base);
    await page.locator('#site').selectOption(site);
    await page.locator('#method').selectOption('B');
    await page.locator('#start').click();
    await page.locator('#align').click();
    await expect(page.locator('#still')).toBeVisible();
    await expect(page.locator('#guide-image')).toBeVisible();
    const coords = await page.evaluate(
      async ({ site, pts }) => {
        const T = (window as unknown as { THREE: typeof import('three') }).THREE;
        const c = document.querySelector<HTMLCanvasElement>('#still')!,
          b = c.getBoundingClientRect();
        const gate = site === 'miyako';
        const m = new T.Matrix4()
          .makeRotationY(gate ? -1.25 : -0.45)
          .setPosition(0, gate ? -17 : -2, gate ? -130 : -60);
        const f = c.height / (2 * Math.tan(Math.PI / 6));
        return pts.map((v) => {
          const p = new T.Vector3(v[2], v[3], v[4]).applyMatrix4(m);
          return [
            b.left + b.width * (0.5 + (p.x * f) / (-p.z * c.width)),
            b.top + b.height * (0.5 - ((p.y - 1) * f) / (-p.z * c.height)),
          ];
        });
      },
      { site, pts: guideVertices[site === 'miyako' ? 'gate' : 'campus'] },
    );
    for (const [x, y] of coords) await page.mouse.click(x, y);
    await expect(page.locator('#state')).toHaveText('追跡中');
    await expect(page.locator('#guide')).toContainText('独立点の最大ずれ');
    await page.locator('#end').click();
  });

test('C can capture and place a GLB on a camera frame before tracking and carry the draft into tracking', async ({
  page,
}) => {
  await page.route('**/vendor/xr/xr.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: fixture.replace('window.testNormal=true', 'window.testNormal=false'),
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base);
  await page.locator('#method').selectOption('C');
  await page.locator('#start').click();
  await page.getByRole('button', { name: '枠内の写真を仮撮影' }).click();
  await expect(page.locator('#pending-image')).toBeVisible();
  await page.locator('#photo-align').click();
  const canvas = page.locator('#photo-result');
  await expect(page.locator('#photo-save')).toBeEnabled();
  const before = await canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await canvas.click({ position: { x: 42, y: 75 } });
  await page.locator('#photo-larger').click();
  expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(before);
  await page.locator('#photo-save').click();
  await expect(page.locator('#photo-placement')).not.toBeVisible();
  await expect(page.locator('#state')).toHaveText('初期化中');
  await page.evaluate(() => Object.assign(window, { testNormal: true }));
  await page.getByRole('button', { name: '同じ目印に合わせて登録' }).click();
  await expect(page.locator('#pending-image')).toBeHidden();
  await page.locator('#end').click();
  await page.locator('#results summary').click();
  await expect(page.locator('#saved')).toContainText('1 件');
  const row = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('arv2-building-v1');
      r.onsuccess = () => ok(r.result);
    });
    return new Promise<{ events: { event: string }[] }>((ok) => {
      const r = db.transaction('records').objectStore('records').getAll();
      r.onsuccess = () => {
        ok(r.result[0]);
        db.close();
      };
    });
  });
  expect(row.events.filter((e) => e.event === 'photo-placement')).toHaveLength(1);
  expect(row.events.filter((e) => e.event === 'aligned')).toHaveLength(0);
});

test('D opens a rear camera and captures a target when the motion permission is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'DeviceMotionEvent', {
      configurable: true,
      value: { requestPermission: async () => 'denied' },
    });
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (c?.audio !== false) throw Error('camera only');
      const img = document.createElement('canvas');
      img.width = 320;
      img.height = 240;
      const ctx = img.getContext('2d')!;
      const stream = img.captureStream(10);
      setInterval(() => {
        ctx.fillStyle = '#abcdef';
        ctx.fillRect(0, 0, 320, 240);
      }, 80);
      Object.assign(window, { rawTrack: stream.getVideoTracks()[0] });
      return stream;
    };
  });
  await page.goto(base);
  await page.locator('#method').selectOption('D');
  await page.locator('#start').click();
  await expect(page.locator('#state')).toHaveText('カメラのみ');
  await expect(page.locator('#photo-feed')).toBeVisible();
  await page.locator('#capture-ref').click();
  await expect(page.locator('#pending-image')).toBeVisible();
  await page.locator('#photo-align').click();
  await expect(page.locator('#photo-save')).toBeEnabled();
  await page.locator('#photo-close').click();
  await page.locator('#end').click();
  expect(
    await page.evaluate(() => (window as unknown as { rawTrack: MediaStreamTrack }).rawTrack.readyState),
  ).toBe('ended');
});

test('B displays the selected model while OpenCV is still loading', async ({ page }) => {
  let release!: () => void;
  const done = new Promise<void>((ok) => {
    release = ok;
  });
  await page.route('**/vendor/opencv.js', async (r) => {
    await done;
    await r.abort();
  });
  try {
    await mock(page);
    await page.goto(base);
    await page.locator('#method').selectOption('B');
    await page.locator('#start').click();
    await expect(page.locator('#touch-fit')).toBeVisible();
    await expect(page.locator('#align')).toBeHidden();
    await page.locator('#visual-confirm').click();
    await expect(page.locator('#state')).toHaveText('追跡中');
  } finally {
    release();
  }
  await page.locator('#end').click();
});

test('field vertical edge holds in the world and a wrong independent point releases the alignment', async ({
  page,
}) => {
  await mock(page);
  await page.setViewportSize({ width: 393, height: 745 });
  await page.goto(base);
  await page.locator('#method').selectOption('F');
  await page.locator('#start').click();
  await page.locator('#align').click();
  const still = page.locator('#still');
  await expect(still).toBeVisible();
  const b = (await still.boundingBox())!;
  await page.mouse.click(b.x + 0.3 * b.width, b.y + 0.7 * b.height);
  await page.mouse.click(b.x + 0.3 * b.width, b.y + 0.29 * b.height);
  await page.locator('#edge-right').click();
  await page.getByRole('button', { name: '縦の角で固定' }).click();
  await expect(page.locator('#state')).toHaveText('追跡中');
  await page.evaluate(() => Object.assign(window, { testPoseX: 1 }));
  await page.locator('#validate').click();
  await expect(still).toBeVisible();
  await still.click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#state')).toHaveText('位置合わせ待ち');
  await expect(page.locator('#align')).toBeVisible();
  await page.locator('#end').click();
});

for (const method of ['locar', 'deviceorientation'])
  test('field GPS camera round trip in one tab ' + method + ' @touch', async ({ page, context }) => {
    await page.setViewportSize({ width: 393, height: 745 });
    await page.addInitScript(() => {
      window.open = () => {
        throw Error('Popup blocked');
      };
      // Supply synthetic GPS, compass and camera input to the deployed controllers.
      Object.defineProperty(navigator, 'geolocation', {
        value: {
          watchPosition: (ok: PositionCallback) => {
            const emit = () =>
              ok({
                coords: { latitude: 39.8022, longitude: 141.13551, accuracy: 28, altitude: null },
                timestamp: Date.now(),
              } as GeolocationPosition);
            setTimeout(emit, 100);
            return setInterval(emit, 200);
          },
          clearWatch: (id: number) => window.clearInterval(id),
        },
      });
      setInterval(() => {
        const e = new Event('deviceorientation');
        Object.assign(e, { alpha: 0, beta: 85, gamma: 0, absolute: true, webkitCompassHeading: 0 });
        window.dispatchEvent(e);
      }, 75);
      Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
        configurable: true,
        value: async () => {
          const c = document.createElement('canvas');
          c.width = 320;
          c.height = 240;
          const ctx = c.getContext('2d')!;
          setInterval(() => {
            ctx.fillStyle = '#52745a';
            ctx.fillRect(0, 0, 320, 240);
          }, 80);
          return c.captureStream(10);
        },
      });
      const sensor = window.DeviceOrientationEvent;
      if (
        sensor &&
        typeof (sensor as typeof sensor & { requestPermission?: unknown }).requestPermission === 'function'
      )
        Object.defineProperty(window, 'DeviceOrientationEvent', {
          configurable: true,
          value: class extends sensor {
            static requestPermission() {
              return Promise.resolve('granted');
            }
          },
        });
    });
    await page.goto(base);
    await page.locator('#method').selectOption('E-' + method);
    await page.locator('#start').click();
    await expect(page).toHaveURL(new RegExp('/lab/ar/' + method + '/.+loc=lab-chiiki2'));
    expect(context.pages()).toHaveLength(1);
    await page
      .getByRole('button', { name: method === 'locar' ? 'ARを開始' : '開始する', exact: true })
      .click();
    await expect(page.locator('#target-direction')).toContainText('モデルまで');
    if (method === 'deviceorientation') {
      const resume = page.getByRole('button', { name: 'カメラ映像を表示' });
      await expect(resume.or(page.getByRole('button', { name: '位置合わせを開始' }))).toBeVisible();
      if (await resume.isVisible()) await resume.click();
    }
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll('video')].some((v) => v.readyState >= 2)))
      .toBe(true);
    if (method === 'deviceorientation') {
      await expect(page.getByText('GPS推定精度 約28 m', { exact: false })).toBeVisible();
      await page.getByRole('button', { name: '位置合わせを開始' }).click();
      await page.locator('#align-touch-layer').click({ position: { x: 105, y: 225 } });
      await expect(page.getByRole('button', { name: '合わせ直す' })).toBeVisible();
    }
    await page.getByRole('link', { name: '実験に戻る' }).click();
    await expect(page.locator('#baseline-outcome')).toBeVisible();
    await page.locator('#baseline-success').click();
    await page.locator('#end').click();
    await page.locator('#results summary').click();
    await expect(page.locator('#saved')).toContainText('1 件');
  });

test('photo contour opens without a GPS or SLAM request and records a two-tap fit', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        watchPosition: () => {
          throw Error('Unexpected GPS request');
        },
      },
    });
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const c = document.createElement('canvas');
        c.width = 480;
        c.height = 640;
        const q = c.getContext('2d')!;
        setInterval(() => {
          q.fillStyle = '#141b19';
          q.fillRect(0, 0, 480, 640);
        }, 50);
        return c.captureStream(15);
      },
    });
  });
  let sdkRequests = 0;
  await page.route('**/vendor/xr/xr.js', async (r) => {
    sdkRequests++;
    await r.abort();
  });
  await page.goto(base + '?method=P&site=campus');
  await page.locator('#start').click();
  await page.locator('#photo-align').click();
  await page.locator('#photo-edge').click();
  const out = page.locator('#photo-result'),
    b = (await out.boundingBox())!;
  await out.click({ position: { x: b.width * 0.27, y: b.height * 0.76 } });
  await out.click({ position: { x: b.width * 0.31, y: b.height * 0.23 } });
  const bright = await out.evaluate((c) => {
    const img = c as HTMLCanvasElement;
    const a = img.getContext('2d')!.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] < 160 && a[i + 1] > 170 && a[i + 2] > 170) n++;
    return n;
  });
  expect(bright).toBeGreaterThan(30);
  const save = page.locator('#photo-save');
  await expect(save).toBeInViewport({ ratio: 0.98 });
  await save.click();
  await page.locator('#end').click();
  await page.locator('#results summary').click();
  await expect(page.locator('#saved')).toContainText('1 件');
  expect(sdkRequests).toBe(0);
});
