import { Matrix4, Vector3 } from 'three';
import type * as OpenCV from '@techstark/opencv-js';
export type CV = typeof OpenCV;
export type XYZ = [number, number, number];
export type UV = [number, number];
export type Landmark = { name: string; xyz: XYZ; check?: boolean };
export type Frame = {
  projection: Matrix4;
  cameraWorld: Matrix4;
  width: number;
  height: number;
  epoch: number;
};
export function intrinsics(f: Frame) {
  const p = f.projection.elements;
  if (
    ![...p, f.width, f.height].every(Number.isFinite) ||
    p[0] <= 0 ||
    p[5] <= 0 ||
    f.width <= 0 ||
    f.height <= 0 ||
    Math.abs(p[11] + 1) > 1e-5 ||
    Math.abs(p[1]) + Math.abs(p[4]) > 1e-5
  )
    throw Error('カメラの射影行列を取得できません。端末の向きを固定して再取得してください。');
  return [
    (p[0] * f.width) / 2,
    0,
    ((1 - p[8]) * f.width) / 2,
    0,
    (p[5] * f.height) / 2,
    ((1 + p[9]) * f.height) / 2,
    0,
    0,
    1,
  ];
}
export function pixel(point: XYZ, model: Matrix4, f: Frame): UV {
  const v = new Vector3(...point).applyMatrix4(model).applyMatrix4(f.cameraWorld.clone().invert());
  if (v.z >= 0) throw Error('点がカメラの背後です。');
  v.applyMatrix4(f.projection);
  return [((1 + v.x) * f.width) / 2, ((1 - v.y) * f.height) / 2];
}
export function tapPixel(
  clientX: number,
  clientY: number,
  box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  f: Frame,
): UV {
  return [((clientX - box.left) * f.width) / box.width, ((clientY - box.top) * f.height) / box.height];
}
// Largest tetrahedron relative to the cloud diameter. Plane-only building taps are ambiguous.
function hasDepth(points: XYZ[]) {
  const ps = points.map((p) => new Vector3(...p));
  let diameter = 0,
    volume = 0;
  for (const a of ps) for (const b of ps) diameter = Math.max(diameter, a.distanceTo(b));
  for (let i = 1; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++) {
      const normal = ps[i].clone().sub(ps[0]).cross(ps[j].clone().sub(ps[0]));
      for (let k = j + 1; k < ps.length; k++)
        volume = Math.max(volume, Math.abs(normal.dot(ps[k].clone().sub(ps[0]))));
    }
  return diameter > 0 && volume / diameter ** 3 > 0.00015;
}
export function solveBuilding(cv: CV, points: XYZ[], taps: UV[], f: Frame) {
  if (points.length < 6 || points.length > 12 || points.length !== taps.length || !hasDepth(points))
    throw Error('奥行きの異なる6〜12点を選んでください。平面に集中した点では確定できません。');
  const K = intrinsics(f),
    limit = Math.max(2, Math.min(f.width, f.height) * 0.006);
  const mats: OpenCV.Mat[] = [];
  const keep = (m: OpenCV.Mat) => {
    mats.push(m);
    return m;
  };
  try {
    const obj = keep(cv.matFromArray(points.length, 1, cv.CV_64FC3, points.flat()));
    const img = keep(cv.matFromArray(taps.length, 1, cv.CV_64FC2, taps.flat()));
    const k = keep(cv.matFromArray(3, 3, cv.CV_64F, K)),
      dist = keep(new cv.Mat());
    const r = keep(new cv.Mat()),
      t = keep(new cv.Mat()),
      inliers = keep(new cv.Mat()),
      rot = keep(new cv.Mat());
    const ok = cv.solvePnPRansac(
      obj,
      img,
      k,
      dist,
      r,
      t,
      false,
      200,
      limit,
      0.995,
      inliers,
      cv.SOLVEPNP_EPNP,
    );
    const ids = Array.from(inliers.data32S);
    if (
      !ok ||
      ids.length < Math.max(6, Math.ceil(0.75 * points.length)) ||
      !hasDepth(ids.map((i) => points[i]))
    )
      throw Error('対応点の一致不足です。奥行きとタップ順を確認してください。');
    const goodObj = keep(
      cv.matFromArray(
        ids.length,
        1,
        cv.CV_64FC3,
        ids.flatMap((i) => points[i]),
      ),
    );
    const goodImg = keep(
      cv.matFromArray(
        ids.length,
        1,
        cv.CV_64FC2,
        ids.flatMap((i) => taps[i]),
      ),
    );
    if (!cv.solvePnP(goodObj, goodImg, k, dist, r, t, true, cv.SOLVEPNP_ITERATIVE))
      throw Error('姿勢推定が収束しません。');
    cv.Rodrigues(r, rot);
    const a = rot.data64F,
      b = t.data64F;
    const cvPose = new Matrix4().set(
      a[0],
      a[1],
      a[2],
      b[0],
      a[3],
      a[4],
      a[5],
      b[1],
      a[6],
      a[7],
      a[8],
      b[2],
      0,
      0,
      0,
      1,
    );
    const world = f.cameraWorld
      .clone()
      .multiply(new Matrix4().makeScale(1, -1, -1))
      .multiply(cvPose);
    const residuals = points.map((p, i) => {
      const uv = pixel(p, world, f);
      return Math.hypot(uv[0] - taps[i][0], uv[1] - taps[i][1]);
    });
    const rms = Math.sqrt(ids.reduce((s, i) => s + residuals[i] ** 2, 0) / ids.length);
    if (!Number.isFinite(rms) || rms > limit) throw Error('再投影誤差が大きいため再取得してください。');
    return { world, rms, inliers: ids, residuals };
  } finally {
    mats.forEach((m) => m.delete());
  }
}
