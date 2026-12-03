import { Matrix4, Vector3 } from 'three';
import { guideVertices } from './camera-registration';
import { intrinsics, pixel, type Frame, type UV, type XYZ } from './geometry';
import type { Profile } from './profile';

// Source and pixels use the same normalized GLBs and guide views as guideVertices.
export function verticalEdge(p: Profile, side: number) {
  if (p.model === 'gate')
    return side === 0
      ? [
          [195.3275, 201.0837, 4.9916, 10.162, 42.3399],
          [190.1352, 137.4622, 4.9916, 31.5365, 42.3399],
        ]
      : [
          [211.3573, 198.8259, 4.9893, 10.162, 37.3373],
          [206.8638, 135.5497, 4.9893, 31.5365, 37.3373],
        ];
  if (p.model === 'campus') {
    const v = guideVertices.campus;
    return side === 0 ? [v[1], v[0]] : [v[3], v[2]];
  }
  const [w, h, d] = p.dimensions,
    x = ((side === 0 ? -1 : 1) * w) / 2;
  return [
    [0, 0, x, 0, d / 2],
    [0, 0, x, h, d / 2],
  ];
}

export function fitVerticalEdge(frame: Frame, taps: UV[], bottom: XYZ, height: number, yaw: number) {
  intrinsics(frame);
  const [a, b] = taps;
  if (b[1] >= a[1] || Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05 * Math.min(frame.width, frame.height))
    throw Error('同じ縦の角の下端、上端の順に、離れた2点をタップしてください。');
  const inv = frame.projection.clone().invert();
  const [lo, hi] = taps.map(([x, y]) =>
    new Vector3((2 * x) / frame.width - 1, 1 - (2 * y) / frame.height, 0)
      .applyMatrix4(inv)
      .transformDirection(frame.cameraWorld),
  );
  const dot = lo.dot(hi),
    denom = 1 - dot * dot;
  if (denom < 1e-8) throw Error('角に近づいて撮り直してください。');
  // Closest positive points on the two rays with the known vertical separation.
  const t0 = (height * (dot * hi.y - lo.y)) / denom,
    t1 = height * hi.y + dot * t0;
  if (!(height > 0 && t0 > 0 && t1 > 0)) throw Error('上下を確認して撮り直してください。');
  const bottomWorld = new Vector3()
    .setFromMatrixPosition(frame.cameraWorld)
    .addScaledVector(lo, t0 * 0.5)
    .addScaledVector(hi, t1 * 0.5);
  bottomWorld.y -= height * 0.5;
  const pose = rotateAboutFoot(bottomWorld, bottom, yaw);
  const top: XYZ = [bottom[0], bottom[1] + height, bottom[2]];
  const residual = Math.max(
    ...[bottom, top].map((v, i) => {
      const uv = pixel(v, pose, frame);
      return Math.hypot(uv[0] - taps[i][0], uv[1] - taps[i][1]);
    }),
  );
  if (residual > 0.015 * Math.min(frame.width, frame.height))
    throw Error('この2点は鉛直方向に並んでいません。同じ角で撮り直してください。');
  return { pose, bottomWorld, residual };
}
export function rotateAboutFoot(foot: Vector3, local: XYZ, yaw: number) {
  return new Matrix4()
    .makeRotationY(yaw)
    .setPosition(foot)
    .multiply(new Matrix4().makeTranslation(-local[0], -local[1], -local[2]));
}
