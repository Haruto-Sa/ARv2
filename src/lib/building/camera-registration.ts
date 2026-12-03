import * as T from 'three';
import type { Frame, UV, XYZ, Landmark } from './geometry';
import { corners, identityAdjust, type Profile } from './profile';

// Pixel in the 640 × 300 guide rendered from the shipped GLB, then its normalized mesh vertex in metres.
export const guideVertices: Record<'campus' | 'gate', number[][]> = {
  campus: [
    [84.5504, 109.1647, -34.8516, 6, 8.015],
    [90.3833, 145.9319, -34.8516, 0, 8.015],
    [576.9413, 208.1995, 34.5095, 6, 7.1244],
    [568.371, 254.3998, 34.5095, 0, 7.1244],
    [608.0358, 157.2624, 36.4765, 6, -8.015],
    [599.6942, 198.8504, 36.4765, 0, -8.015],
    [141.9543, 77.4554, -36.4765, 6, -7.1244],
  ],
  gate: [
    [51.869, 133.0672, -11.9739, 31.312, 81.8952],
    [75.3511, 154.1397, -17.3185, 21.3786, 76.5116],
    [185.202, 118.3114, -12.5105, 31.312, 41.5562],
    [216.0355, 165.6391, -4.7729, 16.8529, 33.7883],
    [332.3458, 100.8523, 4.8472, 38.3122, -2.5142],
    [435.2512, 137.654, -4.8754, 16.8529, -44.6558],
    [546.5873, 100.429, 4.8685, 30.112, -82.0133],
  ],
};
export function cameraPoints(p: Profile): Landmark[] {
  if (p.model === 'box') return corners(p.dimensions);
  return guideVertices[p.model].map((v, i) => ({
    name: '見本の丸 ' + (i + 1),
    xyz: v.slice(2) as XYZ,
    check: i === 6,
  }));
}

function pointAtDepth(frame: Frame, uv: UV, depth: number) {
  const ray = new T.Vector3(uv[0] * 2 - 1, 1 - uv[1] * 2, 0).applyMatrix4(frame.projection.clone().invert());
  return ray.multiplyScalar(-depth / ray.z).applyMatrix4(frame.cameraWorld);
}
export function previewPlacement(
  frame: Frame,
  bounds: T.Box3,
  model: Profile['model'],
  uv: UV,
  distanceFactor: number,
  turn: number,
) {
  const size = bounds.getSize(new T.Vector3()),
    center = bounds.getCenter(new T.Vector3());
  const depth =
    Math.max(Math.max(size.x, size.z) * frame.projection.elements[0], size.y * frame.projection.elements[5]) /
      1.35 +
    Math.min(size.x, size.z) / 2;
  const forward = new T.Vector3(0, 0, -1).transformDirection(frame.cameraWorld);
  const yaw =
    Math.atan2(-forward.x, -forward.z) -
    (model === 'gate' ? Math.atan2(1, 0.32) : Math.atan2(0.48, 1)) +
    turn;
  const position = pointAtDepth(frame, uv, depth * distanceFactor);
  return new T.Matrix4()
    .makeRotationY(yaw)
    .setPosition(position)
    .multiply(new T.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
}

export function cameraCrop(source: HTMLCanvasElement | HTMLVideoElement) {
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!w || !h) throw Error('カメラ映像を待ってから撮影してください。');
  const side = Math.max(1, Math.round(Math.min(w, h) * 0.6)),
    crop = document.createElement('canvas');
  crop.width = crop.height = Math.min(640, side);
  crop
    .getContext('2d')!
    .drawImage(source, (w - side) / 2, (h - side) / 2, side, side, 0, 0, crop.width, crop.height);
  return crop;
}

// Register the central crop against the provisional model plane. Single-view depth is an estimate.
export function captureTarget(
  feed: HTMLCanvasElement,
  frame: Frame,
  world: T.Matrix4,
  root: T.Object3D,
  bounds: T.Box3,
) {
  const center = pointAtDepth(frame, [0.5, 0.5], 1),
    camera = new T.Vector3().setFromMatrixPosition(frame.cameraWorld);
  const ray = new T.Raycaster(camera, center.clone().sub(camera).normalize());
  const hit = ray.intersectObject(root, true).find((hit) => hit.object instanceof T.Mesh);
  const inverseCamera = frame.cameraWorld.clone().invert();
  const depth = -(hit?.point.clone() ?? bounds.getCenter(new T.Vector3()).applyMatrix4(world)).applyMatrix4(
    inverseCamera,
  ).z;
  if (!(depth > 0)) throw Error('モデルを画面中央に置いてから撮影してください。');
  const side = Math.max(1, Math.round(Math.min(feed.width, feed.height) * 0.6));
  const crop = cameraCrop(feed);
  const pose = frame.cameraWorld.clone().setPosition(pointAtDepth(frame, [0.5, 0.5], depth));
  const relative = world.clone().invert().multiply(pose);
  const angles = new T.Euler().setFromRotationMatrix(relative, 'YXZ'),
    t = new T.Vector3().setFromMatrixPosition(relative);
  return {
    crop,
    target: {
      image: crop.toDataURL('image/jpeg', 0.92),
      width: (2 * depth * side) / (frame.width * frame.projection.elements[0]),
      modelFromTarget: {
        ...identityAdjust(),
        x: t.x,
        y: t.y,
        z: t.z,
        yaw: T.MathUtils.radToDeg(angles.y),
        pitch: T.MathUtils.radToDeg(angles.x),
        roll: T.MathUtils.radToDeg(angles.z),
      },
    },
  };
}
