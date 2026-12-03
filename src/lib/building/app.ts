import {
  cameraCrop,
  cameraPoints,
  captureTarget,
  guideVertices,
  previewPlacement,
} from './camera-registration';
import * as T from 'three';
import { fitVerticalEdge, rotateAboutFoot, verticalEdge } from './vertical-edge';
import { fitPhoto } from './photo-placement';
import { methods, showPoint } from './guide';
import { enableFieldKit } from './offline';
import { capabilities, imageData, loadCV, loadXR, track } from './tracker';
import {
  pixel,
  tapPixel,
  intrinsics,
  solveBuilding,
  type Frame,
  type UV,
  type XYZ,
  type CV,
  type Landmark,
} from './geometry';
import { editor, el, input, sel, say, message, act, adjustment, fillAdjust } from './editor';
import { modelFor, setMatrix, transform } from './model';
import { initial, identityAdjust, type Profile, type Model } from './profile';
import { csv, download, read, put, Recorder, type Trial } from './recorder';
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
    candidate: T.Matrix4 | null = null;
  let targets: Landmark[] = [],
    taps: UV[] = [],
    frozen: Frame | null = null,
    task: 'fit' | 'check' | 'edge' = 'fit',
    stillSource: HTMLCanvasElement | null = null;
  let manualEditing = false;
  let edgeFoot: T.Vector3 | null = null,
    edgeLocal: XYZ = [0, 0, 0],
    edgeYaw = 0;
  const manualPreview = () => mode === 'A' && manualEditing && !!base;
  const edgeVertices = () => verticalEdge(p, Number(sel('edge-side').value));
  let quick = false,
    assetsReady = false,
    estimated = false,
    preview: T.Matrix4 | null = null;
  let targetSetup: ((image: HTMLCanvasElement) => void) | undefined;
  let extent = new T.Box3(),
    tap: UV = [0.5, 0.5],
    factor = 1,
    turn = 0;
  const imageMode = () => mode === 'C' || mode === 'D';
  let cameraLive = false,
    pendingPhoto: string | undefined,
    rawStream: MediaStream | null = null;
  const rawVideo = el<HTMLVideoElement>('photo-feed');
  const captureKey = () => 'camera:' + sel('site').value + ':' + p.model;
  function placePreview() {
    if (!frame || !model || !assetsReady || mode === 'A' || mode === 'F' || mode === 'P') return;
    preview = previewPlacement(frame, extent, p.model, tap, factor, turn);
    setMatrix(anchor, preview);
    setMatrix(model.root, new T.Matrix4());
    anchor.visible = input('visible').checked;
  }
  function currentProfile() {
    try {
      return profiles.get();
    } catch {
      const fresh = initial(sel('site').value);
      fresh.model = sel('model').value as Model;
      return fresh;
    }
  }
  function hasSetup(profile: Profile) {
    if (!profile.measured) return false;
    if (mode === 'B') {
      const fits = profile.points.filter((l) => !l.check).length;
      return fits >= 6 && fits <= 12 && profile.points.some((l) => l.check);
    }
    if (!profile.target) return false;
    if (mode === 'C') return true;
    const plane = transform(profile.target.modelFromTarget).invert();
    return profile.points.some(
      (l) => l.check && Math.abs(new T.Vector3(...l.xyz).applyMatrix4(plane).z) > 0.03,
    );
  }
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
    const waiting = state === '位置合わせ待ち' && assetsReady;
    const editing = quick && waiting && !!preview && !candidate;
    el('touch-fit').hidden = !(editing || manualPreview());
    el('edge-tools').hidden = mode !== 'F' || !frame || !!base;
    el('edge-pick').hidden = !!edgeFoot;
    el('edge-turn').hidden = !edgeFoot;
    const earlyPhoto = quick && imageMode() && cameraLive && !frame && !ref;
    el('capture-ref').hidden = !((editing || earlyPhoto) && imageMode() && !ref);
    say(
      'capture-ref',
      !frame
        ? pendingPhoto
          ? '目印を撮り直す'
          : '枠内の写真を仮撮影'
        : pendingPhoto
          ? '同じ目印に合わせて登録'
          : '枠内の写真を登録',
    );
    el('photo-retry').hidden = state !== 'エラー' || cameraLive;
    el('photo-align').hidden = !cameraLive || !!frame || mode.startsWith('E-');

    el('aim').hidden = el('capture-ref').hidden;
    const previous = el<HTMLImageElement>('pending-image');
    previous.hidden = !(pendingPhoto && !ref && imageMode() && active());
    if (!previous.hidden && previous.getAttribute('src') !== pendingPhoto) previous.src = pendingPhoto!;
    if (previous.hidden) previous.removeAttribute('src');
    el('retry-candidate').hidden = !(candidate && quick);
    el('retake-ref').hidden = !(quick && imageMode() && ref);
    el('visual-confirm').hidden = !(waiting && ((quick && (editing || !!candidate)) || !!edgeFoot));
    say('visual-confirm', edgeFoot ? '縦の角で固定' : candidate ? '候補を見て固定' : '見た目で固定');

    el('align').hidden = !(
      manualEditing ||
      (waiting && (mode === 'A' || mode === 'F' || (mode === 'B' && !!cv)))
    );
    say(
      'align',
      manualEditing
        ? 'この位置で確定'
        : mode === 'A'
          ? 'ここに置く'
          : mode === 'F'
            ? '縦の角を撮る'
            : '角を写して撮影',
    );
    el('fine').hidden = !manualEditing;
    const canCheck = (!!candidate && !quick) || (state === '追跡中' && p.points.some((l) => l.check));
    el('validate').hidden = !canCheck;
    el('validate').classList.toggle('primary', canCheck);
  }
  function ready() {
    if (!assetsReady) {
      guide('カメラが開きました。モデルを読み込んでいます。');
      return;
    }
    if (mode !== 'A' && !base && !preview) placePreview();
    if (quick) {
      guide(
        mode === 'B'
          ? '仮表示です。建物をタップして重ね、角を写して撮影してください。'
          : !ref
            ? '仮表示です。建物をタップして重ね、模様のある平らな面を正面から枠に入れて登録してください。'
            : '登録した目印を映してください。モデルは仮表示のまま動かして調整できます。',
      );
    } else guide(methods[mode].ready);
    actions();
    if (imageMode() && ref) {
      arm(mode === 'C' ? 'image' : 'ORB');
      auto = true;
    }
  }
  function unplace() {
    manualEditing = false;
    edgeFoot = null;
    initialResiduals.clear();
    base = candidate = preview = null;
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
    const photoDialog = el<HTMLDialogElement>('photo-placement');
    if (photoDialog.open) photoDialog.close();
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
    preview = null;
    base = world;
    candidate = null;
    alignedAt = performance.now();
    if (kind !== 'manual') fillAdjust('adj-', identityAdjust());
    apply();
    setState('追跡中');
    rec.mark(kind.endsWith('-visual') ? 'visual-placement' : 'aligned', {
      kind,
      inputBasis: kind === 'vertical-edge' ? 'model-edge' : quick ? 'camera-estimate' : 'configured',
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
    cameraLive = false;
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
    if (rec.trial && (quick || mode === 'F' || mode === 'P')) rec.trial.registration = 'camera';
    rec.mark('record-start');
    say('record', '記録終了・保存');
  }
  async function end() {
    ++generation;
    if (mode.startsWith('E-')) {
      const url = new URL(location.href);
      url.searchParams.delete('trial');
      history.replaceState({ ...history.state, buildingTrial: null }, '', url);
    }
    dismiss();
    unplace();
    cameraLive = false;
    rawStream?.getTracks().forEach((t) => t.stop());
    rawStream = null;
    rawVideo.srcObject = null;
    rawVideo.hidden = true;
    const stop = stopTrack;
    stopTrack = undefined;
    targetSetup = undefined;
    stop?.();
    anchor.removeFromParent();
    model?.dispose();
    model = undefined;
    frame = null;
    setup.hidden = false;
    stage.hidden = true;
    drawer.hidden = true;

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
    fillAdjust('adj-', quick ? identityAdjust() : p.adjust);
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
      if (!readySeen && !pendingPhoto && now - startedAt > 12000)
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
    const first = !frame;
    if (lostAt !== null) {
      rec.mark('recovered', { ms: Math.round(now - lostAt) });
      lostAt = null;
    }
    if (frozen && (f.epoch !== frozen.epoch || f.width !== frozen.width || f.height !== frozen.height)) {
      dismiss();
      guide('画面の向きまたは追跡状態が変わりました。撮り直してください。');
    }
    frame = f;
    if (first) ready();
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
    if (
      mode === 'D' &&
      auto &&
      !base &&
      !candidate &&
      !snapshot &&
      !dialog.open &&
      !el<HTMLDialogElement>('photo-placement').open &&
      now - lastMatch > 900
    ) {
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
      if (quick) {
        setMatrix(anchor, candidate);
        anchor.visible = input('visible').checked;
      }
      auto = false;
      actions();
      rec.mark('orb-candidate', {
        processingMs: performance.now() - t,
        automaticMs: Math.round(performance.now() - attemptAt),
        inliers: result.inliers,
      });
      guide(
        quick
          ? '参照面を検出しました。輪郭を確認し「候補を見て固定」を押してください。'
          : '参照面を検出しました。「別の目印でずれを測る」を押し、側面などにある目印をタップしてください。',
      );
    } catch {
      guide('壁や看板を正面から、四隅まで映してください。画像を探しています。');
      rec.mark('orb-miss', { processingMs: performance.now() - t });
    }
  }
  function canMove() {
    return quick && !!frame && !!preview && !base && !candidate && !dialog.open;
  }
  feed.onclick = (event) => {
    if (!canMove() && !manualPreview()) return;
    const rect = feed.getBoundingClientRect();
    tap = [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
    if (manualPreview()) moveManual(1, 0);
    else placePreview();
  };
  // Keep the model centre at the tapped pixel at its actual camera depth while editing A.
  function moveManual(depthScale: number, yaw: number) {
    if (!base || !frame) return;
    const center = extent.getCenter(new T.Vector3()),
      current = center
        .clone()
        .applyMatrix4(transform(adjustment('adj-')))
        .applyMatrix4(base);
    const rel = current.clone().applyMatrix4(frame.cameraWorld.clone().invert());
    if (rel.z >= 0) return;
    const clip = rel.clone().applyMatrix4(frame.projection);
    const uv = depthScale === 1 && yaw === 0 ? tap : [(clip.x + 1) / 2, (1 - clip.y) / 2];
    const dest = new T.Vector3(uv[0] * 2 - 1, 1 - uv[1] * 2, 0).applyMatrix4(
      frame.projection.clone().invert(),
    );
    dest.multiplyScalar((rel.z * depthScale) / dest.z).applyMatrix4(frame.cameraWorld);
    const shift = new T.Matrix4().makeTranslation(-current.x, -current.y, -current.z);
    base
      .premultiply(shift)
      .premultiply(new T.Matrix4().makeRotationY(yaw))
      .premultiply(new T.Matrix4().makeTranslation(dest.x, dest.y, dest.z));
    apply();
  }
  for (const [key, multiplier] of [
    ['larger', 0.8],
    ['smaller', 1.25],
  ] as const)
    act(key, () => {
      if (manualPreview()) {
        moveManual(multiplier, 0);
        return;
      }
      if (canMove()) {
        factor = T.MathUtils.clamp(factor * multiplier, 0.3, 4);
        placePreview();
      }
    });
  act('turn-left', () => {
    if (manualPreview()) moveManual(1, -Math.PI / 24);
    else if (canMove()) {
      turn -= Math.PI / 12;
      placePreview();
    }
  });
  act('turn', () => {
    if (manualPreview()) {
      moveManual(1, Math.PI / 24);
      return;
    }
    if (canMove()) {
      turn += Math.PI / 12;
      placePreview();
    }
  });
  for (const [id, delta] of [
    ['edge-left', -5],
    ['edge-right', 5],
  ] as const)
    act(id, () => {
      if (!frame || !edgeFoot) return;
      edgeYaw += T.MathUtils.degToRad(delta);
      preview = rotateAboutFoot(edgeFoot, edgeLocal, edgeYaw);
      setMatrix(anchor, preview);
    });
  act('visual-confirm', () => {
    if (frame && edgeFoot && preview) {
      edgeFoot = null;
      aligned(preview, 'vertical-edge', { yawRad: edgeYaw, independentlyVerified: false });
      return;
    }
    if (!frame || !quick || !(candidate || preview)) return;
    const kind = candidate ? (mode === 'C' ? 'image-visual' : 'orb-visual') : 'manual-visual';
    if (!candidate) arm(kind);
    auto = mode === 'C' && !!candidate;
    aligned((candidate ?? preview)!, kind, { independentlyVerified: false });
    guide('見た目で固定しました。横に動いて重なりを確認できます。');
  });
  act('capture-ref', async () => {
    if (!imageMode() || !cameraLive) return;
    if (!frame) {
      const ticket = generation,
        key = captureKey();
      const take = () => {
        const crop = cameraCrop(rawStream ? rawVideo : feed);
        pendingPhoto = crop.toDataURL('image/jpeg', 0.92);
        void put('profiles', 'draft:' + key, pendingPhoto).catch(() => {
          if (ticket === generation) guide('写真はこの試行だけで使用できます。');
        });
        actions();
        guide('目印を仮撮影しました。追跡開始後、同じ面を枠に合わせて登録してください。');
      };
      if (rawStream) take();
      else snapshot = take;
      return;
    }
    if (!canMove()) return;
    const ticket = generation,
      key = captureKey();
    const original = pendingPhoto;
    const reference = original ? await raster(original) : undefined;
    if (ticket !== generation || !canMove()) return;
    snapshot = () => {
      if (!frame || !preview || !model) return;
      const captured = captureTarget(feed, frame, preview, model.root, extent);
      // A draft contributes appearance only. The operator confirms its framing again in a tracked view.
      const image = reference ?? captured.crop;
      if (mode === 'C') targetSetup?.(image);
      if (original) captured.target.image = original;
      pendingPhoto = undefined;
      p.target = captured.target;
      ref = image;
      estimated = true;
      if (rec.trial) {
        rec.trial.profile.targetWidth = p.target.width;
        rec.trial.profile.modelFromTarget = p.target.modelFromTarget;
      }
      rec.mark('camera-target', {
        widthEstimateM: p.target.width,
        modelFromTarget: p.target.modelFromTarget,
      });
      void put('profiles', key, p.target)
        .then(() => put('profiles', 'draft:' + key, null))
        .catch(() => {
          if (ticket === generation) guide('この試行では登録できました。端末への保存に失敗しました。');
        });
      ready();
      guide('目印を登録しました。同じ面をもう一度映してください。');
    };
  });
  act('retry-candidate', () => {
    auto = false;
    candidate = null;
    targetSeen = false;
    placePreview();
    actions();
    guide('タップして輪郭を合わせ直してください。目印を変更する場合は「操作・記録」から撮り直せます。');
  });
  act('retake-ref', () => {
    if (!quick || !imageMode()) return;
    auto = false;
    ref = undefined;
    p.target = undefined;
    reset();
    drawer.hidden = true;
  });
  function initialDistance() {
    const model = sel('model').value;
    input('distance').value = model === 'gate' ? '100' : model === 'campus' ? '60' : '3';
  }
  sel('model').addEventListener('change', initialDistance);
  async function photoCamera() {
    const retry = el<HTMLButtonElement>('photo-retry');
    if (retry.disabled || rawStream) return;
    retry.disabled = true;
    const ticket = generation;
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (ticket !== generation || !active()) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      rawStream = media;
      rawVideo.hidden = false;
      feed.hidden = true;
      rawVideo.srcObject = media;
      await rawVideo.play();
      if (ticket !== generation) return;
      const r = rawVideo.getBoundingClientRect(),
        k = Math.min(r.width / rawVideo.videoWidth, r.height / rawVideo.videoHeight);
      el('camera-window').style.setProperty(
        '--aim-side',
        0.6 * k * Math.min(rawVideo.videoWidth, rawVideo.videoHeight) + 'px',
      );
      cameraLive = true;
      if (imageMode()) quick = true;
      setState('カメラのみ');
      actions();
      guide(
        mode === 'P'
          ? '「写真で位置合わせ」を押して建物の輪郭を合わせてください。'
          : imageMode()
            ? '目印を仮撮影できます。空間に固定するには動作と方向を許可して開き直してください。'
            : '背面カメラが開きました。空間に固定するには動作と方向を許可して開き直してください。',
      );
    } catch (e) {
      if (ticket === generation) {
        rawStream?.getTracks().forEach((t) => t.stop());
        rawStream = null;
        rawVideo.srcObject = null;
        failure(message(e));
        actions();
      }
    } finally {
      retry.disabled = false;
    }
  }
  act('photo-retry', photoCamera);
  act('photo-align', () => {
    if (!cameraLive) return;
    const take = () =>
      void fitPhoto(rawStream ? rawVideo : feed, p, (values) => {
        rec.mark('photo-placement', values);
        guide('写真上の位置を記録しました。空間への固定は追跡開始後に行えます。');
      }).catch((e) => guide(message(e)));
    if (rawStream) take();
    else snapshot = take;
  });
  async function launch(origin = performance.now(), photoOnly = false) {
    const n = ++generation;
    await lastSave;
    if (n !== generation) return;
    try {
      mode = sel('method').value;
      p = currentProfile();
      quick = ['B', 'C', 'D'].includes(mode) && !hasSetup(p);
      if (['A', 'F'].includes(mode) && p.points.length === 0) p = { ...p, points: cameraPoints(p) };
      if (quick) {
        p = { ...p, measured: false, adjust: identityAdjust(), points: cameraPoints(p), target: undefined };
      }
      assetsReady = false;
      estimated = false;
      cameraLive = false;
      pendingPhoto = undefined;
      targetSetup = undefined;
      ref = undefined;
      cv = undefined;
      tap = [0.5, 0.5];
      factor = 1;
      turn = 0;
      startUI(origin);
      if (photoOnly || mode === 'P') {
        await photoCamera();
        return;
      }
      const xr = await loadXR();
      if (n !== generation || !active()) return;
      targetSetup = (canvas) => xr.XrController.configure({ imageTargetData: [imageData(canvas)] });
      anchor.clear();
      stopTrack = track(xr, feed, undefined, {
        start(scene) {
          scene.add(anchor, new T.HemisphereLight(0xffffff, 0xa6b7ad, 2));
        },
        video() {
          cameraLive = true;
          actions();
        },
        update: onFrame,
        render() {
          const fn = snapshot;
          snapshot = null;
          photo = false;
          if (fn)
            try {
              fn();
            } catch (e) {
              guide(message(e));
            }
          if (base || preview || candidate) anchor.visible = input('visible').checked;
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
          if (
            !Number.isFinite(observed) ||
            observed <= 0 ||
            (!estimated && Math.abs(observed / p.target.width - 1) > 0.25)
          ) {
            guide('検出幅と実測幅の差が25%を超えています。ターゲットに近づき、幅を確認してください。');
            return;
          }
          const m = new T.Matrix4().compose(
            new T.Vector3().copy(d.position),
            new T.Quaternion().copy(d.rotation),
            new T.Vector3(1, 1, 1),
          );
          const corrected = m.multiply(transform(p.target.modelFromTarget).invert());
          if (estimated && !base) {
            candidate = corrected;
            setMatrix(anchor, corrected);
            anchor.visible = input('visible').checked;
            auto = false;
            targetSeen = true;
            rec.mark('image-candidate', { observedWidth: observed });
            actions();
            guide(
              '目印を認識しました。建物と輪郭が合えば「候補を見て固定」、違えば「合わせ直す」を押してください。',
            );
            return;
          }
          if (base) {
            if (estimated && base) {
              // One photographed plane has an estimated mounting transform. Do not silently move a confirmed model.
              rec.mark('image-reobserved', { observedWidth: observed });
              targetSeen = true;
              return;
            }
            base = corrected;
            apply();
            rec.mark('image-correction', { matrix: base.toArray(), observedWidth: observed });
          } else aligned(corrected, 'image', { observedWidth: observed });
          targetSeen = true;
        },
      });
      const isCurrent = () => n === generation && active() && state !== 'エラー';
      // Start camera tracking before requesting OpenCV, the model or a saved photo.
      const requireCV = mode === 'B' || mode === 'D';
      const cvReady = requireCV ? loadCV().catch(() => undefined) : undefined;
      if (quick && imageMode()) {
        void read<string | undefined>('profiles', 'draft:' + captureKey())
          .then((d) => {
            if (d && isCurrent() && !ref && !pendingPhoto) {
              pendingPhoto = d;
              actions();
            }
          })
          .catch(() => {});
      }
      const captured =
        quick && imageMode()
          ? read<Profile['target']>('profiles', captureKey()).catch(() => undefined)
          : undefined;
      const newModel = await modelFor(p);
      if (!isCurrent()) {
        newModel.dispose();
        return;
      }
      model = newModel;
      extent = new T.Box3().setFromObject(model.root);
      anchor.add(model.root);
      model.appearance(1 - input('alpha').valueAsNumber / 100, input('wire').checked);
      assetsReady = true;
      if (frame) ready();
      actions();
      const [engine, saved] = await Promise.all([cvReady, captured]);
      if (!isCurrent()) return;
      cv = engine?.cv;
      if (saved && !p.target && !ref) {
        p.target = saved;
        estimated = true;
      }
      if (imageMode() && p.target && !ref) {
        const reference = await raster(p.target.image);
        if (!isCurrent()) return;
        ref = reference;
        if (mode === 'C') targetSetup(ref);
      }
      if (requireCV && !cv) {
        quick = true;
        rec.mark('error', { reason: 'opencv-unavailable' });
      }
      if (frame && !base && !candidate) ready();
      actions();
      if (requireCV && !cv && !base)
        guide('画像処理を読み込めません。建物をタップし「見た目で固定」で続けられます。');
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
    if (sel('method').value === 'P') {
      void launch(origin, true);
      return;
    }
    if (sel('method').value.startsWith('E-')) {
      void openBaseline();
      return;
    }
    type Permission = { requestPermission?: () => Promise<string> };
    const sensors = window as typeof window & {
      DeviceMotionEvent?: Permission;
      DeviceOrientationEvent?: Permission;
    };
    const permissions = [sensors.DeviceMotionEvent, sensors.DeviceOrientationEvent]
      .map((s) => s?.requestPermission?.())
      .filter(Boolean);
    capPending = Promise.allSettled(permissions)
      .then((values) => {
        void launch(
          origin,
          values.some((v) => v.status === 'rejected' || v.value === 'denied'),
        ).catch((e) => say('message', message(e)));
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
    const predefined =
      task === 'edge' ||
      ((quick || mode === 'F' || mode === 'A') &&
        p.model !== 'box' &&
        point.name.startsWith('見本の丸 ') &&
        !!guideVertices[p.model][p.points.indexOf(point)]);
    el('model-guide').hidden = !predefined || p.model === 'box';
    if (predefined && p.model !== 'box') {
      const vertex =
        task === 'edge' ? edgeVertices()[taps.length] : guideVertices[p.model][p.points.indexOf(point)];
      el<HTMLImageElement>('guide-image').src = withBase('/lab/building/' + p.model + '-points.png');
      el('guide-dot').style.left = (vertex[0] / 640) * 100 + '%';
      el('guide-dot').style.top = (vertex[1] / 300) * 100 + '%';
    }
    const map = el<HTMLCanvasElement>('point-map');
    map.hidden = p.model !== 'box';
    if (!map.hidden) showPoint(map, p.dimensions, point.xyz);
    el<HTMLButtonElement>('undo').disabled = !taps.length;
  }
  function freeze(which: 'fit' | 'check' | 'edge') {
    if (!frame) throw Error('追跡が安定してから撮影してください。');
    if (which === 'check' && (manualEditing || (!base && !candidate)))
      throw Error('最初に位置合わせしてください。');
    targets =
      which === 'fit'
        ? [...p.points.filter((l) => !l.check), ...p.points.filter((l) => l.check)]
        : p.points.filter((l) => l.check);
    if (which === 'edge')
      targets = edgeVertices().map((v, i) => ({
        name: i ? '同じ角の上端' : '縦の角の下端',
        xyz: v.slice(2) as XYZ,
      }));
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
      if (task === 'edge') {
        const [bottom, top] = targets.map((t) => t.xyz);
        const forward = new T.Vector3(0, 0, -1).transformDirection(frozen.cameraWorld);
        edgeYaw =
          Math.atan2(-forward.x, -forward.z) -
          (p.model === 'gate' ? Math.atan2(1, 0.32) : Math.atan2(0.48, 1));
        const fit = fitVerticalEdge(frozen, taps, bottom, top[1] - bottom[1], edgeYaw);
        edgeFoot = fit.bottomWorld;
        edgeLocal = bottom;
        preview = fit.pose;
        setMatrix(anchor, preview);
        anchor.visible = true;
        rec.mark('edge-fit', { taps: [...taps], bottom, top, residualPx: fit.residual });
        actions();
        guide('縦の角を軸に左右に回し、隣の壁と輪郭が重なったら固定してください。');
        return;
      }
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
      if (ratio > 0.01) {
        if (base) {
          rec.mark('alignment-invalid', { fractionShort: ratio });
          unplace();
          setState('位置合わせ待ち');
          if (mode !== 'A' && mode !== 'F') placePreview();
          actions();
        }
        throw Error(
          '独立検証点のずれ ' +
            Math.max(...errors).toFixed(1) +
            ' px（短辺の ' +
            (ratio * 100).toFixed(2) +
            '%）。1%を超えたため対応点を撮り直してください。',
        );
      }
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
      if (task === 'check' && base) {
        rec.mark('alignment-invalid', { reason: message(e) });
        unplace();
        setState('位置合わせ待ち');
        placePreview();
      }
      candidate = null;
      if (mode === 'D' && !base && !preview) ready();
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
    if (!quick) unplace();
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
      guide('建物の中心をタップし、大きさ・向きを合わせて確定してください。');
    } else if (mode === 'B') freeze('fit');
    else if (mode === 'F') freeze('edge');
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
  input('visible').onchange = () => {
    if (preview || candidate) anchor.visible = input('visible').checked;
    else apply();
  };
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
      ...methods[method.startsWith('E-') ? 'E' : method].steps.map((step) => {
        const item = document.createElement('li');
        item.textContent = step;
        return item;
      }),
    );
    el('prepare').hidden = !['B', 'C', 'D', 'E'].includes(method);
    say(
      'prepare',
      method === 'B'
        ? '実測した点を使う（任意）'
        : method === 'E'
          ? '比較する建物モデルを選ぶ'
          : '実測した画像設定を使う（任意）',
    );
    el('baseline').hidden = !baseline;
    el('distance-label').hidden = sel('method').value !== 'A';
    start.hidden = baseline;
    start.disabled = !canAR && !method.startsWith('E-');
    say('start', method.startsWith('E-') ? 'この地点でGPSを開始' : 'カメラを開く');
  }
  sel('method').onchange = () => {
    say('message', '');
    say('prep-error', '');
    selectMethod();
  };
  function baselineHelp() {
    const help: Record<string, string> = {
      locar: '建物モデルを選び、別画面で位置情報を許可して建物の方を向きます。',
      deviceorientation: 'カメラ画面で位置と方位を許可し、実物の輪郭にモデルを合わせます。',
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
  let openingBaseline = false;
  async function openBaseline() {
    if (openingBaseline) return;
    openingBaseline = true;
    try {
      const selected = sel('method').value;
      const method = selected.startsWith('E-') ? selected.slice(2) : sel('baseline-method').value;
      if (method === 'webxr' && !canXR) throw Error('この端末は平面配置に対応していません。');
      p = currentProfile();
      quick = false;
      const site = sel('site').value === 'miyako' ? 'heigawa-suimon' : 'lab-chiiki2';
      const siteModel = site === 'heigawa-suimon' ? 'gate' : 'campus';
      const actual =
        method === 'webxr'
          ? 'gate'
          : method === 'marker' || p.model === 'box' || siteModel === 'gate'
            ? siteModel
            : p.model;
      if (actual !== p.model) p = { ...initial(sel('site').value), model: actual };
      mode = 'E-' + method;
      startedAt = performance.now();
      beginRecord(startedAt);
      arm(mode);
      const id = rec.trial!.id;
      const dest = new URL(
        withBase(method === 'webxr' ? '/ar/place/' : '/lab/ar/' + method + '/'),
        location.origin,
      );
      dest.searchParams.set('loc', site);
      dest.searchParams.set('trial', id);
      if (siteModel === 'campus' && actual === 'gate') dest.searchParams.set('model', 'gate');
      await rec.checkpoint();
      history.replaceState({ ...history.state, buildingTrial: id }, '');
      location.assign(dest);
    } catch (e) {
      openingBaseline = false;
      say('message', message(e));
    }
  }
  el('open-baseline').onclick = () => void openBaseline();
  async function restoreBaseline() {
    openingBaseline = false;
    const id = new URLSearchParams(location.search).get('trial') ?? history.state?.buildingTrial;
    if (!id || active()) return;
    const trial = await read<Trial | undefined>('records', id);
    if (!trial || !trial.method.startsWith('E-') || trial.events.some((e) => e.event === 'record-stop'))
      return;
    sel('site').value = trial.site;
    await profiles.load();
    sel('method').value = 'E';
    sel('baseline-method').value = trial.method.slice(2);
    selectMethod();
    baselineHelp();
    mode = trial.method;
    p = trial.profile;
    quick = false;
    stage.hidden = false;
    setup.hidden = true;
    drawer.hidden = true;
    feed.hidden = true;
    for (const key of [
      'align',
      'validate',
      'screen',
      'reset',
      'restart',
      'animate',
      'save-adjust',
      'touch-fit',
      'edge-tools',
      'fine',
      'photo-align',
      'photo-retry',
      'capture-ref',
      'aim',
      'retake-ref',
      'visual-confirm',
      'pending-image',
    ])
      el(key).hidden = true;
    el('baseline-outcome').hidden = false;
    input('note').value = trial.note;
    input('metres').value = input('length-known').value = input('length-observed').value = '';
    sel('condition').selectedIndex = 0;
    rec.resume(trial);
    attemptAt = performance.now() - (Date.now() - Date.parse(trial.started));
    el('retry-candidate').hidden = true;
    setState('比較結果の記録');
    guide('試した方式の結果を選び、「終了」で保存してください。');
    say('record', '記録終了・保存');
  }
  act('baseline-success', () => {
    alignedAt = performance.now();
    rec.mark('aligned', { kind: 'operator-reported', alignmentMs: Math.round(alignedAt - attemptAt) });
    guide('配置成功を記録しました。「終了」で試行を保存してください。');
  });
  act('baseline-failed', () => {
    rec.mark('rejected', { reason: 'operator-reported' });
    guide('配置失敗を記録しました。「終了」で試行を保存してください。');
  });
  const entry = new URLSearchParams(location.search);
  if (['campus', 'miyako'].includes(entry.get('site') ?? '')) sel('site').value = entry.get('site')!;
  if ([...sel('method').options].some((option) => option.value === entry.get('method')))
    sel('method').value = entry.get('method')!;
  void Promise.all([
    capabilities().then((c) => {
      canAR = c.secure && c.camera && c.gl && c.wasm;
      canXR = c.webxr;
      sel('baseline-method').querySelector<HTMLOptionElement>('[value=webxr]')!.disabled = !canXR;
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
  ])
    .then(restoreBaseline)
    .catch((e) => say('message', message(e)));
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void restoreBaseline().catch((err) => say('message', message(err)));
  });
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
    if (active() && !mode.startsWith('E-')) {
      rec.mark('pagehide');
      void end();
    }
  });
}
