import type { Landmark, XYZ } from './geometry';
export type Model = 'box' | 'gate' | 'campus';
export type Adjust = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
};
export const identityAdjust = (): Adjust => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 });
export type Profile = {
  version: 1;
  name: string;
  model: Model;
  dimensions: XYZ;
  measured: boolean;
  points: Landmark[];
  adjust: Adjust;
  target?: { image: string; width: number; modelFromTarget: Adjust };
  reference?: string;
};
export function corners([w, h, d]: XYZ): Landmark[] {
  return [
    ['正面・左下', -w / 2, 0, d / 2],
    ['正面・右下', w / 2, 0, d / 2],
    ['正面・左上', -w / 2, h, d / 2],
    ['正面・右上', w / 2, h, d / 2],
    ['右側面・奥の下', w / 2, 0, -d / 2],
    ['右側面・奥の上', w / 2, h, -d / 2],
    ['正面・上辺中央（検証）', 0, h, d / 2],
  ].map(([name, x, y, z], i) => ({
    name: String(name),
    xyz: [Number(x), Number(y), Number(z)],
    check: i === 6,
  }));
}
export function initial(site: string): Profile {
  const gate = site === 'miyako';
  return {
    version: 1,
    name: gate ? '閉伊川水門' : '第二地域連携棟',
    model: gate ? 'gate' : 'box',
    dimensions: [2, 2, 1],
    measured: false,
    points: gate ? [] : corners([2, 2, 1]),
    adjust: identityAdjust(),
  };
}
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const xyz = (p: unknown): boolean => Array.isArray(p) && p.length === 3 && p.every(finite);
export function validateProfile(p: Profile): Profile {
  const adjust = (a: Adjust) =>
    a && Object.keys(identityAdjust()).every((k) => finite(a[k as keyof Adjust])) && a.scale > 0;
  const image = (s: unknown) =>
    typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(s) && s.length < 8_000_000;
  if (
    !p ||
    p.version !== 1 ||
    !['box', 'gate', 'campus'].includes(p.model) ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    typeof p.measured !== 'boolean' ||
    !xyz(p.dimensions) ||
    !p.dimensions.every((n) => n > 0) ||
    !adjust(p.adjust) ||
    !Array.isArray(p.points) ||
    p.points.length > 24 ||
    !p.points.every(
      (l) =>
        l &&
        typeof l.name === 'string' &&
        l.name.trim() &&
        xyz(l.xyz) &&
        (l.check === undefined || typeof l.check === 'boolean'),
    ) ||
    (p.reference !== undefined && !image(p.reference)) ||
    (p.target &&
      (!image(p.target.image) ||
        !finite(p.target.width) ||
        p.target.width <= 0 ||
        !adjust(p.target.modelFromTarget) ||
        p.target.modelFromTarget.scale !== 1))
  )
    throw Error('設定の寸法・点・画像形式を確認してください。');
  return p;
}
