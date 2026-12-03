import { describe, expect, it } from 'vitest';
import { baselineFov, cornerError, focalPixels, measureWidth, widthErrorPercent } from './cameraCalibration';
import { sameView } from './cameraFrame';

const view = {width: 390, height: 844};
describe('camera field experiment', () => {
  it('recovers a known effective lens angle and predicts a held-out width', () => {
    const focal = focalPixels(view.height, 52);
    const span = focal * 29.7 / 120;
    const { fov } = measureWidth({x: 90,y: 300}, {x: 90 + span,y: 300}, 29.7, 120, view);
    expect(fov).toBeCloseTo(52);
    const otherSpan = focal * 29.7 / 180;
    expect(widthErrorPercent(otherSpan, 29.7, 180, view.height, fov)).toBeCloseTo(0);
    expect(widthErrorPercent(otherSpan, 29.7, 180, view.height, baselineFov)).toBeLessThan(-15);
    expect(widthErrorPercent(otherSpan, 29.7, 180, view.height, 40)).toBeGreaterThan(0);
  });

  it('counts a bad measurement against calibration on a nominal 60 degree camera', () => {
    const measuredSpan = focalPixels(view.height, 60) * 30 / 100;
    const { fov } = measureWidth({x: 40,y: 200}, {x: 40 + measuredSpan,y: 200}, 30, 110, view);
    const checkSpan = focalPixels(view.height, 60) * 30 / 160;
    expect(widthErrorPercent(checkSpan, 30, 160, view.height, baselineFov)).toBeCloseTo(0);
    expect(widthErrorPercent(checkSpan, 30, 160, view.height, fov)).toBeCloseTo(10);
  });

  it('rejects reversed, tiny or sloping edges and invalid physical lengths', () => {
    const left = {x: 50, y: 250};
    for (const right of [{x: 20,y: 250}, {x: 55,y: 250}, {x: 200,y: 310}]) {
      expect(() => measureWidth(left, right, 30, 100, view)).toThrow();
    }
    expect(() => measureWidth(left, {x: 200,y: 250}, 30, 0, view)).toThrow();
  });

  it('reports CSS pixel residuals independent of device pixel ratio', () => {
    expect(cornerError({x: 50,y: 50}, {x: 47,y: 54}, view)).toMatchObject({dxPx:-3,dyPx:4,distancePx:5});
  });

  it('invalidates a measurement after a change of crop, rotation, track or zoom', () => {
    const camera = {...view,videoWidth: 1280,videoHeight: 720,angle: 0,zoom: 1,trackId: 'a'};
    expect(sameView(camera, {...camera})).toBe(true);
    for (const change of [{width: 844}, {videoHeight: 1080}, {angle: 90}, {zoom: 2}, {trackId:'b'}]) {
      expect(sameView(camera, {...camera,...change})).toBe(false);
    }
  });
});
