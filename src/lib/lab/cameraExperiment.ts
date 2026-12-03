import { baselineFov, cornerError, measureWidth, widthErrorPercent, type Point } from './cameraCalibration';
import { cameraView, captureFrames, sameView, type CameraView, type ExperimentCamera } from './cameraFrame';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById('lens-' + id) as T;
const dialog = element<HTMLDialogElement>('dialog');
const open = element<HTMLButtonElement>('open');
const output = element('status');
const cameraOnly = dialog.dataset.cameraOnly === 'true';
type Action = 'fit' | 'check' | 'corner';
type Fit = { id: number; fov: number; distance: number; view: CameraView };
let fit: Fit | null = null;
let sample: { action: Action; frames: HTMLCanvasElement[]; view: CameraView; points: (Point | null)[]; order: number[];
  width: number; distance: number; condition: string; atMs: number } | null = null;
let scene: ExperimentCamera | null = null;
let getScene: () => ExperimentCamera | null = () => scene;
let stopCamera: (() => void) | undefined;
const records: object[] = [];
const created = performance.now();
const initialOrder = crypto.getRandomValues(new Uint8Array(1))[0] % 2;
let comparisons = 0, anchorNumber = 0, anchoredAt = 0;
let previousStage = '';
let gps = { accuracy: null as number | null, limit: 0 };
let weakSince: number | null = null;
const measured = element<HTMLInputElement>('measured');
const live = element<HTMLVideoElement>('live');
const freeze = element<HTMLButtonElement>('freeze');

if (!cameraOnly) {
  const [{getExperimentScene}, {arState}] = await Promise.all([
    import('../../ar-engines/deviceorientation/controller'), import('../../ar-engines/deviceorientation/state')
  ]);
  getScene = getExperimentScene;
  arState.subscribe(({ stage, gpsAccuracy, gpsAccuracyLimit }) => {
    if (previousStage === stage && gps.accuracy === gpsAccuracy && gps.limit === gpsAccuracyLimit) return;
    gps = { accuracy: gpsAccuracy, limit: gpsAccuracyLimit };
    const weak = stage === 'anchored' && gpsAccuracy !== null && gpsAccuracy > gpsAccuracyLimit;
    if (weak && weakSince === null) {
      weakSince = performance.now();
      element('gps').textContent = '位置情報が粗くなりました。位置の更新を待っています。';
      element('gps').hidden = false;
    } else if (!weak && weakSince !== null) {
      if (stage === 'anchored') {
        const duration = Math.round(performance.now() - weakSince);
        record({action:'gps-recovery', atMs:performance.now()-created, anchorNumber, durationMs:duration, accuracyMeters:gpsAccuracy, limitMeters:gpsAccuracyLimit},
          '位置情報が採用範囲に戻るまで ' + (duration / 1000).toFixed(1) + ' 秒');
      }
      weakSince = null;
      element('gps').hidden = true;
    }
    if (previousStage === stage) return;
    previousStage = stage;
    if (stage === 'anchored') { anchorNumber++; anchoredAt = performance.now(); }
    open.hidden = stage !== 'coarse' && stage !== 'anchored';
    element<HTMLButtonElement>('corner').disabled = stage !== 'anchored';
    if (stage === 'error' && dialog.open) dialog.close();
  });
}

function record(data: object, description: string) {
  records.push(data);
  const item = document.createElement('li');
  item.textContent = description;
  element('history').append(item);
  element<HTMLButtonElement>('save').disabled = false;
}

function endPick() {
  sample = null;
  if (!cameraOnly) { live.pause(); live.srcObject = null; }
  element('aim').hidden = true;
  element('photo').replaceChildren();
  element('picker').hidden = true;
  element('settings').hidden = false;
}

function invalidate() {
  endPick();
  fit = null;
  scene?.setVerticalFov?.(baselineFov);
  element<HTMLInputElement>('default').checked = true;
  element('comparison').hidden = true;
  output.textContent = '画面またはカメラの条件が変わりました。現在の向き・倍率で測り直してください。';
}

function refreshView() {
  if (!scene || (!fit && !sample)) return;
  try {
    const current = cameraView(scene);
    if ((fit && !sameView(fit.view, current)) || (sample && !sameView(sample.view, current))) invalidate();
  } catch { invalidate(); }
}
function syncViewport() {
  // On mobile the CSS large viewport (100vh) can extend behind the browser toolbar.
  document.documentElement.style.setProperty('--lab-camera-width', innerWidth + 'px');
  document.documentElement.style.setProperty('--lab-camera-height', innerHeight + 'px');
  refreshView();
}
syncViewport();
window.addEventListener('resize', syncViewport);
// A change of lens/zoom need not resize the viewport.
const viewTimer = window.setInterval(refreshView, 750);
window.addEventListener('pagehide', event => {
  stopCamera?.();
  if (cameraOnly && dialog.open) dialog.close();
  if (!event.persisted) clearInterval(viewTimer);
});

open.onclick = async () => {
  if (!cameraOnly) {
    scene = getScene();
    refreshView();
    dialog.showModal();
    scene?.setPreviewCovered?.(true);
    return;
  }
  open.disabled = true;
  const access = element('access');
  access.textContent = '背面カメラの準備中…';
  // Keep the same playing track and element from permission through capture on Safari.
  const fitButton = element<HTMLButtonElement>('fit');
  fitButton.disabled = true;
  let stream: MediaStream | undefined;
  let closed = false;
  const stop = () => {
    closed = true;
    stream?.getTracks().forEach(track => track.stop());
    live.pause(); live.srcObject = null; scene = null;
  };
  stopCamera = stop;
  try {
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
    if (closed) { stop(); return; }
    live.srcObject = stream;
    dialog.showModal();
    await live.play();
    if (closed) return;
    scene = {cameraFeed:live};
    fitButton.disabled = false;
    access.textContent = '';
  } catch {
    if (closed) return;
    stop();
    if (dialog.open) dialog.close();
    access.textContent = 'カメラを開けませんでした。ブラウザでカメラを許可して、もう一度押してください。';
  } finally { open.disabled = false; }
};
element('close').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  scene?.setPreviewCovered?.(false);
  endPick();
  if (cameraOnly) {
    invalidate(); stopCamera?.();
    stopCamera = undefined;
    output.textContent = '';
  }
});
element('cancel').onclick = endPick;

function applyChoice() {
  refreshView();
  if (fit) scene?.setVerticalFov?.(measured.checked ? fit.fov : baselineFov);
}
measured.onchange = applyChoice;
element<HTMLInputElement>('default').onchange = applyChoice;

async function begin(action: Action) {
  try {
    scene = getScene();
    if (!scene) throw Error('位置情報とカメラの準備を待ってから試してください。');
    refreshView();
    const view = cameraView(scene);
    const width = element<HTMLInputElement>('width').valueAsNumber;
    const distance = element<HTMLInputElement>('distance').valueAsNumber;
    if (action !== 'corner' && ![width, distance].every(n => Number.isFinite(n) && n > 0)) {
      throw Error('紙の幅とレンズからの距離をcmで入力してください。');
    }
    if (action !== 'fit' && !fit) throw Error('先に紙の両端で画角を測ってください。');
    if (action === 'check' && fit && Math.abs(distance / fit.distance - 1) < .15) {
      throw Error('検算には、画角を測った位置から距離を15%以上変えてください。');
    }
    if (action === 'corner' && previousStage !== 'anchored') throw Error('モデルの位置を確定してから測ってください。');
    const order = (initialOrder + comparisons) % 2 === 0 ? [1, 2] : [2, 1];
    sample = { action, frames: [], view, points: [], order, width, distance, condition: element<HTMLSelectElement>('condition').value,
      atMs: performance.now() - created };
    element('settings').hidden = true;
    element('aim').hidden = false;
    element('aim-guide').textContent = action === 'corner' ? '採点する実物の角に向け、静止して撮ります。' : '紙の両端が見えるよう中央に映し、正面から撮ります。';
    freeze.disabled = true;
    if (!cameraOnly) live.srcObject = scene.cameraFeed!.srcObject;
    const aiming = sample;
    try { if (!cameraOnly || live.paused) await live.play(); }
    catch (error) { if (sample !== aiming) return; throw error; }
    if (sample === aiming) freeze.disabled = false;
  } catch (e) { endPick(); output.textContent = (e as Error).message; }
}
element('back').onclick = endPick;
freeze.onclick = () => {
  refreshView();
  if (!sample || !scene) return;
  try {
    sample.frames = captureFrames(scene, live, sample.view, sample.action === 'corner' ? fit!.fov : undefined);
    sample.atMs = performance.now() - created;
    if (!cameraOnly) { live.pause(); live.srcObject = null; }
    element('aim').hidden = true;
    element('picker').hidden = false;
    showFrame();
  } catch (e) { endPick(); output.textContent = (e as Error).message; }
};
for (const action of ['fit', 'check', 'corner'] as const) element(action).onclick = () => begin(action);

function showFrame() {
  if (!sample) return;
  const n = sample.points.length;
  const corner = sample.action === 'corner';
  const image = sample.frames[corner && n > 0 ? sample.order[n - 1] : 0];
  element('missing').hidden = !corner;
  element('photo').replaceChildren(image);
  element('prompt').textContent = corner
    ? ['実写の目印の角をタップ', '重ね合わせ1で対応するモデルの角をタップ', '重ね合わせ2で同じモデルの角をタップ'][n]
    : n === 0 ? '静止画で紙の左端をタップ' : '同じ辺の右端をタップ';
  image.onclick = (e) => {
    refreshView();
    if (!sample) return;
    const rect = image.getBoundingClientRect();
    sample.points.push({x: (e.clientX - rect.left) * image.width / rect.width, y: (e.clientY - rect.top) * image.height / rect.height});
    advance();
  };
}
function advance() {
  if (!sample) return;
  if (sample.points.length < (sample.action === 'corner' ? 3 : 2)) { showFrame(); return; }
  try { finishMeasurement(); endPick(); }
  catch (error) {
    sample.points = [];
    showFrame();
    element('prompt').textContent = (error as Error).message + ' 左端から選び直してください。';
  }
}
element('missing').onclick = () => {
  refreshView();
  if (sample?.action !== 'corner') return;
  if (!sample.points.length) sample.points = [null, null, null];
  else sample.points.push(null);
  advance();
};
element('repeat').onclick = () => { if (sample) { sample.points = []; showFrame(); } };

function finishMeasurement() {
  if (!sample) return;
  const { action, points, view, width, distance, atMs, condition } = sample;
  const info = { action, atMs, ...(cameraOnly ? {} : {gpsAccuracyMeters:gps.accuracy, gpsLimitMeters:gps.limit}), screenWidthPx: view.width, screenHeightPx: view.height, videoWidth: view.videoWidth,
    videoHeight: view.videoHeight, screenAngle: view.angle, zoom: view.zoom };
  if (action === 'corner' && fit) {
    const real = points[0];
    const offsets = sample.order.map((_, i) => real && points[i + 1] ? cornerError(real, points[i + 1]!, view) : null);
    const before = offsets[sample.order.indexOf(1)], after = offsets[sample.order.indexOf(2)];
    const label = (entry: typeof before) => entry ? entry.distancePx.toFixed(1) + ' px' : '判定不能';
    record({ ...info, fitId: fit.id, condition, anchorNumber, msAfterAnchor: Math.round(created + atMs - anchoredAt),
      realVisible: !!real, firstOverlay: sample.order[0] === 1 ? 'baseline' : 'measured', before, after },
      condition + '：角のずれ　既定 ' + label(before) + ' ／ 実測 ' + label(after));
    comparisons++;
    output.textContent = '同じカメラ映像と視点で記録しました。';
    return;
  }
  const observation = measureWidth(points[0]!, points[1]!, width, distance, view);
  if (action === 'fit') {
    fit = { id: records.length + 1, fov: observation.fov, distance, view };
    measured.checked = true;
    applyChoice();
    element('comparison').hidden = false;
    element('estimate').textContent = 'この画面の実測縦画角 ' + fit.fov.toFixed(1) + '°';
    record({ ...info, fitId: fit.id, widthCm: width, distanceCm: distance, spanPx: observation.span, verticalFovDeg: fit.fov },
      '画角 ' + fit.fov.toFixed(1) + '°（距離 ' + distance + ' cm）');
    output.textContent = cameraOnly ? '画角を記録しました。別の距離で検算してください。' : '実測値をライブ表示に適用しました。別の距離で検算できます。';
  } else if (fit) {
    const before = widthErrorPercent(observation.span, width, distance, view.height, baselineFov);
    const after = widthErrorPercent(observation.span, width, distance, view.height, fit.fov);
    record({ ...info, fitId: fit.id, widthCm: width, distanceCm: distance, spanPx: observation.span, baselineErrorPercent: before, measuredErrorPercent: after },
      '別距離 ' + distance + ' cm の幅誤差　既定 ' + before.toFixed(1) + '% ／ 実測 ' + after.toFixed(1) + '%');
    output.textContent = '0%に近いほど紙の見かけ幅と一致します。正は大きく、負は小さく予測した値です。';
  }
}

element('save').onclick = () => {
  const params = new URLSearchParams(location.search);
  const site = cameraOnly ? 'camera-only' : params.get('placement') === 'indoor' ? 'indoor' : params.get('loc') === 'lab-chiiki2' ? 'lab-chiiki2' : 'heigawa-suimon';
  const blob = new Blob([JSON.stringify({ schema: 1, method: cameraOnly ? 'camera-only' : 'C', site, indoorOrCampusGate: params.get('model') === 'gate' || site === 'indoor',
    locationOverridden: ['lat','lon'].some(key => params.has(key)), baselineFovDeg: baselineFov, records }, null, 2)], {type: 'application/json'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'ar-camera-comparison.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
