export type Point = { x: number; y: number };
export const baselineFov = 60;

export function focalPixels(height: number, fov: number): number {
  return height / (2 * Math.tan(fov * Math.PI / 360));
}

// Width and distance use the same physical units. Pixels refer to the displayed camera crop.
export function measureWidth(left: Point, right: Point, width: number, distance: number, view: {width: number; height: number}) {
  if (![width, distance, view.width, view.height].every(n => Number.isFinite(n) && n > 0)) {
    throw Error('実測した幅と、レンズから紙までの距離を正の数で入力してください。');
  }
  const span = right.x - left.x;
  if (span < Math.max(32, view.width * 0.10) || Math.abs(right.y - left.y) > span * 0.10) {
    throw Error('紙を水平にして画面に大きく映し、同じ辺の左端、右端の順で選んでください。');
  }
  const focal = span * distance / width;
  const fov = 360 / Math.PI * Math.atan(view.height / (2 * focal));
  if (!(fov >= 20 && fov <= 125)) throw Error('画角を推定できません。単位と撮影距離を確認してください。');
  return { span, fov };
}

export function widthErrorPercent(span: number, width: number, distance: number, height: number, fov: number) {
  return 100 * (focalPixels(height, fov) * width / distance - span) / span;
}

export function cornerError(real: Point, model: Point, view: {width: number; height: number}) {
  return {
    dxPx: model.x - real.x, dyPx: model.y - real.y,
    distancePx: Math.hypot(model.x - real.x, model.y - real.y),
    screenWidthPercent: 100 * Math.hypot(model.x - real.x, model.y - real.y) / view.width,
  };
}
