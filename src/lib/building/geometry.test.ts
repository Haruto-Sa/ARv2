import { beforeAll, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { Euler, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { intrinsics, pixel, tapPixel, solveBuilding, type CV, type Frame, type XYZ } from './geometry';
import { corners, initial, validateProfile } from './profile';

let cv: CV;
beforeAll(async () => {
  await new Promise<void>((ok) =>
    createRequire(import.meta.url)('@techstark/opencv-js').then((api: CV) => {
      cv = api;
      ok();
    }),
  );
});
const frame = (w: number, h: number): Frame => {
  const c = new PerspectiveCamera(57, w / h, 0.1, 200);
  c.setViewOffset(w + 70, h + 54, 44, 15, w, h);
  return {
    width: w,
    height: h,
    epoch: 2,
    projection: c.projectionMatrix,
    cameraWorld: new Matrix4().compose(
      new Vector3(3, 2, 7),
      new Quaternion().setFromEuler(new Euler(0.08, 0.31, -0.04)),
      new Vector3(1, 1, 1),
    ),
  };
};
const points = [
  ...corners([3, 2, 1])
    .filter((x) => !x.check)
    .map((x) => x.xyz),
  [-1.5, 2, -0.5],
  [-1.5, 0, -0.5],
] as XYZ[];
for (const [w, h] of [
  [390, 844],
  [844, 390],
])
  it('recovers metric world pose with an outlier and offset principal point ' + w, () => {
    const f = frame(w, h),
      world = f.cameraWorld.clone().multiply(new Matrix4().makeRotationY(0.4).setPosition(0.3, -0.2, -8));
    const taps = points.map((p) => pixel(p, world, f));
    taps[1] = [45, 25];
    const r = solveBuilding(cv, points, taps, f);
    expect(r.inliers).not.toContain(1);
    expect(r.rms).toBeLessThan(0.01);
    expect(Math.max(...r.world.elements.map((n, i) => Math.abs(n - world.elements[i])))).toBeLessThan(0.0001);
    expect(pixel([0, 1, 0.5], r.world, f)[0]).toBeCloseTo(pixel([0, 1, 0.5], world, f)[0], 3);
    expect(tapPixel(110, 70, { left: 10, top: 20, width: 200, height: 100 }, f)).toEqual([w / 2, h / 2]);
  });
it('rejects planar geometry and cameras without a calibrated projection', () => {
  const f = frame(600, 800);
  expect(() =>
    solveBuilding(
      cv,
      points.map(([x, y]) => [x, y, 0]),
      points.map(() => [1, 2]),
      f,
    ),
  ).toThrow(/奥行/);
  expect(() => intrinsics({ ...f, projection: new Matrix4() })).toThrow(/射影/);
});
it('only accepts finite metric profiles and local images', () => {
  expect(validateProfile(initial('campus')).measured).toBe(false);
  for (const bad of [
    { dimensions: [1, -1, 4] },
    { reference: 'https://invalid.test/photo.jpg' },
    { points: [{ name: 'bad', xyz: [NaN, 0, 0] }] },
  ])
    expect(() => validateProfile(Object.assign(initial('campus'), bad))).toThrow();
});
