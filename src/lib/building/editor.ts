import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  corners,
  initial,
  validateProfile,
  identityAdjust,
  type Adjust,
  type Profile,
  type Model,
} from './profile';
import { withBase } from '../paths';
import { localImage, raster } from './natural';
import { download, put, read } from './recorder';
import { modelFor } from './model';
import type { XYZ } from './geometry';
export const el = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
export const input = (id: string) => el<HTMLInputElement>(id);
export const sel = (id: string) => el<HTMLSelectElement>(id);
export const say = (id: string, msg: string) => {
  const output = el(id);
  if (output.textContent !== msg) output.textContent = msg;
};
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function act(id: string, fn: () => unknown) {
  el(id).onclick = () => {
    Promise.resolve()
      .then(fn)
      .catch((e) => say(el('stage').hidden ? 'message' : 'guide', message(e)));
  };
}
export function adjustment(prefix: string): Adjust {
  const a = identityAdjust();
  for (const k of Object.keys(a) as (keyof Adjust)[])
    if (el(prefix + k)) a[k] = input(prefix + k).valueAsNumber;
  if (!Object.values(a).every(Number.isFinite) || a.scale <= 0)
    throw Error('調整値は数値、倍率は正の値を入力してください。');
  return a;
}
export function fillAdjust(prefix: string, a: Adjust) {
  for (const [k, v] of Object.entries(a)) if (el(prefix + k)) input(prefix + k).value = String(v);
}
export function editor(onModelLoaded: () => void) {
  let profile = initial('campus'),
    targetImage: string | undefined,
    reference: string | undefined;
  const text = el<HTMLTextAreaElement>('points');
  const line = (p: Profile['points'][number]) => [p.name, ...p.xyz, p.check ? 'check' : 'fit'].join(', ');
  const dims = () => [0, 1, 2].map((i) => input('dim' + i).valueAsNumber) as XYZ;
  const show = (p: Profile) => {
    profile = p;
    input('name').value = p.name;
    sel('model').value = p.model;
    onModelLoaded();
    p.dimensions.forEach((n, i) => (input('dim' + i).value = String(n)));
    input('measured').checked = p.measured;
    text.value = p.points.map(line).join('\n');
    targetImage = p.target?.image;
    say('target-preset-status', '');
    el('front-target').hidden = p.model !== 'box';
    say('target-status', targetImage ? 'ターゲット登録済み' : '画像未登録');
    input('target-width').value = String(p.target?.width ?? '');
    fillAdjust('target-', p.target?.modelFromTarget ?? identityAdjust());
    reference = p.reference;
    const img = el<HTMLImageElement>('reference');
    img.hidden = !reference;
    if (reference) img.src = reference;
    else img.removeAttribute('src');
    input('photo').value = input('target-file').value = '';
  };
  const get = (): Profile => {
    const points = text.value
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        const fields = l.split(',').map((v) => v.trim());
        if (
          fields.length !== 5 ||
          !['fit', 'check'].includes(fields[4]) ||
          fields.slice(1, 4).some((v) => !v)
        )
          throw Error('対応点は「名称, X, Y, Z, fit/check」で入力してください。');
        return { name: fields[0], xyz: fields.slice(1, 4).map(Number) as XYZ, check: fields[4] === 'check' };
      });
    return validateProfile({
      ...profile,
      name: input('name').value,
      model: sel('model').value as Model,
      dimensions: dims(),
      measured: input('measured').checked,
      points,
      reference,
      target: targetImage
        ? {
            image: targetImage,
            width: input('target-width').valueAsNumber,
            modelFromTarget: adjustment('target-'),
          }
        : undefined,
    });
  };
  let sequence = 0;
  const load = async () => {
    const site = sel('site').value,
      ticket = ++sequence;
    show(initial(site));
    const stored = await read<Profile | undefined>('profiles', site);
    if (ticket === sequence && stored) show(validateProfile(stored));
  };
  sel('site').onchange = () => void load().catch((e) => say('message', message(e)));
  sel('model').onchange = () => {
    text.value = sel('model').value === 'box' ? corners(dims()).map(line).join('\n') : '';
    input('measured').checked = false;
    profile.adjust = identityAdjust();
    targetImage = undefined;
    say('target-status', '画像未登録');
    say('target-preset-status', '');
    el('front-target').hidden = sel('model').value !== 'box';
  };
  for (let i = 0; i < 3; i++)
    input('dim' + i).onchange = () => {
      if (sel('model').value === 'box') {
        input('measured').checked = false;
        text.value = corners(dims()).map(line).join('\n');
      }
    };
  act('corners', () => {
    if (sel('model').value !== 'box') throw Error('直方体モデルを選んでください。');
    text.value = corners(dims()).map(line).join('\n');
    input('measured').checked = false;
  });
  for (const id of ['photo', 'target-file'])
    input(id).onchange = async () => {
      const file = input(id).files?.[0];
      if (!file) return;
      const seq = sequence;
      try {
        const data = await localImage(file);
        if (seq !== sequence) return;
        if (id === 'photo') {
          reference = data;
          el<HTMLImageElement>('reference').src = data;
          el('reference').hidden = false;
        } else {
          targetImage = data;
          say('target-status', '手持ちの画像を登録しました。');
        }
        say('message', '画像を読み込みました。幅・向きを確認して設定を保存してください。');
      } catch (e) {
        say('message', message(e));
      }
    };
  const save = async (p: Profile) => {
    await put('profiles', sel('site').value, p);
    profile = p;
  };
  act('use-print', async () => {
    const seq = sequence;
    const print = await raster(withBase('/lab/building/target.svg'));
    if (seq !== sequence) return;
    targetImage = print.toDataURL('image/png');
    say('target-status', '印刷図を登録しました。外枠の実測幅を入力してください。');
  });
  act('front-target', () => {
    const [w, h, d] = dims();
    if (sel('model').value !== 'box' || ![w, h, d].every((n) => Number.isFinite(n) && n > 0))
      throw Error('先に直方体の実測寸法を入力してください。');
    fillAdjust('target-', { ...identityAdjust(), y: h / 2, z: d / 2 });
    const check = line({ name: '右側面・上辺中央', xyz: [w / 2, h, 0], check: true });
    if (!text.value.split('\n').includes(check)) text.value += (text.value ? '\n' : '') + check;
    input('measured').checked = false;
    say(
      'target-preset-status',
      '画像は正面中央にまっすぐ貼ります。右側面の上辺中央を確認用の目印に追加しました。',
    );
  });
  act('store-profile', async () => {
    await save(get());
    say('message', 'この地点の設定を保存しました。');
  });
  act('export-profile', () =>
    download('building-profile.json', JSON.stringify(get(), null, 2), 'application/json'),
  );
  input('import-profile').onchange = async () => {
    try {
      const f = input('import-profile').files?.[0];
      if (!f) return;
      const p = validateProfile(JSON.parse(await f.text()));
      show(p);
      await save(p);
      say('message', '地点設定を読み込みました。');
    } catch (e) {
      say('message', message(e));
    }
  };
  act('pick', async () => {
    const p = get(),
      model = await modelFor(p);
    const dlg = el<HTMLDialogElement>('picker'),
      canvas = el<HTMLCanvasElement>('pick-view');
    dlg.showModal();
    const renderer = new T.WebGLRenderer({ canvas, antialias: true });
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    const scene = new T.Scene();
    scene.background = new T.Color(0x22332f);
    scene.add(model.root, new T.HemisphereLight(0xffffff, 0xb6c7c2, 2));
    const box = new T.Box3().setFromObject(model.root),
      center = box.getCenter(new T.Vector3()),
      size = box.getSize(new T.Vector3()).length();
    const camera = new T.PerspectiveCamera(
      45,
      canvas.clientWidth / canvas.clientHeight,
      0.01,
      Math.max(100, size * 8),
    );
    camera.position.copy(center).add(new T.Vector3(0.65, 0.45, 1.1).multiplyScalar(size));
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(center);
    controls.update();
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    render();
    let selecting = false;
    el('point-add').onclick = () => {
      selecting = !!input('point-name').value.trim();
      controls.enabled = !selecting;
      say('pick-status', selecting ? 'モデルをタップしてください。' : '目印の名称を入力してください。');
    };
    canvas.onpointerup = (e) => {
      if (!selecting) return;
      const r = canvas.getBoundingClientRect(),
        ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2(((e.clientX - r.left) * 2) / r.width - 1, 1 - ((e.clientY - r.top) * 2) / r.height),
        camera,
      );
      const hit = ray.intersectObject(model.root, true)[0];
      if (!hit) {
        say('pick-status', 'モデル表面をタップしてください。');
        return;
      }
      const xyz = hit.point.toArray().map((n) => Number(n.toFixed(4))) as XYZ,
        name = input('point-name').value.trim().replaceAll(',', '、');
      text.value += (text.value ? '\n' : '') + line({ name, xyz, check: input('point-check').checked });
      selecting = false;
      controls.enabled = true;
      input('point-name').value = '';
      input('measured').checked = false;
      say('pick-status', name + ' を登録しました。');
    };
    el('pick-done').onclick = () => dlg.close();
    dlg.onclose = () => {
      canvas.onpointerup = null;
      controls.dispose();
      model.dispose();
      renderer.dispose();
    };
  });
  show(profile);
  return { get, save, load };
}
