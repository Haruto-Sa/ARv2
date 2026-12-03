import { baselineFov } from './cameraCalibration';

type Optics = { setPreviewCovered(covered: boolean): void; readonly verticalFov: number; setVerticalFov(degrees: number): void; renderSnapshot(): HTMLCanvasElement };
export type ExperimentCamera = { readonly cameraFeed: HTMLVideoElement | null } & Partial<Optics>;

export function cameraView(scene: ExperimentCamera) {
  const video = scene.cameraFeed;
  const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
  if (!video || !track || track.readyState !== 'live' || video.readyState < 2 || !video.videoWidth) {
    throw Error('カメラ映像が届いてから試してください。');
  }
  const settings: MediaTrackSettings & { zoom?: number } = track.getSettings();
  return {width: innerWidth, height: innerHeight, videoWidth: video.videoWidth, videoHeight: video.videoHeight,
    angle: screen.orientation?.angle ?? (window as Window & {orientation?: number}).orientation ?? 0,
    zoom: settings.zoom ?? null, trackId: track.id};
}

export type CameraView = ReturnType<typeof cameraView>;

export function sameView(a: CameraView, b: CameraView) {
  return a.width === b.width && a.height === b.height && a.videoWidth === b.videoWidth && a.videoHeight === b.videoHeight
    && a.angle === b.angle && a.zoom === b.zoom && a.trackId === b.trackId;
}

export function captureFrames(scene: ExperimentCamera, video: HTMLVideoElement, view: CameraView, compareFov?: number) {
  const raw = document.createElement('canvas');
  raw.width = view.width;
  raw.height = view.height;
  const ctx = raw.getContext('2d');
  if (!ctx) throw Error('この端末では静止画を表示できません。');
  const cover = Math.max(view.width / view.videoWidth, view.height / view.videoHeight);
  const w = view.videoWidth * cover, h = view.videoHeight * cover;
  ctx.drawImage(video, (view.width - w) / 2, (view.height - h) / 2, w, h);
  const frames = [raw];
  if (compareFov !== undefined) {
    if (!scene.setVerticalFov || !scene.renderSnapshot || scene.verticalFov === undefined) throw Error('モデルを固定してから測ってください。');
    const original = scene.verticalFov;
    try {
      for (const fov of [baselineFov, compareFov]) {
        scene.setVerticalFov(fov);
        const frame = raw.cloneNode() as HTMLCanvasElement;
        const layer = frame.getContext('2d')!;
        layer.drawImage(raw, 0, 0);
        layer.drawImage(scene.renderSnapshot(), 0, 0, view.width, view.height);
        frames.push(frame);
      }
    } finally { scene.setVerticalFov(original); }
  }
  return frames;
}
