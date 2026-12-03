import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({
  viewport: {width:390,height:844}, screen:{width:390,height:844}, isMobile:true, hasTouch:true,
  permissions:['geolocation','accelerometer','gyroscope','magnetometer'],
  geolocation:{latitude:39.80226,longitude:141.135509,accuracy:1}
});

test('@webgl 方式Cで実写の既知幅を較正・別距離で検算し、同じ姿勢の扉のずれを記録する', async ({page,context}, testInfo) => {
  test.setTimeout(120000);
  const base = process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '';
  await page.addInitScript(() => {
    Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', {value: async () => {
      const source = document.createElement('canvas');
      source.width = 640; source.height = 480;
      const ctx = source.getContext('2d')!;
      const draw = () => {
        // Independent camera fixture: focal length 500 sensor pixels, 30 cm card.
        const width = 500 * 30 / Number(document.body.dataset.fixtureDistance ?? 100);
        ctx.fillStyle = '#253240'; ctx.fillRect(0,0,640,480);
        ctx.fillStyle = '#ffef10'; ctx.fillRect(320 - width/2,215,width,50);
      };
      draw(); setInterval(draw, 70);
      return source.captureStream(15);
    }});
    setInterval(() => {
      for (const type of ['deviceorientation','deviceorientationabsolute'])
        dispatchEvent(new DeviceOrientationEvent(type,{absolute:true,alpha:0,beta:90,gamma:0}));
    }, 60);
  });
  await page.goto(base + '/lab/ar/deviceorientation/?loc=lab-chiiki2&model=gate');
  await page.getByRole('button', {name:'開始する'}).click();
  await page.getByRole('button', {name:'位置合わせを開始'}).click();
  await page.locator('#align-touch-layer').tap();
  await expect(page.getByRole('button',{name:'合わせ直す'})).toBeVisible();
  await context.setGeolocation({latitude:39.81,longitude:141.14,accuracy:80});
  await expect(page.locator('#lens-gps')).toBeVisible();
  await context.setGeolocation({latitude:39.80226,longitude:141.135509,accuracy:1});
  await expect(page.locator('#lens-gps')).toBeHidden();
  await page.getByRole('button',{name:'画角・ずれを測る'}).click();
  await page.getByLabel('紙の横幅').fill('30'); await page.getByLabel('レンズから紙まで').fill('100');
  const photo = page.locator('#lens-photo canvas');
  async function tapCardEdges() {
    const edges = await photo.evaluate((canvas: HTMLCanvasElement) => {
      const y = Math.floor(canvas.height/2);
      const row = canvas.getContext('2d')!.getImageData(0,y,canvas.width,1).data;
      const yellow = [];
      for (let x=0;x<canvas.width;x++) if (row[4*x] > 200 && row[4*x+1] > 170 && row[4*x+2] < 60) yellow.push(x);
      const bounds = canvas.getBoundingClientRect();
      return [yellow[0],yellow.at(-1)!].map(x => ({x:x * bounds.width/canvas.width,y:y * bounds.height/canvas.height}));
    });
    for (const point of edges) await photo.click({position:point});
  }
  await page.getByRole('button',{name:'紙の両端で画角を測る'}).click();
  await page.getByRole('button',{name:'この向きで撮る'}).click();
  await tapCardEdges();
  await expect(page.locator('#lens-estimate')).toContainText(/5[12]\./);
  await expect(page.locator('#lens-measured')).toBeChecked();
  await page.getByRole('button',{name:'別の距離で検算する'}).click();
  await expect(page.locator('#lens-status')).toContainText('15%');
  await page.evaluate(() => { document.body.dataset.fixtureDistance = '160'; });
  await page.getByLabel('レンズから紙まで').fill('160');
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('#locar-video-feed')!;
    const c = document.createElement('canvas'); c.width = 640; c.height = 480;
    const ctx = c.getContext('2d')!; ctx.drawImage(video,0,0,640,480);
    return ctx.getImageData(260,240,1,1).data[0]<100;
  });
  await page.getByRole('button',{name:'別の距離で検算する'}).click(); await page.getByRole('button',{name:'この向きで撮る'}).click(); await tapCardEdges();
  await expect(page.locator('#lens-history li')).toHaveCount(3);
  await page.getByRole('button',{name:'同じ角のずれを比べる'}).click();
  await page.getByRole('button',{name:'この向きで撮る'}).click();
  await photo.click({position:{x:80,y:140}});
  const overlay = await photo.evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  await page.getByRole('button',{name:'この画像では角を識別できない'}).click();
  expect(await photo.evaluate((c:HTMLCanvasElement)=>c.toDataURL())).not.toEqual(overlay);
  await photo.click({position:{x:82,y:145}});
  await expect(page.locator('#lens-history')).toContainText('判定不能');
  const pending = page.waitForEvent('download');
  await page.locator('#lens-save').click();
  const report = JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
  await testInfo.attach('synthetic-camera-trial', {body:JSON.stringify(report,null,2),contentType:'application/json'});
  console.log('模擬カメラの検算', JSON.stringify(report.records[2]));
  expect(report.records.map((r:{action:string})=>r.action)).toEqual(['gps-recovery','fit','check','corner']);
  expect(report.records[0].durationMs).toBeGreaterThanOrEqual(0);
  expect(Math.abs(report.records[2].baselineErrorPercent)).toBeGreaterThan(12);
  expect(Math.abs(report.records[2].measuredErrorPercent)).toBeLessThan(2);
  expect(report.records[3].realVisible).toBe(true);
  expect([report.records[3].before,report.records[3].after].filter(Boolean)).toHaveLength(1);
  expect(JSON.stringify(report)).not.toMatch(/latitude|longitude|trackId|data:image/);
  await page.setViewportSize({width:430,height:844});
  await expect(page.locator('#lens-comparison')).toBeHidden();
  await expect(page.locator('#lens-status')).toContainText('測り直し');
  await page.getByRole('button',{name:'ARに戻る'}).click();
  await expect(page.getByRole('button',{name:'合わせ直す'})).toBeVisible();
});

test.describe('室内の光学測定', () => {
  test.use({permissions:[]});
  for (const browserTag of ['', ' @touch']) {
    test('屋内でカメラだけを起動して測定でき、閉じると撮影が終了する' + browserTag, async ({page}) => {
      const base = process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2' : '';
      const resources: string[] = [];
      page.on('request', request => resources.push(request.url()));
      await page.goto(base + '/lab/camera/');
      await page.evaluate(() => {
        Object.getPrototypeOf(navigator.mediaDevices).getUserMedia = async () => {
          const c = document.createElement('canvas'); c.width = 320; c.height = 240;
          const ctx = c.getContext('2d')!;
          // The second video element needs fresh frames even after the first one started.
          let light = false;
          const draw = () => {
            ctx.fillStyle = light ? '#ddd' : '#222';
            ctx.fillRect(0, 0, c.width, c.height);
            light = !light;
          };
          draw();
          const stream = c.captureStream(10);
          const timer = setInterval(() => {
            if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer);
            else draw();
          }, 50);
          Object.assign(window, {exerciseTrack:stream.getVideoTracks()[0]});
          return stream;
        };
        navigator.geolocation.getCurrentPosition = navigator.geolocation.watchPosition = () => { throw Error('unexpected GPS'); };
      });
      await page.getByRole('button',{name:'カメラを開いて測る'}).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByLabel('紙の横幅').fill('30'); await page.getByLabel('レンズから紙まで').fill('100');
      await page.getByRole('button',{name:'紙の両端で画角を測る'}).click();
      await expect(page.locator('video')).toHaveCount(1);
      await expect.poll(() => page.locator('#lens-live').evaluate(el => {
        const stream = (el as HTMLVideoElement).srcObject as MediaStream;
        return stream.getVideoTracks()[0] === (window as Window & {exerciseTrack?:MediaStreamTrack}).exerciseTrack;
      })).toBe(true);
      await page.getByRole('button',{name:'この向きで撮る'}).click();
      const photo = page.locator('#lens-photo canvas'), rect = (await photo.boundingBox())!;
      for (const x of [.22,.78]) await photo.click({position:{x:rect.width*x,y:rect.height*.5}});
      await expect(page.locator('#lens-estimate')).toContainText('実測縦画角');
      await expect(page.locator('#lens-corner')).toBeHidden();
      await page.getByRole('button',{name:'カメラを閉じる'}).click();
      await expect.poll(() => page.evaluate(() => (window as Window & {exerciseTrack?:MediaStreamTrack}).exerciseTrack?.readyState)).toBe('ended');
      expect(resources.some(url => /\.glb(?:$|\?)|three\.core|deviceorientation\/controller/.test(url))).toBe(false);
    });
  }
});
