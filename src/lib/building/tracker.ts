import * as T from 'three';
import { withBase } from '../paths';
import type { CV, Frame } from './geometry';
export type Reality = {
  position: T.Vector3Like;
  rotation: { x: number; y: number; z: number; w: number };
  intrinsics: ArrayLike<number>;
  trackingStatus: string;
  trackingReason: string;
};
type Target = {
  name: string;
  position: T.Vector3Like;
  rotation: Reality['rotation'];
  scale: number;
  scaledWidth: number;
};
type VideoSize = { videoWidth: number; videoHeight: number };
type Module = {
  name: string;
  onStart?(size: VideoSize): void;
  onVideoSizeChange?(size: VideoSize): void;
  onUpdate?(e: { processCpuResult: { reality?: Reality } }): void;
  onRender?(): void;
  onCameraStatusChange?(e: { status: string; video?: HTMLVideoElement }): void;
  onException?(e: unknown): void;
  listeners?: { event: string; process(e: { detail: Target }): void }[];
};
type XR8 = {
  loadChunk(s: string): Promise<void>;
  addCameraPipelineModules(m: unknown[]): void;
  clearCameraPipelineModules(): void;
  run(o: object): void | Promise<void>;
  stop(): void;
  XrController: {
    configure(o: object): void;
    pipelineModule(): unknown;
    updateCameraProjectionMatrix(o: object): void;
  };
  GlTextureRenderer: { pipelineModule(): unknown };
  Threejs: { pipelineModule(): unknown; xrScene(): { scene: T.Scene; camera: T.PerspectiveCamera } };
};
type CvModule = CV & { then(fn: (c: CV) => void): void };
const win = window as typeof window & { XR8?: XR8; cv?: CvModule; THREE?: typeof T };
const loads = new Map<string, Promise<void>>();
function script(path: string) {
  const existing = loads.get(path);
  if (existing) return existing;
  const result = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.async = true;
    s.src = withBase('/lab/building/vendor/' + path);
    const fail = () => {
      clearTimeout(timer);
      s.remove();
      reject(Error('ライブラリを読み込めません。通信を確認して再試行してください。'));
    };
    const timer = setTimeout(fail, 45000);
    s.onerror = fail;
    s.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    document.head.append(s);
  }).catch((e) => {
    loads.delete(path);
    throw e;
  });
  loads.set(path, result);
  return result;
}
export async function loadCV(): Promise<{ cv: CV }> {
  await script('opencv.js');
  if (!win.cv) throw Error('OpenCVを読み込めません。');
  return new Promise((resolve) => win.cv!.then((cv) => resolve({ cv })));
}
export async function loadXR() {
  win.THREE = T;
  await script('xr/xr.js');
  if (!win.XR8)
    await new Promise<void>((ok, fail) => {
      const done = () => {
        clearTimeout(timer);
        ok();
      };
      const timer = setTimeout(() => {
        window.removeEventListener('xrloaded', done);
        fail(Error('XR8の準備が完了しません。'));
      }, 20000);
      window.addEventListener('xrloaded', done, { once: true });
    });
  const xr = win.XR8!;
  await xr.loadChunk('slam');
  return xr;
}
export function imageData(ref: HTMLCanvasElement) {
  const copy = document.createElement('canvas');
  copy.width = ref.width;
  copy.height = ref.height;
  const ctx = copy.getContext('2d')!;
  ctx.drawImage(ref, 0, 0);
  const pixels = ctx.getImageData(0, 0, copy.width, copy.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = Math.round(0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2]);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
  }
  ctx.putImageData(pixels, 0, 0);
  return {
    type: 'PLANAR',
    name: 'onsite',
    imagePath: copy.toDataURL('image/png'),
    properties: {
      top: 0,
      left: 0,
      width: copy.width,
      height: copy.height,
      originalWidth: copy.width,
      originalHeight: copy.height,
      isRotated: false,
    },
  };
}
export async function capabilities() {
  const nav = navigator as Navigator & { xr?: { isSessionSupported(mode: string): Promise<boolean> } };
  return {
    secure: window.isSecureContext,
    camera: !!navigator.mediaDevices?.getUserMedia,
    wasm: typeof WebAssembly === 'object',
    gl: !!document.createElement('canvas').getContext('webgl2'),
    webxr: (await nav.xr?.isSessionSupported('immersive-ar').catch(() => false)) ?? false,
  };
}
export function track(
  xr: XR8,
  canvas: HTMLCanvasElement,
  image: object | undefined,
  cb: {
    start(scene: T.Scene): void;
    video(): void;
    update(f: Frame | null, reason: string): void;
    render(): void;
    failure(s: string): void;
    target(t: Target): void;
    targetLost(): void;
  },
) {
  let epoch = 0,
    valid = false,
    active = true;
  const viewport = canvas.parentElement!;
  // XR8.Threejs writes buffer dimensions as inline CSS pixels. Keep the visible
  // rectangle independent and match the buffer aspect to the camera XR8 processes.
  function fit() {
    const scale = Math.min(viewport.clientWidth / canvas.width, viewport.clientHeight / canvas.height);
    viewport.style.setProperty('--aim-side', Math.min(canvas.width, canvas.height) * scale * 0.6 + 'px');
    canvas.style.setProperty('--feed-width', canvas.width * scale + 'px');
    canvas.style.setProperty('--feed-height', canvas.height * scale + 'px');
  }
  function videoSize(size?: VideoSize) {
    if (!active || !size || !(size.videoWidth > 0 && size.videoHeight > 0)) return;
    if (canvas.width !== size.videoWidth) canvas.width = size.videoWidth;
    if (canvas.height !== size.videoHeight) canvas.height = size.videoHeight;
    fit();
  }
  canvas.width = Math.max(1, viewport.clientWidth);
  canvas.height = Math.max(1, viewport.clientHeight);
  fit();
  const module: Module = {
    name: 'arv2-building',
    onVideoSizeChange: videoSize,
    onStart(size) {
      if (!active) return;
      videoSize(size);
      const { scene, camera } = xr.Threejs.xrScene();
      xr.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
      cb.start(scene);
      cb.video();
    },
    onUpdate({ processCpuResult }) {
      if (!active) return;
      const r = processCpuResult.reality;
      if (!r || r.trackingStatus !== 'NORMAL' || !r.position || !r.rotation || r.intrinsics?.length !== 16) {
        if (valid) epoch++;
        valid = false;
        cb.update(null, r?.trackingReason || 'LIMITED');
        return;
      }
      const projection = new T.Matrix4().fromArray(Array.from(r.intrinsics));
      const cameraWorld = new T.Matrix4().compose(
        new T.Vector3().copy(r.position),
        new T.Quaternion().copy(r.rotation),
        new T.Vector3(1, 1, 1),
      );
      if (![...projection.elements, ...cameraWorld.elements].every(Number.isFinite)) {
        if (valid) epoch++;
        valid = false;
        cb.update(null, 'LIMITED');
        return;
      }
      valid = true;
      cb.update({ projection, cameraWorld, width: canvas.width, height: canvas.height, epoch }, 'NORMAL');
    },
    onRender() {
      if (active) cb.render();
    },
    onCameraStatusChange({ status, video }) {
      if (status === 'hasVideo') videoSize(video);
      if (active && status === 'failed')
        cb.failure(
          '背面カメラを開けません。ブラウザのカメラ権限と、他のアプリが使用中かを確認してください。',
        );
    },
    onException(e) {
      if (active) cb.failure(String(e));
    },
    listeners: [
      ...['reality.imagefound', 'reality.imageupdated'].map((event) => ({
        event,
        process: ({ detail }: { detail: Target }) => {
          if (active && valid) cb.target(detail);
        },
      })),
      {
        event: 'reality.imagelost',
        process: () => {
          if (active) cb.targetLost();
        },
      },
    ],
  };
  xr.XrController.configure({
    scale: 'absolute',
    disableWorldTracking: false,
    imageTargetData: image ? [image] : [],
  });
  xr.clearCameraPipelineModules();
  xr.addCameraPipelineModules([
    xr.GlTextureRenderer.pipelineModule(),
    xr.XrController.pipelineModule(),
    xr.Threejs.pipelineModule(),
    module,
  ]);
  const observer = new ResizeObserver(fit);
  observer.observe(viewport);
  const stop = () => {
    active = false;
    observer.disconnect();
    try {
      xr.stop();
    } finally {
      xr.clearCameraPipelineModules();
    }
  };
  try {
    Promise.resolve(xr.run({ canvas })).catch((e) => {
      if (active) cb.failure(String(e));
    });
  } catch (e) {
    stop();
    throw e;
  }
  return stop;
}
