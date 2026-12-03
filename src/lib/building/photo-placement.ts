// A still photo has no world pose. Use normalized image coordinates only.
import * as T from 'three';
import { verticalEdge } from './vertical-edge';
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
  const edgeButton = el<HTMLButtonElement>('photo-edge');
  edgeButton.disabled = true;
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
    for (const id of [
      'photo-edge',
      'photo-result',
      'photo-larger',
      'photo-smaller',
      'photo-turn',
      'photo-save',
    ])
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
    const cam = new T.OrthographicCamera(-aspect, aspect, 1, -1, 0.01, 2000);
    cam.position.z = 1000;
    const scene = new T.Scene(),
      pivot = new T.Group();
    const bounds = new T.Box3().setFromObject(model.root),
      size = bounds.getSize(new T.Vector3());
    model.root.position.sub(bounds.getCenter(new T.Vector3()));
    model.appearance(0.72, false);
    pivot.add(model.root);
    scene.add(pivot, new T.HemisphereLight(0xffffff, 0xb3bbc8, 2.3));
    const initialScale = Math.min((1.5 * aspect) / Math.hypot(size.x, size.z), 1.3 / size.y);
    const endpoints = verticalEdge(profile, 0);
    const lower = new T.Vector3(...endpoints[0].slice(2)).add(model.root.position);
    let picking = false,
      foot: T.Vector2 | null = null,
      upper: T.Vector2 | null = null;
    const values = { roll: 0, u: 0.5, v: 0.5, scale: 1, yaw: profile.model === 'gate' ? -72 : -24 };
    const draw = () => {
      pivot.position.set((values.u * 2 - 1) * aspect, 1 - values.v * 2, 0);
      pivot.rotation.set(0, T.MathUtils.degToRad(values.yaw), values.roll, 'ZYX');
      pivot.scale.setScalar(initialScale * values.scale);
      if (foot && upper) {
        const offset = lower.clone().multiplyScalar(pivot.scale.x).applyQuaternion(pivot.quaternion);
        pivot.position.x = foot.x - offset.x;
        pivot.position.y = foot.y - offset.y;
        values.u = (pivot.position.x / aspect + 1) * 0.5;
        values.v = (1 - pivot.position.y) * 0.5;
      }
      renderer!.render(scene, cam);
      ctx.drawImage(photo, 0, 0);
      if (!picking) ctx.drawImage(renderer!.domElement, 0, 0);
      if (picking && foot) {
        ctx.fillStyle = '#ffbd24';
        ctx.beginPath();
        ctx.arc(((foot.x / aspect + 1) * out.width) / 2, ((1 - foot.y) * out.height) / 2, 5, 0, 2 * Math.PI);
        ctx.fill();
      }
    };
    el('photo-edge').onclick = () => {
      picking = true;
      foot = upper = null;
      save.disabled = true;
      draw();
      say(
        'photo-hint',
        profile.model === 'gate'
          ? '水門の左から2番目の門柱を正面に入れ、手前左の縦辺の下端をタップ。'
          : '建物の正面左の縦の角を選び、その下端をタップ。',
      );
    };
    out.onclick = (e) => {
      const b = out.getBoundingClientRect();
      // The flex dialog may letterbox the canvas on short screens.
      const fit = Math.min(b.width / out.width, b.height / out.height);
      const width = out.width * fit, height = out.height * fit;
      const u = (e.clientX - b.left - (b.width - width) / 2) / width,
        v = (e.clientY - b.top - (b.height - height) / 2) / height;
      if (u < 0 || u > 1 || v < 0 || v > 1) return;
      if (picking) {
        const point = new T.Vector2((2 * u - 1) * aspect, 1 - 2 * v);
        if (!foot) {
          foot = point;
          draw();
          say('photo-hint', '同じ縦の角の上端をタップしてください。');
          return;
        }
        const dy = point.y - foot.y,
          dx = point.x - foot.x;
        if (dy < 0.06) {
          say('photo-hint', '下端より上にある、同じ角の上端をタップしてください。');
          return;
        }
        upper = point;
        picking = false;
        values.roll = -Math.atan2(dx, dy);
        values.scale = Math.hypot(dx, dy) / ((endpoints[1][3] - endpoints[0][3]) * initialScale);
        save.disabled = false;
        say('photo-hint', '上下の2点を合わせました。「向きを変える」で隣の壁を合わせ、記録してください。');
      } else {
        foot = upper = null;
        values.u = u;
        values.v = v;
      }
      draw();
    };
    for (const [id, k] of [
      ['photo-larger', 1.25],
      ['photo-smaller', 0.8],
    ] as const)
      el(id).onclick = () => {
        values.scale = T.MathUtils.clamp(values.scale * k, 0.02, 100);
        draw();
      };
    el('photo-turn').onclick = () => {
      values.yaw = (values.yaw + 15) % 360;
      draw();
    };
    save.onclick = () => {
      record({ ...values, edgeFit: foot && upper ? 1 : 0, width: out.width, height: out.height });
      dialog.close();
    };
    draw();
    edgeButton.disabled = false;
    save.disabled = false;
    say('photo-hint', 'モデルの中心を置く場所をタップし、建物の輪郭に合わせてください。');
  } catch {
    if (!closed) say('photo-hint', 'モデルを表示できません。閉じて通信を確認し、撮り直してください。');
  }
}
