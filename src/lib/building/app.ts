import * as T from 'three';
import { methods, showPoint } from './guide';
import { enableFieldKit } from './offline';
import { capabilities, loadCV, loadXR, track } from './tracker';
import {
  pixel,
  tapPixel,
  intrinsics,
  solveBuilding,
  type Frame,
  type UV,
  type CV,
  type Landmark,
} from './geometry';
import { editor, el, input, sel, say, message, act, adjustment, fillAdjust } from './editor';
import { modelFor, setMatrix, transform } from './model';
import { identityAdjust, type Profile } from './profile';
import { csv, download, read, Recorder, type Trial } from './recorder';
import { matchPlane, raster } from './natural';
import { withBase } from '../paths';

export function mount() {
  enableFieldKit(el<HTMLButtonElement>('offline'), el('offline-status'));
  const profiles = editor(initialDistance),
    rec = new Recorder(),
    feed = el<HTMLCanvasElement>('feed'),
    still = el<HTMLCanvasElement>('still'),
    dialog = el<HTMLDialogElement>('freeze');
  const setup = el('setup'),
    stage = el('stage'),
    drawer = el('drawer'),
    start = el<HTMLButtonElement>('start');
  const anchor = new T.Group();
  anchor.visible = false;
  let frame: Frame | null = null,
    base: T.Matrix4 | null = null,
    stopTrack: (() => void) | undefined,
    model: Awaited<ReturnType<typeof modelFor>> | undefined;
  let p: Profile,
    cv: CV | undefined,
    ref: HTMLCanvasElement | undefined,
    build = 'unknown',
    generation = 0,
    mode = '',
    state = '',
    canAR = false,
    canXR = false;
  let snapshot: (() => void) | null = null,
    photo = false,
    lastFrame = 0,
    lastSample = 0,
    frameSum = 0,
    frames = 0;
  let lostAt: number | null = null,
    startedAt = 0,
    attemptAt = 0,
    alignedAt: number | null = null,
    readySeen = false,
    auto = false,
    lastMatch = 0;
  let targetSeen = false,
    candidate: T.Matrix4 | null = null,
    compareWindow: Window | null = null;
  let targets: Landmark[] = [],
    taps: UV[] = [],
    frozen: Frame | null = null,
    task: 'fit' | 'check' = 'fit',
    stillSource: HTMLCanvasElement | null = null;
  let manualEditing = false;
  const initialResiduals = new Map<string, UV>();
  let capPending: Promise<unknown> | null = null;
  const active = () => !stage.hidden;
  const guide = (s: string) => say('guide', s);
  const setState = (s: string) => {
    if (s !== state) {
      state = s;
      say('state', s);
      rec.mark('state', { state: s });
      actions();
    }
  };
  function actions() {
    const waiting = state === '位置合わせ待ち';
    el('align').hidden = !(manualEditing || (waiting && (mode === 'A' || mode === 'B')));
    say('align', manualEditing ? 'この位置で確定' : mode === 'A' ? 'ここに置く' : '角を写して撮影');
    el('fine').hidden = !manualEditing;
    const canCheck = !!candidate || (state === '追跡中' && p.points.some((l) => l.check));
    el('validate').hidden = !canCheck;
    el('validate').classList.toggle('primary', canCheck);
  }
  function ready() {
    guide(methods[mode].ready);
    if (mode === 'C' || mode === 'D') {
      arm(mode === 'C' ? 'image' : 'ORB');
      auto = true;
    }
  }
  function unplace() {
    manualEditing = false;
    initialResiduals.clear();
    base = candidate = null;
    anchor.visible = false;
    targetSeen = false;
    alignedAt = null;
    auto = false;
  }
  function dismiss() {
    photo = false;
    snapshot = null;
    frozen = null;
    stillSource = null;
    if (dialog.open) dialog.close();
  }
  function reset() {
    dismiss();
    unplace();
    rec.mark('alignment-reset');
    setState(frame ? '位置合わせ待ち' : '初期化中');
    if (frame) ready();
  }
  function apply() {
    if (!model || !base) return;
    setMatrix(anchor, base);
    setMatrix(model.root, transform(adjustment('adj-')));
    anchor.visible = !!frame && input('visible').checked;
  }
  function aligned(world: T.Matrix4, kind: string, details: Record<string, unknown> = {}) {
    base = world;
    candidate = null;
    alignedAt = performance.now();
    if (kind !== 'manual') fillAdjust('adj-', identityAdjust());
    apply();
    setState('追跡中');
    rec.mark('aligned', {
      kind,
      alignmentMs: Math.round(alignedAt - attemptAt),
      matrix: world.toArray(),
      ...details,
    });
    guide('目印から横へ移動して重なりを確認してください。');
  }
  function arm(kind: string) {
    attemptAt = performance.now();
    rec.mark('attempt', { kind });
  }
  function failure(reason: string) {
    if (!active()) return;
    dismiss();
    unplace();
    frame = null;
    setState('エラー');
    rec.mark('error', { reason });
    guide(reason + '　終了して再試行できます。');
    const stop = stopTrack;
    stopTrack = undefined;
    stop?.();
  }
  let lastCheckpoint = 0;
  function checkpoint() {
    lastCheckpoint = performance.now();
    if (rec.trial) {
      rec.trial.note = input('note').value;
      void rec.checkpoint().catch((e) => guide('端末保存に失敗しました。' + message(e)));
    }
  }
  let lastSave: Promise<void> = Promise.resolve();
  async function save() {
    if (!rec.trial) return;
    rec.mark('record-stop');
    await rec.save(input('note').value);
    say('record', '記録を開始');
    const rows = await read<Trial[]>('records');
    say('saved', rows.length + ' 件をこの端末に保存しています。');
  }
  function beginRecord(origin = performance.now()) {
    rec.start(sel('site').value, mode, p, build, origin);
    rec.mark('record-start');
    say('record', '記録終了・保存');
  }
  async function end() {
    ++generation;
    dismiss();
    unplace();
    const stop = stopTrack;
    stopTrack = undefined;
    stop?.();
    anchor.removeFromParent();
    model?.dispose();
    model = undefined;
    frame = null;
    setup.hidden = false;
    stage.hidden = true;
    drawer.hidden = true;
    compareWindow = null;
    feed.hidden = false;
    lastSave = save();
    await lastSave;
    say('message', '実験を終了しました。保存した試行は「実験結果・書き出し」から確認できます。');
  }
  function startUI(origin = performance.now()) {
    startedAt = origin;
    readySeen = false;
    unplace();
    frame = null;
    lostAt = null;
    lastFrame = 0;
    frames = frameSum = 0;
    lastSample = startedAt;
    lastMatch = 0;
    setup.hidden = true;
    stage.hidden = false;
    drawer.hidden = true;
    const baseline = mode.startsWith('E-');
    for (const id of ['align', 'validate', 'screen', 'reset', 'restart', 'animate', 'save-adjust'])
      el(id).hidden = baseline;
    el('baseline-outcome').hidden = !baseline;
    input('note').value =
      input('metres').value =
      input('length-known').value =
      input('length-observed').value =
        '';
    sel('condition').selectedIndex = 0;
    fillAdjust('adj-', p.adjust);
    input('visible').checked = true;
    beginRecord(origin);
    rec.mark('ar-start', { permissionWaitMs: Math.round(performance.now() - origin) });
    checkpoint();
    setState('初期化中');
    actions();
    guide('床と建物の角が見えるように、端末をゆっくり左右に動かしてください。');
  }
  function onFrame(f: Frame | null, reason: string) {
    if (!active() || document.hidden || state === 'エラー') return;
    const now = performance.now(),
      dt = lastFrame ? now - lastFrame : 0;
    lastFrame = now;
    if (f && frame && dt > 0) {
      frameSum += dt;
      frames++;
      model?.mixer.update(Math.min(dt / 1000, 0.12));
    }
    if (rec.trial && now - lastCheckpoint > 5000) checkpoint();
    if (!f) {
      frames = frameSum = 0;
      if (frame) {
        lostAt = now;
        dismiss();
        unplace();
        rec.mark('tracking-lost', { reason });
        guide('追跡を失いました。周囲を映し、復帰後に位置を合わせ直してください。');
      }
      if (!readySeen && now - startedAt > 12000)
        guide(
          '床と壁の境界に近づき、左右に端末を移動してください。改善しない場合は「操作・記録」から再初期化できます。',
        );
      frame = null;
      setState(readySeen ? '追跡喪失' : '初期化中');
      return;
    }
    if (!readySeen) {
      readySeen = true;
      rec.mark('ready', { initMs: Math.round(now - startedAt) });
    }
    if (!frame) ready();
    if (lostAt !== null) {
      rec.mark('recovered', { ms: Math.round(now - lostAt) });
      lostAt = null;
    }
    if (frozen && (f.epoch !== frozen.epoch || f.width !== frozen.width || f.height !== frozen.height)) {
      dismiss();
      guide('画面の向きまたは追跡状態が変わりました。撮り直してください。');
    }
    frame = f;
    setState(manualEditing ? '位置調整中' : base ? '追跡中' : '位置合わせ待ち');
    if (now - lastSample >= 200) {
      const ms = frames ? frameSum / frames : null,
        fps = ms ? 1000 / ms : null;
      model?.root.updateWorldMatrix(true, false);
      rec.mark('pose', {
        epoch: f.epoch,
        camera: f.cameraWorld.toArray(),
        projection: f.projection.toArray(),
        model: base ? model?.root.matrixWorld.toArray() : null,
        width: f.width,
        height: f.height,
        fps,
        frameMs: ms,
        jsHeapBytes:
          (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize ??
          null,
        elapsedAlignedMs: alignedAt === null ? null : Math.round(now - alignedAt),
      });
      if (el('debug').parentElement?.hasAttribute('open'))
        say(
          'debug',
          JSON.stringify({
            epoch: f.epoch,
            fps: Math.round(fps ?? 0),
            px: [f.width, f.height],
            projection: f.projection.elements.map((x) => +x.toFixed(3)),
          }),
        );
      frames = frameSum = 0;
      lastSample = now;
    }
    if (mode === 'D' && auto && !base && !candidate && !snapshot && !dialog.open && now - lastMatch > 900) {
      lastMatch = now;
      snapshot = detect;
    }
    if (snapshot && !photo) anchor.visible = false;
    else if (base) anchor.visible = input('visible').checked;
  }
  function cameraCopy(max = Infinity) {
    const c = document.createElement('canvas'),
      s = Math.min(1, max / Math.max(feed.width, feed.height));
    c.width = Math.max(1, Math.round(feed.width * s));
    c.height = Math.max(1, Math.round(feed.height * s));
    c.getContext('2d')!.drawImage(feed, 0, 0, c.width, c.height);
    return c;
  }
  function detect() {
    if (!frame || !ref || !cv || !p.target) return;
    const t = performance.now();
    try {
      const result = matchPlane(cv, ref, cameraCopy(640), p.target.width, frame);
      candidate = result.world.multiply(transform(p.target.modelFromTarget).invert());
      auto = false;
      actions();
      rec.mark('orb-candidate', {
        processingMs: performance.now() - t,
        automaticMs: Math.round(performance.now() - attemptAt),
        inliers: result.inliers,
      });
      guide('参照面を検出しました。「別の目印でずれを測る」を押し、側面などにある目印をタップしてください。');
    } catch {
      guide('壁や看板を正面から、四隅まで映してください。画像を探しています。');
      rec.mark('orb-miss', { processingMs: performance.now() - t });
    }
  }
  function initialDistance() {
    const model = sel('model').value;
    input('distance').value = model === 'gate' ? '100' : model === 'campus' ? '60' : '3';
  }
  sel('model').addEventListener('change', initialDistance);
  async function launch(origin = performance.now()) {
    const n = ++generation;
    await lastSave;
    if (n !== generation) return;
    try {
      mode = sel('method').value;
      p = profiles.get();
      if (
        mode === 'B' &&
        (!p.measured ||
          p.points.filter((l) => !l.check).length > 12 ||
          p.points.filter((l) => !l.check).length < 6 ||
          !p.points.some((l) => l.check))
      )
        throw Error('建造物設定で実測済みの対応点6〜12点と別の独立検証点を登録してください。');
      if (['C', 'D'].includes(mode) && (!p.target || !p.measured))
        throw Error('建造物設定でターゲットの正面画像・実測幅・位置を登録して実測確認を選んでください。');
      if (
        mode === 'D' &&
        !p.points.some(
          (l) =>
            l.check &&
            Math.abs(new T.Vector3(...l.xyz).applyMatrix4(transform(p.target!.modelFromTarget).invert()).z) >
              0.03,
        )
      )
        throw Error('ターゲット面から3 cm以上離れた独立検証点を登録してください。');
      startUI(origin);
      const xr = await loadXR();
      if (n !== generation || !active()) return;
      const [newModel, engine, target] = await Promise.all([
        modelFor(p),
        ['B', 'D'].includes(mode) ? loadCV() : undefined,
        p.target && ['C', 'D'].includes(mode) ? raster(p.target.image) : undefined,
      ]);
      if (n !== generation || !active()) {
        newModel.dispose();
        return;
      }
      model = newModel;
      cv = engine?.cv;
      ref = target;
      anchor.clear();
      anchor.add(model.root);
      model.appearance(1 - input('alpha').valueAsNumber / 100, input('wire').checked);
      if (mode === 'C' && ref) {
        const ctx = ref.getContext('2d')!,
          pixels = ctx.getImageData(0, 0, ref.width, ref.height);
        for (let i = 0; i < pixels.data.length; i += 4) {
          const y = Math.round(
            0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2],
          );
          pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = y;
        }
        ctx.putImageData(pixels, 0, 0);
      }
      const img =
        mode === 'C' && ref
          ? {
              type: 'PLANAR',
              name: 'onsite',
              imagePath: ref.toDataURL('image/png'),
              properties: {
                top: 0,
                left: 0,
                width: ref.width,
                height: ref.height,
                originalWidth: ref.width,
                originalHeight: ref.height,
                isRotated: false,
              },
            }
          : undefined;
      stopTrack = track(xr, feed, img, {
        start(scene) {
          scene.add(anchor, new T.HemisphereLight(0xffffff, 0xa6b7ad, 2));
        },
        update: onFrame,
        render() {
          const fn = snapshot;
          snapshot = null;
          photo = false;
          if (fn && frame)
            try {
              fn();
            } catch (e) {
              guide(message(e));
            }
          if (base) anchor.visible = input('visible').checked;
        },
        failure: (s) => {
          if (n === generation)
            queueMicrotask(() => {
              if (n === generation) failure(s);
            });
        },
        targetLost() {
          targetSeen = false;
        },
        target(d) {
          if (mode !== 'C' || !frame || !p.target || targetSeen || !auto || d.name !== 'onsite') return;
          const observed = d.scale * d.scaledWidth;
          if (!Number.isFinite(observed) || Math.abs(observed / p.target.width - 1) > 0.25) {
            guide('検出幅と実測幅の差が25%を超えています。ターゲットに近づき、幅を確認してください。');
            return;
          }
          const m = new T.Matrix4().compose(
            new T.Vector3().copy(d.position),
            new T.Quaternion().copy(d.rotation),
            new T.Vector3(1, 1, 1),
          );
          const corrected = m.multiply(transform(p.target.modelFromTarget).invert());
          if (base) {
            base = corrected;
            apply();
            rec.mark('image-correction', { matrix: base.toArray(), observedWidth: observed });
          } else aligned(corrected, 'image', { observedWidth: observed });
          targetSeen = true;
        },
      });
    } catch (e) {
      if (n === generation) {
        if (active()) failure(message(e));
        else {
          say('message', message(e));
          if (['B', 'C', 'D'].includes(mode)) {
            prepare();
            say('prep-error', message(e));
          }
        }
      }
    }
  }
  start.onclick = () => {
    if (capPending) return; // iOS requests require the original user gesture.
    const origin = performance.now();
    type Permission = { requestPermission?: () => Promise<string> };
    const sensors = window as typeof window & {
      DeviceMotionEvent?: Permission;
      DeviceOrientationEvent?: Permission;
    };
    const permissions = [sensors.DeviceMotionEvent, sensors.DeviceOrientationEvent]
      .map((s) => s?.requestPermission?.())
      .filter(Boolean);
    capPending = Promise.all(permissions)
      .then((values) => {
        if (values.includes('denied')) throw Error('動作と方向のアクセスを許可して再試行してください。');
        return launch(origin);
      })
      .catch((e) => say('message', message(e)))
      .finally(() => {
        capPending = null;
      });
  };
  function prompt() {
    if (!stillSource) return;
    const ctx = still.getContext('2d')!;
    ctx.drawImage(stillSource, 0, 0);
    ctx.fillStyle = '#ffb516';
    for (const [x, y] of taps) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, still.width / 175), 0, Math.PI * 2);
      ctx.fill();
    }
    const point = targets[taps.length];
    say('prompt', taps.length + 1 + ' / ' + targets.length + '　写真の「' + point.name + '」をタップ');
    const map = el<HTMLCanvasElement>('point-map');
    map.hidden = p.model !== 'box';
    if (!map.hidden) showPoint(map, p.dimensions, point.xyz);
    el<HTMLButtonElement>('undo').disabled = !taps.length;
  }
  function freeze(which: 'fit' | 'check') {
    if (!frame) throw Error('追跡が安定してから撮影してください。');
    if (which === 'check' && (manualEditing || (!base && !candidate)))
      throw Error('最初に位置合わせしてください。');
    targets =
      which === 'fit'
        ? [...p.points.filter((l) => !l.check), ...p.points.filter((l) => l.check)]
        : p.points.filter((l) => l.check);
    if (mode === 'D' && candidate && p.target)
      targets = targets.filter(
        (l) =>
          Math.abs(new T.Vector3(...l.xyz).applyMatrix4(transform(p.target!.modelFromTarget).invert()).z) >
          0.03,
      );
    if (!targets.length) throw Error('建造物設定で独立検証点を登録してください。');
    task = which;
    taps = [];
    snapshot = () => {
      if (!frame) return;
      intrinsics(frame);
      frozen = frame;
      stillSource = cameraCopy();
      still.width = frame.width;
      still.height = frame.height;
      prompt();
      dialog.showModal();
    };
  }
  still.onclick = (e) => {
    if (!frozen || !frame || frame.epoch !== frozen.epoch) return;
    taps.push(tapPixel(e.clientX, e.clientY, still.getBoundingClientRect(), frozen));
    if (taps.length < targets.length) {
      prompt();
      return;
    }
    try {
      const f = frozen,
        nFit = task === 'fit' ? targets.filter((l) => !l.check).length : 0;
      const result =
        task === 'fit'
          ? solveBuilding(
              cv!,
              targets.slice(0, nFit).map((l) => l.xyz),
              taps.slice(0, nFit),
              f,
            )
          : null;
      const pose = result?.world ?? candidate ?? base!.clone().multiply(transform(adjustment('adj-')));
      const residuals = targets.slice(nFit).map((l, i): UV => {
        const uv = pixel(l.xyz, pose, f);
        return [uv[0] - taps[nFit + i][0], uv[1] - taps[nFit + i][1]];
      });
      const errors = residuals.map((v) => Math.hypot(...v));
      const keys = targets
        .slice(nFit)
        .map((l) => JSON.stringify([l.name, l.xyz, f.width, f.height, f.epoch]));
      const driftPx = residuals.map((v, i) => {
        const origin = initialResiduals.get(keys[i]);
        return origin ? Math.hypot(v[0] - origin[0], v[1] - origin[1]) : null;
      });
      const ratio = Math.max(...errors) / Math.min(f.width, f.height);
      rec.mark('validation', {
        condition: sel('condition').value,
        errorsPx: errors,
        residualsPx: residuals,
        driftPx,
        fractionShort: ratio,
        maxDriftPx: driftPx.every((v): v is number => v !== null) ? Math.max(...driftPx) : null,
        atAlignedMs: alignedAt === null ? null : Math.round(performance.now() - alignedAt),
        fitRmsPx: result?.rms ?? null,
        frame: {
          width: f.width,
          height: f.height,
          camera: f.cameraWorld.toArray(),
          projection: f.projection.toArray(),
        },
        names: targets.map((l) => l.name),
        taps,
      });
      if ((result || candidate) && ratio > 0.01)
        throw Error(
          '独立検証点のずれ ' +
            Math.max(...errors).toFixed(1) +
            ' px（短辺の ' +
            (ratio * 100).toFixed(2) +
            '%）。1%を超えたため対応点を撮り直してください。',
        );
      if (result) aligned(pose, 'pnp', { rmsPx: result.rms, inliers: result.inliers });
      else if (candidate) aligned(pose, 'orb');
      if (sel('condition').value === '配置直後')
        keys.forEach((k, i) => {
          if (!initialResiduals.has(k)) initialResiduals.set(k, residuals[i]);
        });
      guide(
        '独立点の最大ずれ ' +
          Math.max(...errors).toFixed(1) +
          ' px（短辺の ' +
          (ratio * 100).toFixed(2) +
          '%）',
      );
    } catch (e) {
      candidate = null;
      if (mode === 'D' && !base) ready();
      actions();
      rec.mark('rejected', { reason: message(e) });
      guide(message(e));
    } finally {
      dismiss();
    }
  };
  act('undo', () => {
    taps.pop();
    prompt();
  });
  act('cancel', dismiss);
  dialog.oncancel = dismiss;
  act('align', () => {
    if (!frame) throw Error('端末をゆっくり動かして追跡開始を待ってください。');
    if (mode === 'A' && manualEditing && base) {
      manualEditing = false;
      aligned(base, 'manual', { adjust: adjustment('adj-') });
      return;
    }
    unplace();
    arm(mode);
    if (mode === 'A') {
      const pos = new T.Vector3().setFromMatrixPosition(frame.cameraWorld),
        dir = new T.Vector3(0, 0, -1).transformDirection(frame.cameraWorld);
      dir.y = 0;
      if (dir.lengthSq() < 0.02) throw Error('端末を水平に向けてください。');
      dir.normalize();
      const distance = input('distance').valueAsNumber;
      if (!Number.isFinite(distance) || distance <= 0) throw Error('正の配置距離を入力してください。');
      const point = pos.clone().addScaledVector(dir, distance);
      point.y = 0;
      base = new T.Matrix4().makeRotationY(Math.atan2(-dir.x, -dir.z)).setPosition(point);
      manualEditing = true;
      apply();
      rec.mark('manual-preview', { distance });
      setState('位置調整中');
      guide('輪郭が合えば確定してください。ずれていたら「位置を微調整」を開きます。');
    } else if (mode === 'B') freeze('fit');
  });
  act('fine', () => {
    drawer.hidden = false;
    el<HTMLDetailsElement>('adjustments').open = true;
    input('adj-x').focus();
  });
  act('validate', () => freeze('check'));
  act('reset', reset);
  act('restart', async () => {
    await end();
    await launch();
  });
  act('end', end);
  act('tools', () => {
    drawer.hidden = !drawer.hidden;
  });
  for (const k of Object.keys(identityAdjust()))
    input('adj-' + k).onchange = () => {
      try {
        apply();
        rec.mark('adjust', { values: adjustment('adj-') });
      } catch (e) {
        guide(message(e));
      }
    };
  input('visible').onchange = apply;
  for (const id of ['alpha', 'wire'])
    input(id).oninput = () =>
      model?.appearance(1 - input('alpha').valueAsNumber / 100, input('wire').checked);
  act('animate', () => {
    if (!model?.clips.length) throw Error('このモデルにアニメーションはありません。');
    model.mixer.timeScale = model.mixer.timeScale ? 0 : 1;
  });
  act('save-adjust', async () => {
    p.adjust = adjustment('adj-');
    await profiles.save(p);
    guide('新しい位置合わせに適用する相対調整値を保存しました。');
  });
  act('record', async () => {
    if (rec.trial) {
      await save();
      guide('試行を保存しました。');
    } else {
      beginRecord();
      guide('記録を開始しました。');
    }
  });
  act('observe', () => {
    if (!rec.trial) throw Error('記録を開始してください。');
    if (!p.measured && (input('metres').value || input('length-known').value))
      throw Error('仮寸法のモデルは実寸評価に使えません。設定を照合してください。');
    const num = (id: string) => (input(id).value === '' ? null : input(id).valueAsNumber);
    const metres = num('metres'),
      known = num('length-known'),
      observed = num('length-observed');
    if (
      (metres !== null && (!Number.isFinite(metres) || metres < 0)) ||
      (known === null) !== (observed === null) ||
      (known !== null && (!(known > 0) || !(observed! > 0)))
    )
      throw Error('測定した値を単位mで入力してください。');
    rec.mark('observation', {
      condition: sel('condition').value,
      positionErrorM: metres,
      knownM: known,
      observedM: observed,
      scaleError: known === null ? null : observed! / known - 1,
      elapsedAlignedMs: alignedAt === null ? null : Math.round(performance.now() - alignedAt),
    });
    guide('観測値を記録しました。');
  });
  act('screen', () => {
    if (!frame) throw Error('追跡中に撮影してください。');
    photo = true;
    snapshot = () => {
      const c = cameraCopy();
      c.toBlob((b) => {
        if (b) download('building-photo.png', b, 'image/png');
      });
    };
  });
  for (const id of ['json', 'csv'])
    act(id, async () => {
      const rows = await read<Trial[]>('records');
      if (!rows.length) throw Error('保存済みの試行はありません。');
      download(
        'building-trials.' + id,
        id === 'csv' ? csv(rows) : JSON.stringify(rows, null, 2),
        id === 'csv' ? 'text/csv' : 'application/json',
      );
    });
  function selectMethod() {
    const baseline = sel('method').value === 'E';
    const method = sel('method').value;
    el('steps').replaceChildren(
      ...methods[method].steps.map((step) => {
        const item = document.createElement('li');
        item.textContent = step;
        return item;
      }),
    );
    el('prepare').hidden = method === 'A';
    say(
      'prepare',
      method === 'B'
        ? '寸法と角を準備する'
        : method === 'E'
          ? '比較する建物モデルを選ぶ'
          : '画像と取付位置を準備する',
    );
    el('baseline').hidden = !baseline;
    el('distance-label').hidden = sel('method').value !== 'A';
    start.hidden = baseline;
    start.disabled = !canAR;
  }
  sel('method').onchange = () => {
    say('message', '');
    say('prep-error', '');
    selectMethod();
  };
  function baselineHelp() {
    const help: Record<string, string> = {
      locar: '建物モデルを選び、別画面で位置情報を許可して建物の方を向きます。',
      deviceorientation: '別画面で位置と方位を許可し、実物の輪郭にモデルを合わせます。',
      marker: '地点に合う建物モデルを選び、比較画面で案内する印刷マーカー全体を映します。',
      webxr: canXR
        ? '閉伊川水門モデルを選び、別画面で床を映して置く場所をタップします。'
        : 'この端末では平面配置を使えません。他の方式を選んでください。',
    };
    say('baseline-help', help[sel('baseline-method').value]);
  }
  sel('baseline-method').onchange = baselineHelp;
  function prepare() {
    const method = sel('method').value;
    say('prep-error', '');
    if (method === 'E') {
      sel('model').focus();
      return;
    }
    el<HTMLDetailsElement>('config').open = true;
    const image = method === 'C' || method === 'D';
    el<HTMLDetailsElement>('target-config').open = image;
    const next = image ? el('use-print') : sel('model').value === 'box' ? input('dim0') : el('pick');
    next.focus();
  }
  act('prepare', prepare);
  el('open-baseline').onclick = () => {
    try {
      p = profiles.get();
      const b = sel('baseline-method').value;
      if (b === 'webxr' && !canXR) throw Error('この端末はimmersive-arに対応していません。');
      const site = sel('site').value === 'miyako' ? 'heigawa-suimon' : 'lab-chiiki2';
      const path =
        b === 'webxr'
          ? '/ar/place/'
          : '/lab/ar/' +
            b +
            '/?loc=' +
            site +
            (site === 'lab-chiiki2' && p.model === 'gate' ? '&model=gate' : '');
      if (
        p.model === 'box' ||
        (b === 'webxr' && p.model !== 'gate') ||
        (b === 'marker' && p.model !== (site === 'heigawa-suimon' ? 'gate' : 'campus')) ||
        (site === 'heigawa-suimon' && p.model === 'campus')
      )
        throw Error('この比較方式で使える同一の水門または地域連携棟モデルを選択してください。');
      mode = 'E-' + b;
      compareWindow = window.open(withBase(path), 'arv2-baseline');
      if (!compareWindow) throw Error('比較画面を開くためポップアップを許可してください。');
      startUI();
      feed.hidden = true;
      setState('比較試行中');
      arm(mode);
      guide('比較画面から戻り、実測した値を記録して終了してください。');
    } catch (e) {
      say('message', message(e));
    }
  };
  act('baseline-success', () => {
    alignedAt = performance.now();
    rec.mark('aligned', { kind: 'operator-reported', alignmentMs: Math.round(alignedAt - attemptAt) });
    guide('配置成功を記録しました。「終了」で試行を保存してください。');
  });
  act('baseline-failed', () => {
    rec.mark('rejected', { reason: 'operator-reported' });
    guide('配置失敗を記録しました。「終了」で試行を保存してください。');
  });
  void Promise.all([
    capabilities().then((c) => {
      canAR = c.secure && c.camera && c.gl && c.wasm;
      canXR = c.webxr;
      baselineHelp();
      selectMethod();
      say(
        'caps',
        'カメラ ' +
          (c.camera ? '対応' : '非対応') +
          ' ／ WebGL2 ' +
          (c.gl ? '対応' : '非対応') +
          ' ／ WebXR ' +
          (c.webxr ? '対応' : '非対応') +
          '。World Trackingは起動時に確認します。',
      );
    }),
    profiles.load(),
    read<Trial[]>('records').then((rows) => say('saved', rows.length + ' 件をこの端末に保存しています。')),
    fetch(withBase('/build-info.json'))
      .then((r) => r.json())
      .then((v) => {
        build = v.commit ?? 'unknown';
      })
      .catch(() => {}),
  ]).catch((e) => say('message', message(e)));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active() && !mode.startsWith('E-')) {
      dismiss();
      unplace();
      frame = null;
      rec.mark('suspended');
      checkpoint();
    }
  });
  const orientationChanged = () => {
    if (active() && (frozen || snapshot)) {
      dismiss();
      guide('端末の向きが変わりました。角を画面に収めて撮り直してください。');
    }
  };
  window.addEventListener('orientationchange', orientationChanged);
  screen.orientation?.addEventListener('change', orientationChanged);
  window.addEventListener('pagehide', () => {
    if (active()) {
      rec.mark('pagehide');
      void end();
    }
  });
}
