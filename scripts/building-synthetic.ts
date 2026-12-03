// Deterministic projection noise, one deliberately incorrect fit point, no field measurements.
import { createRequire } from 'node:module';
import { Matrix4, PerspectiveCamera } from 'three';
import { pixel, solveBuilding, type CV, type XYZ } from '../src/lib/building/geometry';
import { corners } from '../src/lib/building/profile';
const cv = await new Promise<{ api: CV }>((ok) =>
  createRequire(import.meta.url)('@techstark/opencv-js').then((api: CV) => ok({ api })),
);
const points: XYZ[] = [
  ...corners([3, 2, 1])
    .filter((l) => !l.check)
    .map((l) => l.xyz),
  [-1.5, 0, -0.5],
  [-1.5, 2, -0.5],
];
const records = [];
for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  for (const noise of [0, 0.5, 1.5, 3]) {
    const camera = new PerspectiveCamera(57, width / height, 0.1, 200);
    camera.setViewOffset(width + 70, height + 54, 44, 15, width, height);
    const f = {
      width,
      height,
      cameraWorld: new Matrix4().makeTranslation(0.5, 1.5, 0),
      epoch: 0,
      projection: camera.projectionMatrix,
    };
    const truth = new Matrix4().makeRotationY(0.28).setPosition(0.1, 0.1, -7);
    const taps = points.map((p, i) => {
      const uv = pixel(p, truth, f);
      uv[0] += noise * Math.sin(i * 7);
      uv[1] += noise * Math.cos(i * 11);
      return uv;
    });
    taps[1] = [45, 25];
    const events: Record<string, unknown>[] = [{ event: 'attempt', t: 0 }];
    try {
      const fit = solveBuilding(cv.api, points, taps, f);
      const check: XYZ = [0.1, 0.7, 0.5];
      const a = pixel(check, truth, f),
        b = pixel(check, fit.world, f),
        error = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const fractionShort = error / Math.min(width, height);
      events.push(
        { event: 'validation', t: 0, errorsPx: [error], fractionShort },
        { event: fractionShort <= 0.01 ? 'aligned' : 'rejected', t: 0, rmsPx: fit.rms, inliers: fit.inliers },
      );
    } catch (e) {
      events.push({ event: 'rejected', t: 0, reason: String(e) });
    }
    records.push({
      id: width + '-' + noise,
      site: 'synthetic-' + width,
      method: 'B',
      simulated: true,
      width,
      height,
      noisePx: noise,
      events,
    });
  }
console.log(JSON.stringify(records, null, 2));
