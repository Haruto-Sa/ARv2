/**
 * controller.ts (Pattern C) — main.ts をエンジン呼び出し + UI状態更新の
 * 「コントローラ」層として再構成したもの。3段位置合わせ(GPS粗配置 → シルエット
 * 合わせ → ローカル追従)のAR計算ロジック自体(座標変換・ヘディング補正・
 * リグ追従の幾何計算)は一切変更していない。ここでは「エンジンのコールバックを
 * 受けて arState(Svelte store)を更新する」ことと「Svelteコンポーネントからの
 * 操作(ボタン・ドラッグ)をエンジンへ橋渡しする」ことだけを行う。DOM操作は
 * 一切しない(Svelteコンポーネント側の責務)。
 *
 * ステートマシン:
 *   intro → (権限取得) → gps-acquiring → coarse → aligning → anchored
 *                                                    ↑           │合わせ直す
 *                                                    └───────────┘
 *
 * ステージ2(aligning)はカメラヨー追従リグ方式:
 * ワールド固定のままだと実物とシルエットが画面上で一緒に動き、ユーザーが
 * 差を詰められないため、シルエットを毎フレーム カメラ位置+カメラヨーに
 * 追従させて画面中央に固定する(ピッチ/ロールはワールド固定のまま)。
 * ユーザーは体を回して実物を輪郭の後ろに重ね、タップで確定する。
 * 確定の瞬間、端末は物理的に βtrue を向いているので、カメラ quaternion との
 * 差からヨー補正をコンパス非依存で逆算できる。
 */
import * as THREE from 'three';
import { get } from 'svelte/store';
import { LocationScene } from './engine';
import { applyModelTransform, prepareModelInstance } from './modelTransform';
import { calcBearing, calcDistanceMeters, normalizeDeg180 } from '../../lib/geo/geodesy';
import { isIndoorPlacement, reportTargetDirection, loadComparisonLocation, requestOrientationAccess } from '../../lib/ar/indoorPlacement';
import { loadLocationConfig, type LocationConfig } from '../../lib/config/locationConfig';
import { normalizeIntoOrigin, type LoadedModel } from '../../lib/model/normalizeModel';
import { loadModel } from '../../lib/loaders/loadModel';
import { withBase } from '../../lib/paths';
import { createSilhouette } from '../../lib/ar/silhouette';
import { bearingFromQuaternion, bearingToThreeYawRad, computeHeadingCorrection } from '../../lib/alignment/heading';
import { AlignmentMetrics } from '../../lib/debug/metrics';
import { copyTextToClipboard } from '../../lib/debug/overlay';
import { arState, type Stage } from './state';

type GeoPosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
};

const GPS_READY_ACCURACY_METERS = 30;
const ALIGN_MAX_DISTANCE_METERS = 300;
const GPS_TIMEOUT_MS = 45000;

// three.js/エンジンのインスタンスはリアクティブ store に乗せず、モジュール
// ローカルに保持する(store はUI表示用の値だけを持つ)。
let scene: LocationScene | null = null;
let target: LocationConfig | null = null;
let template: LoadedModel | null = null;
let modelScale = 1;
let lastGps: GeoPosition | null = null; // 平滑化済み(注入された)GPS
let lastSample: GeoPosition | null = null; // 平滑化前のサンプル
let configLoaded = false;
let onsite = false;
let indoor = false;
let cameraReady = false;

let coarseAnchor: THREE.Group | null = null;
let silhouette: THREE.Object3D | null = null;

let rig: THREE.Group | null = null;
let rigHolder: THREE.Group | null = null;
let rigSilhouette: THREE.Object3D | null = null;
let rigDistance = 50;
let rigBearing = 0;
let dyAdjustMeters = 0;

let anchoredObject: THREE.Group | null = null;
let mixer: THREE.AnimationMixer | null = null;
let actions: THREE.AnimationAction[] = [];
let confirmGps: GeoPosition | null = null;
let gpsTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

const metrics = new AlignmentMetrics();

const tmpQuat = new THREE.Quaternion();
const tmpVec = new THREE.Vector3();

function setDebugRow(key: string, value: string): void {
  if (onsite) return;
  arState.update((s) => ({ ...s, debugRows: { ...s.debugRows, [key]: value } }));
}

function flash(message: string): void {
  arState.update((s) => ({ ...s, debugFlash: message }));
  setTimeout(() => arState.update((s) => (s.debugFlash === message ? { ...s, debugFlash: '' } : s)), 4000);
}

function transition(stage: Stage): void {
  arState.update((s) => ({ ...s, stage }));
  setDebugRow('stage', stage);
  console.log(`[deviceorientation] stage → ${stage}`);
}

function showError(message: string): void {
  if (get(arState).stage === 'error') return;
  if (gpsTimeoutTimer) clearTimeout(gpsTimeoutTimer);
  scene?.dispose();
  scene = null;
  arState.update((s) => ({ ...s, errorMessage: message }));
  transition('error');
}

// --- 権限(iOS のモーションセンサー) ---

// --- 設定・モデル ---

async function loadTarget(): Promise<void> {
  const result = onsite
    ? await loadLocationConfig(withBase('/config/locations/heigawa-suimon.json'))
    : await loadComparisonLocation();
  if (result.issues.length) {
    if (onsite) throw new Error(result.issues.join(' '));
    console.warn('[deviceorientation] 設定の不足:\n - ' + result.issues.join('\n - '));
  }
  const cfg = result.config;
  target = cfg;
  metrics.targetId = cfg.id;
  let initialFix: GeolocationPosition | undefined;
  if (onsite) {
    if (!navigator.geolocation) throw new Error('この端末では位置情報を取得できません。');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラを起動できません。');
    arState.update(st => ({ ...st, gpsAccuracyLimit: Math.min(cfg.smoothing.gpsMinAccuracy, GPS_READY_ACCURACY_METERS) }));
    initialFix = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('位置情報の許可と電波状況を確認してください。')),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }));
    const { latitude, longitude, accuracy } = initialFix.coords;
    const distance = calcDistanceMeters(latitude, longitude, cfg.latitude!, cfg.longitude!);
    if (distance - accuracy > ALIGN_MAX_DISTANCE_METERS) {
      showError(`ここから閉伊川水門までは約${Math.round(distance).toLocaleString('ja-JP')} mです。水門から300 m以内で開始してください。`);
      return;
    }
  }
  startLocationScene(cfg, initialFix);

  const loaded = await loadModel(withBase(cfg.modelPath));
  if (get(arState).stage === 'error') return;
  const model = new THREE.Group();
  const { finalScale } = normalizeIntoOrigin(loaded.root, cfg);
  model.add(loaded.root);
  template = { ...loaded, root: model, bboxMinY: 0 };

  modelScale = finalScale;

  configLoaded = true;
  console.log(`[deviceorientation] target loaded: ${cfg.id} (${cfg.modelPath})`);
  maybeEnterCoarse();
}

// --- LocationScene 起動とGPSハンドリング ---

function startLocationScene(config: LocationConfig, initialFix?: GeolocationPosition): void {
  const fieldTrial = !onsite && new URLSearchParams(location.search).has('trial');
  const gpsMinAccuracy = indoor || fieldTrial ? config.smoothing.gpsMinAccuracy
    : Math.min(config.smoothing.gpsMinAccuracy, GPS_READY_ACCURACY_METERS);
  arState.update(st => ({ ...st, gpsAccuracyLimit: gpsMinAccuracy }));
  const s = new LocationScene({
    site: { latitude: config.latitude!, longitude: config.longitude! },
    gpsMinDistance: config.smoothing.ignoreSmallGpsMovementMeters,
    gpsMinAccuracy,
    onPlaybackBlocked: resumeVideo => arState.update(st => ({ ...st, resumeVideo })),
    onCameraReady: () => {
      arState.update(st => ({ ...st, resumeVideo: null }));
      cameraReady = true;
      if (onsite) s.reconnectOrientation();
      maybeEnterCoarse();
    },
    onCameraError: () => showError('カメラを起動できません。カメラの許可を確認してください。'),
    onGpsDenied: () => showError('位置情報の利用が許可されていません。'),
    localHeight: config.altitudeReference === 'local-ground',
  });
  scene = s;

  s.onGpsSample((sample) => {
    lastSample = sample;
    if (!onsite) metrics.recordGpsSample(sample);
    setDebugRow('GPS精度', `${sample.accuracy.toFixed(1)}m`);
    if (get(arState).gpsAccuracy !== sample.accuracy) {
      arState.update((st) => ({ ...st, gpsAccuracy: sample.accuracy }));
    }
    if (!onsite && get(arState).stage === 'anchored' && confirmGps) {
      const drift = calcDistanceMeters(confirmGps.latitude, confirmGps.longitude, sample.latitude, sample.longitude);
      setDebugRow('GPSドリフト', `${drift.toFixed(1)}m`);
    }
  });

  s.onGpsUpdate((pos) => {
    lastGps = pos;
    if (!onsite) reportTargetDirection(config, pos.latitude, pos.longitude);
    const stage = get(arState).stage;
    if (stage === 'gps-acquiring') maybeEnterCoarse();
    if (stage === 'coarse') updateCoarseHud();
    if (stage === 'aligning') updateRigParams();
  });

  s.onOrientationStatus((status) => {
    if (onsite && status === 'sensor') maybeEnterCoarse();
    if (status === 'touch') {
      if ((!onsite && get(arState).debugEnabled) || indoor) {
        arState.update((st) => ({
          ...st,
          trackingBannerText: '方位を取得できません。画面をドラッグして見回してください。',
          trackingBannerVisible: true,
        }));
      } else {
        showError('この端末では方位センサーが利用できないため、現地ARを開始できません。モーションセンサーを許可してからお試しください。');
      }
    }
  });

  s.onBeforeRender(handleFrame);

  // iOS: 許可取得後の orientation 再接続
  if (!onsite) s.reconnectOrientation();
  if (initialFix) s.handleGpsPosition(initialFix);

  gpsTimeoutTimer = setTimeout(() => {
    if (get(arState).stage === 'gps-acquiring') {
      if (lastGps && !cameraReady && !get(arState).resumeVideo) showError('カメラの映像が届いていません。利用許可を確認して再度お試しください。');
      else if (!lastGps) showError('十分な精度の位置情報を取得できませんでした。屋外の見通しの良い場所で再度お試しください。');
    }
  }, GPS_TIMEOUT_MS);
}

function maybeEnterCoarse(): void {
  if (get(arState).stage !== 'gps-acquiring') return;
  if (!configLoaded || !cameraReady || !scene?.isOriginReady || !lastGps) return;
  if (onsite && scene.orientationStatus !== 'sensor') return;
  if (indoor) {
    startSensorTracking(null);
    return;
  }
  if (lastGps.accuracy > get(arState).gpsAccuracyLimit) return;
  enterCoarse();
}

// --- ステージ1: 粗配置 ---

function enterCoarse(): void {
  if (!scene || !target || !template) return;

  if (!coarseAnchor) {
    const sil = silhouette ??= createSilhouette(template);
    applyModelTransform(sil, template, { scale: modelScale, rotationDeg: target.yawDeg, heightOffset: 0 });
    const anchor = new THREE.Group();
    anchor.add(sil);
    scene.addAtLatLon(anchor, target.latitude!, target.longitude!, target.altitude);
    coarseAnchor = anchor;
  }

  transition('coarse');
  updateCoarseHud();
}

function updateCoarseHud(): void {
  if (!target || !lastGps) return;
  const distance = calcDistanceMeters(lastGps.latitude, lastGps.longitude, target.latitude!, target.longitude!);
  const bearing = calcBearing(lastGps.latitude, lastGps.longitude, target.latitude!, target.longitude!);
  arState.update((s) => ({
    ...s,
    coarseDistance: distance,
    coarseBearing: bearing,
    startAlignDisabled: distance > ALIGN_MAX_DISTANCE_METERS,
  }));
  setDebugRow('距離', `${distance.toFixed(1)}m`);
  setDebugRow('βtrue', `${bearing.toFixed(1)}°`);
}

// --- ステージ2: シルエット合わせ ---

function enterAligning(): void {
  if (!scene || !target || !template) return;

  if (coarseAnchor) {
    scene.remove(coarseAnchor);
    coarseAnchor = null;
  }
  removeAnchoredObject();

  const newRig = new THREE.Group();
  const holder = new THREE.Group();
  const sil = silhouette ??= createSilhouette(template);
  newRig.add(holder);
  holder.add(sil);
  scene.addSceneObject(newRig);

  rig = newRig;
  rigHolder = holder;
  rigSilhouette = sil;
  updateRigParams();

  if (!onsite) metrics.markStage2Start();
  transition('aligning');
}

/** GPS更新時に距離・方位を取り直し、リグ内のシルエット配置を更新する。 */
function updateRigParams(): void {
  if (!target || !template || !lastGps || !rigHolder || !rigSilhouette) return;

  rigDistance = calcDistanceMeters(lastGps.latitude, lastGps.longitude, target.latitude!, target.longitude!);
  rigBearing = calcBearing(lastGps.latitude, lastGps.longitude, target.latitude!, target.longitude!);

  // リグはカメラヨーに追従するため、シルエットのローカルヨーには βtrue を足し込んで
  // 「βtrue 方向から見たときの実際の見え方」を再現する(three.js Y回転 = 回転角 + βtrue)
  applyModelTransform(rigSilhouette, template, {
    scale: modelScale,
    rotationDeg: target.yawDeg + rigBearing,
    heightOffset: 0,
  });
  rigHolder.position.set(0, 0, -rigDistance); // y は毎フレーム更新
}

/** 毎フレーム: リグをカメラ位置+カメラヨーに追従させる(ピッチ/ロールはワールド固定)。 */
function handleFrame(deltaSeconds: number): void {
  if (!scene) return;
  const stage = get(arState).stage;

  if (stage === 'aligning' && rig && rigHolder && target) {
    const camPos = scene.getCameraWorldPosition(tmpVec);
    const camQuat = scene.getCameraQuaternion(tmpQuat);
    rig.position.copy(camPos);
    rig.rotation.set(0, bearingToThreeYawRad(bearingFromQuaternion(camQuat)), 0);
    const worldBaseY = target.altitude + dyAdjustMeters;
    rigHolder.position.y = worldBaseY - camPos.y;
    setDebugRow('βvirtual', `${bearingFromQuaternion(camQuat).toFixed(1)}°`);
    if (metrics.stage2StartTs !== null) {
      setDebugRow('stage2経過', `${((Date.now() - metrics.stage2StartTs) / 1000).toFixed(0)}s`);
    }
  }

  if (stage === 'anchored' && mixer) {
    mixer.update(deltaSeconds);
  }
}

/** AlignTouchLayer.svelte から呼ばれる。上下ドラッグのピクセル差分をメートルへ変換して高さ補正に加える。 */
export function adjustHeight(dyPixels: number): void {
  if (!scene) return;
  const metersPerPixel = (2 * rigDistance * Math.tan((scene.verticalFov / 2) * (Math.PI / 180))) / window.innerHeight;
  dyAdjustMeters += dyPixels * metersPerPixel;
  setDebugRow('高さ補正', `${dyAdjustMeters.toFixed(1)}m`);
}

/** AlignTouchLayer.svelte から呼ばれる(ドラッグを伴わないタップ確定)。 */
export function confirmTap(): void {
  if (get(arState).stage === 'aligning') confirmAlignment();
}

// --- 確定 → ステージ3 ---

function confirmAlignment(): void {
  const gps = lastGps;
  if (!scene || !target || !gps) return;

  const camQuat = scene.getCameraQuaternion();
  const result = computeHeadingCorrection({
    cameraQuaternion: camQuat,
    userLat: gps.latitude,
    userLon: gps.longitude,
    targetLat: target.latitude!,
    targetLon: target.longitude!,
  });
  const distance = calcDistanceMeters(gps.latitude, gps.longitude, target.latitude!, target.longitude!);

  if (!onsite) metrics.markConfirm({
    correctionDeg: result.correctionDeg,
    trueBearingDeg: result.trueBearingDeg,
    virtualBearingDeg: result.virtualBearingDeg,
    distanceMeters: distance,
    gpsAccuracyMeters: gps.accuracy ?? null,
    lat: gps.latitude,
    lon: gps.longitude,
    trackingMode: 'sensor',
  });
  confirmGps = gps;
  setDebugRow('補正値', `${result.correctionDeg.toFixed(1)}°`);
  console.log(
    `[deviceorientation] confirm: βtrue=${result.trueBearingDeg.toFixed(1)}° βv=${result.virtualBearingDeg.toFixed(1)}° 補正=${result.correctionDeg.toFixed(1)}°`
  );

  removeRig();
  startSensorTracking(result.correctionDeg);
}

function removeRig(): void {
  if (rig && scene) {
    scene.removeSceneObject(rig);
  }
  rig = null;
  rigHolder = null;
  rigSilhouette = null;
}

function startSensorTracking(correctionDeg: number | null): void {
  if (!scene || !target || !template) return;

  if (correctionDeg !== null) {
    scene.setYawCorrectionDeg(correctionDeg);
    scene.useRelativeOrientation(true);
  }

  const inst = template.root.clone(true);
  applyModelTransform(inst, template, { scale: modelScale, rotationDeg: target.yawDeg, heightOffset: 0 });
  prepareModelInstance(inst);

  if (template.animations.length) {
    mixer = new THREE.AnimationMixer(inst);
    actions = template.animations.map((clip) => {
      const action = mixer!.clipAction(clip);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      return action;
    });
  }

  const anchor = new THREE.Group();
  anchor.add(inst);
  scene.addAtLatLon(anchor, target.latitude!, target.longitude!, target.altitude + dyAdjustMeters);
  anchoredObject = anchor;

  enterAnchored();
}

function enterAnchored(): void {
  const hasAnim = actions.length > 0;
  arState.update((s) => ({ ...s, hasAnim, animOpen: false }));
  if (onsite || !get(arState).debugEnabled) {
    arState.update((s) => ({ ...s, trackingBannerVisible: true }));
    setTimeout(() => arState.update((s) => ({ ...s, trackingBannerVisible: false })), 6000);
  }
  setDebugRow('追従', 'sensor');
  transition('anchored');
}

function removeAnchoredObject(): void {
  if (anchoredObject && scene) {
    scene.remove(anchoredObject);
  }
  anchoredObject = null;
  mixer = null;
  actions = [];
  arState.update((s) => ({ ...s, animOpen: false }));
}

// --- アニメーション ---

function playOpenClose(open: boolean): void {
  for (const action of actions) {
    const duration = action.getClip().duration;
    action.enabled = true;
    action.paused = false;
    if (open) {
      action.timeScale = 1;
      if (action.time >= duration) action.time = 0;
    } else {
      action.timeScale = -1;
      if (action.time <= 0) action.time = duration;
    }
    action.play();
  }
}

// --- UI 操作(Svelteコンポーネントから呼ばれる) ---

export async function handleStart(publicOnsite = false): Promise<void> {
  onsite = publicOnsite;
  indoor = !onsite && isIndoorPlacement();
  try {
    if (!await requestOrientationAccess()) {
      showError('モーションセンサーが許可されませんでした。設定から許可して再度お試しください。');
      return;
    }
    transition('gps-acquiring');
    await loadTarget();
  } catch (error) {
    showError(`ARを開始できませんでした。 ${(error as Error)?.message ?? error}`);
  }
}

/** Only the comparison route mounts the camera experiment. */
export function getExperimentScene(): LocationScene | null {
  return !onsite && cameraReady && ['coarse', 'anchored'].includes(get(arState).stage) ? scene : null;
}

export function handleStartAlign(): void {
  if (get(arState).stage === 'coarse') enterAligning();
}

export function handleAnimToggle(): void {
  const next = !get(arState).animOpen;
  arState.update((s) => ({ ...s, animOpen: next }));
  playOpenClose(next);
}

export function handleRealign(): void {
  if (!scene) return;
  removeAnchoredObject();
  scene.setYawCorrectionDeg(0);
  scene.useRelativeOrientation(false);
  confirmGps = null;
  enterAligning();
}

export function handleRetry(): void {
  window.location.reload();
}

// --- デバッグオーバーレイの操作 ---

export function recordResidual(): void {
  const sample = lastSample;
  if (!target || !sample) {
    flash('GPSサンプルがありません');
    return;
  }
  if (!scene) {
    flash('シーンがありません');
    return;
  }
  const trueBearingNow = calcBearing(sample.latitude, sample.longitude, target.latitude!, target.longitude!);
  const virtualBearingNow = bearingFromQuaternion(scene.getCameraQuaternion());
  const residual = normalizeDeg180(trueBearingNow - virtualBearingNow);
  const drift = confirmGps
    ? calcDistanceMeters(confirmGps.latitude, confirmGps.longitude, sample.latitude, sample.longitude)
    : null;
  metrics.recordDrift({ gpsDriftMeters: drift, yawResidualDeg: residual });
  flash(`ヨー残差 ${residual.toFixed(1)}° を記録しました`);
}

export async function copyResults(): Promise<void> {
  const json = metrics.toJSON();
  delete (json as any).gpsSamples; // クリップボードには要約のみ(生サンプルは巨大)
  const text = `${metrics.toMarkdownSnippet()}\n\`\`\`json\n${JSON.stringify(json, null, 2)}\n\`\`\`\n`;
  const ok = await copyTextToClipboard(text);
  flash(ok ? '計測結果をコピーしました' : 'コピーに失敗しました');
}
