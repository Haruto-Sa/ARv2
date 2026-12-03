import { describe, it, expect } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { pixel, type Frame, type XYZ } from './geometry';
import { verticalEdge, fitVerticalEdge, rotateAboutFoot } from './vertical-edge';
import { initial } from './profile';
describe('two camera taps on a vertical model edge', () => {
  for (const site of ['campus', 'miyako'])
    for (const side of [0, 1])
      it(site + ' edge ' + side + ' retains its foot when yaw changes', () => {
        const cam = new PerspectiveCamera(64, 0.62, 0.1, 1000);
        cam.position.set(1, 1.6, 4);
        cam.lookAt(0, 3, -14);
        cam.updateMatrixWorld();
        const f: Frame = {
          cameraWorld: cam.matrixWorld,
          projection: cam.projectionMatrix,
          width: 620,
          height: 1000,
          epoch: 1,
        };
        const [a, b] = verticalEdge(initial(site), side).map((v) => v.slice(2) as XYZ);
        const foot = new Vector3(-2, 0.1, -18),
          pose = rotateAboutFoot(foot, a, 0.4);
        const taps = [pixel(a, pose, f), pixel(b, pose, f)];
        const fit = fitVerticalEdge(f, taps, a, b[1] - a[1], 0.4);
        expect(fit.bottomWorld.distanceTo(foot)).toBeLessThan(1e-6);
        expect(fit.residual).toBeLessThan(1e-6);
        expect(
          new Vector3(...a).applyMatrix4(rotateAboutFoot(fit.bottomWorld, a, -0.8)).distanceTo(foot),
        ).toBeLessThan(1e-6);
        expect(() => fitVerticalEdge(f, [taps[1], taps[0]], a, b[1] - a[1], 0)).toThrow();
        expect(() =>
          fitVerticalEdge(f, [taps[0], [taps[1][0] + 140, taps[1][1]]], a, b[1] - a[1], 0),
        ).toThrow();
      });
});
