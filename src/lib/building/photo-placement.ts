// A still photo has no world pose. Use normalized image coordinates only.
import * as T from 'three';
import { modelFor } from './model';
import type { Profile } from './profile';
import { el, say } from './editor';

export async function fitPhoto(
  source: HTMLCanvasElement | HTMLVideoElement,
  profile: Profile,
  record: (values: Record<string, number>) => void,
) {
  const dialog = el<HTMLDialogElement>('photo-placement'),
    out = el<HTMLCanvasElement>('photo-result');
  const save = el<HTMLButtonElement>('photo-save'),
    ctx = out.getContext('2d')!;
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!w || !h) throw Error('映像を待って撮り直してください。');
  const photo = document.createElement('canvas'),
    ratio = Math.min(1, 960 / Math.max(w, h));
  out.width = photo.width = Math.round(w * ratio);
  out.height = photo.height = Math.round(h * ratio);
  photo.getContext('2d')!.drawImage(source, 0, 0, photo.width, photo.height);
  ctx.drawImage(photo, 0, 0);
  save.disabled = true;
  say('photo-hint', '写真を撮りました。モデルを読み込んでいます。');
  dialog.showModal();
  let closed = false,
    renderer: T.WebGLRenderer | undefined,
    model: Awaited<ReturnType<typeof modelFor>> | undefined;
  dialog.onclose = () => {
    closed = true;
    model?.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
    ctx.clearRect(0, 0, out.width, out.height);
    for (const id of ['photo-result', 'photo-larger', 'photo-smaller', 'photo-turn', 'photo-save'])
      el(id).onclick = null;
  };
  el('photo-close').onclick = () => dialog.close();
  try {
    const loaded = await modelFor(profile);
    if (closed || !dialog.open) {
      loaded.dispose();
      return;
    }
    model = loaded;
    renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(out.width, out.height, false);
    const aspect = out.width / out.height;
    const cam = new T.OrthographicCamera(-aspect, aspect, 1, -1, 0.01, 20);
    cam.position.z = 8;
    const scene = new T.Scene(),
      pivot = new T.Group();
    const bounds = new T.Box3().setFromObject(model.root),
      size = bounds.getSize(new T.Vector3());
    model.root.position.sub(bounds.getCenter(new T.Vector3()));
    model.appearance(0.72, false);
    pivot.add(model.root);
    scene.add(pivot, new T.HemisphereLight(0xffffff, 0xb3bbc8, 2.3));
    const initialScale = Math.min((1.5 * aspect) / Math.hypot(size.x, size.z), 1.3 / size.y);
    const values = { u: 0.5, v: 0.5, scale: 1, yaw: profile.model === 'gate' ? -72 : -24 };
    const draw = () => {
      pivot.position.set((values.u * 2 - 1) * aspect, 1 - values.v * 2, 0);
      pivot.rotation.y = T.MathUtils.degToRad(values.yaw);
      pivot.scale.setScalar(initialScale * values.scale);
      renderer!.render(scene, cam);
      ctx.drawImage(photo, 0, 0);
      ctx.drawImage(renderer!.domElement, 0, 0);
    };
    out.onclick = (e) => {
      const b = out.getBoundingClientRect();
      values.u = (e.clientX - b.left) / b.width;
      values.v = (e.clientY - b.top) / b.height;
      draw();
    };
    for (const [id, k] of [
      ['photo-larger', 1.25],
      ['photo-smaller', 0.8],
    ] as const)
      el(id).onclick = () => {
        values.scale = T.MathUtils.clamp(values.scale * k, 0.2, 4);
        draw();
      };
    el('photo-turn').onclick = () => {
      values.yaw = (values.yaw + 15) % 360;
      draw();
    };
    save.onclick = () => {
      record({ ...values, width: out.width, height: out.height });
      dialog.close();
    };
    draw();
    save.disabled = false;
    say('photo-hint', 'モデルの中心を置く場所をタップし、建物の輪郭に合わせてください。');
  } catch {
    if (!closed) say('photo-hint', 'モデルを表示できません。閉じて通信を確認し、撮り直してください。');
  }
}
