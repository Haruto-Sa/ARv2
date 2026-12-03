import { Matrix4 } from 'three';
import { intrinsics, type CV, type Frame, type UV } from './geometry';

// A rectified, measured plane in the physical scene. A homography alone has no metric scale.
export function matchPlane(
  cv: CV,
  reference: HTMLCanvasElement,
  current: HTMLCanvasElement,
  widthM: number,
  frame: Frame,
) {
  const owned: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(v: T) => {
    owned.push(v);
    return v;
  };
  try {
    const detector = keep(new cv.ORB()),
      mask = keep(new cv.Mat());
    function features(canvas: HTMLCanvasElement) {
      const m = keep(cv.imread(canvas)),
        gray = keep(new cv.Mat()),
        kp = keep(new cv.KeyPointVector()),
        desc = keep(new cv.Mat());
      cv.cvtColor(m, gray, cv.COLOR_RGBA2GRAY);
      detector.detectAndCompute(gray, mask, kp, desc);
      if (desc.rows < 12) throw Error('模様が足りません。文字や角の多い面を映してください。');
      return { kp, desc };
    }
    const a = features(reference),
      b = features(current),
      pairs = keep(new cv.DMatchVectorVector());
    const matcher = keep(new cv.BFMatcher(cv.NORM_HAMMING, false));
    matcher.knnMatch(a.desc, b.desc, pairs, 2);
    const src: UV[] = [],
      dst: UV[] = [],
      seen = new Set<number>();
    for (let i = 0; i < pairs.size(); i++) {
      const pair = pairs.get(i);
      try {
        if (pair.size() < 2) continue;
        const m = pair.get(0);
        if (m.distance >= 0.72 * pair.get(1).distance || seen.has(m.trainIdx)) continue;
        seen.add(m.trainIdx);
        const p = a.kp.get(m.queryIdx).pt,
          q = b.kp.get(m.trainIdx).pt;
        src.push([p.x, p.y]);
        dst.push([q.x, q.y]);
      } finally {
        pair.delete();
      }
    }
    if (src.length < 12) throw Error('参照面が見つかりません。');
    const mat = (xy: UV[]) => keep(cv.matFromArray(xy.length, 1, cv.CV_32FC2, xy.flat()));
    const good = keep(new cv.Mat());
    keep(cv.findHomography(mat(src), mat(dst), cv.RANSAC, 3, good));
    const ids = src.map((_, i) => i).filter((i) => good.data[i]);
    const span = (axis: 0 | 1) =>
      Math.max(...ids.map((i) => src[i][axis])) - Math.min(...ids.map((i) => src[i][axis]));
    if (
      ids.length < 10 ||
      ids.length < src.length * 0.55 ||
      span(0) < reference.width * 0.3 ||
      span(1) < reference.height * 0.3
    )
      throw Error('一致点が局所に集中しています。参照面全体を映してください。');
    const obj = keep(
      cv.matFromArray(
        ids.length,
        1,
        cv.CV_64FC3,
        ids.flatMap((i) => [
          (src[i][0] / reference.width - 0.5) * widthM,
          ((0.5 - src[i][1] / reference.height) * widthM * reference.height) / reference.width,
          0,
        ]),
      ),
    );
    const img = mat(
      ids.map((i) => [
        (dst[i][0] * frame.width) / current.width,
        (dst[i][1] * frame.height) / current.height,
      ]),
    );
    const k = keep(cv.matFromArray(3, 3, cv.CV_64F, intrinsics(frame))),
      d = keep(new cv.Mat()),
      r = keep(new cv.Mat()),
      t = keep(new cv.Mat()),
      rot = keep(new cv.Mat());
    if (
      !cv.solvePnP(obj, img, k, d, r, t, false, cv.SOLVEPNP_IPPE) ||
      !cv.solvePnP(obj, img, k, d, r, t, true, cv.SOLVEPNP_ITERATIVE)
    )
      throw Error('平面の姿勢を復元できません。');
    cv.Rodrigues(r, rot);
    const v = rot.data64F,
      u = t.data64F;
    if (![...v, ...u].every(Number.isFinite) || u[2] <= 0 || v[2] * u[0] + v[5] * u[1] + v[8] * u[2] >= 0)
      throw Error('参照面の表裏または奥行きが不定です。');
    const world = frame.cameraWorld
      .clone()
      .multiply(new Matrix4().makeScale(1, -1, -1))
      .multiply(
        new Matrix4().set(v[0], v[1], v[2], u[0], v[3], v[4], v[5], u[1], v[6], v[7], v[8], u[2], 0, 0, 0, 1),
      );
    return { world, inliers: ids.length };
  } finally {
    for (const v of owned.reverse()) v.delete();
  }
}
export async function raster(src: string, max = 640) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas'),
    s = Math.min(1, max / Math.max(img.width, img.height));
  c.width = Math.max(1, Math.round(img.width * s));
  c.height = Math.max(1, Math.round(img.height * s));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
export async function localImage(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16_000_000)
    throw Error('16MB以内のPNG・JPEG・WebPを選んでください。');
  const url = URL.createObjectURL(file);
  try {
    return (await raster(url, 1280)).toDataURL('image/jpeg', 0.92);
  } finally {
    URL.revokeObjectURL(url);
  }
}
