import { describe, expect, it } from 'vitest';
import { cameraBearing, makeIndoorAnchor } from './indoorPlacement';
import { calcDistanceMeters, calcBearing } from '../geo/geodesy';

describe('屋内の地理アンカー', () => {
  it.each([0, 90, 180, 270])('緯度35度で方位 %s° の4m先を求める', (bearing) => {
    const p = makeIndoorAnchor(35, 139, bearing, 3);
    expect(calcDistanceMeters(35, 139, p.lat, p.lon)).toBeCloseTo(4, 4);
    const direction = calcBearing(35, 139, p.lat, p.lon);
    expect(Math.abs(((direction - bearing + 540) % 360) - 180)).toBeLessThan(0.001);
  });
  const sample = { alpha: 270, beta: 90, gamma: 0, absolute: true } as DeviceOrientationEvent;
  it('背面カメラの水平方位を使い、相対方位や真下を除外する', () => {
    expect(cameraBearing(sample, 0)).toBeCloseTo(90);
    expect(cameraBearing({ ...sample, absolute: false }, 0)).toBeNull();
    expect(cameraBearing({ ...sample, beta: 0 }, 0)).toBeNull();
    expect(cameraBearing({ ...sample, webkitCompassHeading: 0 }, 0)).toBe(0);
    expect(cameraBearing({ ...sample, webkitCompassHeading: 350 }, 90)).toBe(80);
  });
});
