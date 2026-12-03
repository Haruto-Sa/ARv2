import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadLocationConfig } from '../config/locationConfig';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { normalizeIntoOrigin } from './normalizeModel';
import { withBase } from '../paths';
import { createGateDrill, gateCaptions } from './gateDrill';
import { createAnimationPlayback } from './animationPlayback';

export async function startViewer() {
  const canvas = document.getElementById('model-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor('#e0e9ec');
  let model;
  let config;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    ({ config } = await loadLocationConfig(withBase('/config/locations/heigawa-suimon.json'), controller.signal));
    const url = new URL(withBase(config.modelPath), location.href);
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Model download failed: ${response.status}`);
    const data = await response.arrayBuffer();
    clearTimeout(timer);
    const gltf = await new GLTFLoader().parseAsync(data, new URL('.', url).href);
    model = { root: gltf.scene, animations: gltf.animations };
  } catch (error) {
    renderer.dispose();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const scene = new THREE.Scene();
  const wrapper = new THREE.Group();
  const normalized = normalizeIntoOrigin(model.root, config);
  wrapper.scale.setScalar(normalized.finalScale);
  wrapper.rotation.set(THREE.MathUtils.degToRad(config.pitchDeg), THREE.MathUtils.degToRad(config.yawDeg), THREE.MathUtils.degToRad(config.rollDeg));
  wrapper.add(model.root);
  scene.add(wrapper);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x677b83, 2.5));
  const light = new THREE.DirectionalLight(0xffffff, 2.3);
  light.position.set(5, 10, 8);
  scene.add(light);
  const bounds = new THREE.Box3().setFromObject(wrapper);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const radius = Math.max(sphere.radius, .01);
  const camera = new THREE.PerspectiveCamera(45, 1, radius / 100, radius * 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = radius * 1.2;
  controls.maxDistance = radius * 12;
  controls.target.copy(sphere.center);
  const overviewDirection = (normalized.bbox.depth > normalized.bbox.width
    ? new THREE.Vector3(1, .45, .25)
    : new THREE.Vector3(.25, .45, 1)).normalize().applyQuaternion(wrapper.quaternion);
  const resize = () => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    requestRender();
  };
  const reset = () => {
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), overviewDirection).normalize();
    const up = new THREE.Vector3().crossVectors(overviewDirection, right);
    const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    let distance = controls.minDistance;
    for (const x of [bounds.min.x, bounds.max.x])
      for (const y of [bounds.min.y, bounds.max.y])
        for (const z of [bounds.min.z, bounds.max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(sphere.center);
          distance = Math.max(distance, corner.dot(overviewDirection) + Math.max(
            Math.abs(corner.dot(right)) / (tangent * camera.aspect), Math.abs(corner.dot(up)) / tangent));
        }
    distance *= 1.15;
    camera.position.copy(sphere.center).addScaledVector(overviewDirection, distance);
    controls.update();
  };
  const turn = (angle: number) => {
    camera.position.sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle).add(controls.target);
    controls.update();
  };
  const zoom = (factor: number) => {
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
    camera.position.copy(controls.target).add(offset); controls.update();
  };
  document.getElementById('turn-left')!.onclick = () => turn(-Math.PI / 8);
  document.getElementById('turn-right')!.onclick = () => turn(Math.PI / 8);
  document.getElementById('zoom-in')!.onclick = () => zoom(.8);
  document.getElementById('zoom-out')!.onclick = () => zoom(1.25);
  document.getElementById('reset-view')!.onclick = reset;
  const clips = config.animation.enabled ? model.animations.filter(clip => !config.animation.clips || config.animation.clips.includes(clip.name)) : [];
  const playback = createAnimationPlayback(model.root, clips, config.animation.loop, config.animation.timeScale);
  const play = document.getElementById('play-model') as HTMLButtonElement;
  const seek = document.getElementById('seek-model') as HTMLInputElement;
  document.getElementById('animation-controls')!.hidden = !playback.available;
  const syncPlayback = () => {
    play.setAttribute('aria-pressed', String(playback.playing));
    play.textContent = playback.playing ? '動きを止める' : '動きを再生';
    seek.value = String(playback.progress * 100);
    seek.setAttribute('aria-valuetext', `動きの位置 ${Math.round(playback.progress * 100)}%`);
  };
  const drillButton = document.getElementById('gate-drill') as HTMLButtonElement;
  const status = document.getElementById('viewer-status')!;
  const drill = createGateDrill(playback, config.animation.timeScale, (phase, silent) => {
    status.textContent = gateCaptions[phase] + (silent ? '（字幕のみ）' : '');
    drillButton.disabled = phase === 'warning' || phase === 'closing';
    syncPlayback();
    requestRender();
  });
  drillButton.onclick = () => drill.start();
  function stopDrill() {
    if (drill.phase === 'open') return;
    drill.stop();
    drillButton.disabled = false;
    status.textContent = '';
  }
  play.onclick = () => { stopDrill(); playback.toggle(); syncPlayback(); requestRender(); };
  seek.oninput = () => { stopDrill(); playback.seek(Number(seek.value) / 100); syncPlayback(); requestRender(); };
  syncPlayback();
  let frame = 0;
  let previousTime: number | undefined;
  let stopped = false;
  function requestRender() {
    if (!frame && !stopped && !document.hidden) frame = requestAnimationFrame(render);
  }
  function render(time: number) {
    frame = 0;
    // Active elapsed time controls the clip and its captions, even on slow renderers.
    // cancelRender resets the clock while the page is hidden.
    const dt = (time - (previousTime ?? time)) / 1000;
    previousTime = playback.playing || drill.phase === 'closing' ? time : undefined;
    if (drill.phase === 'closing') { drill.update(dt); syncPlayback(); }
    if (playback.playing) { playback.update(dt); syncPlayback(); }
    renderer.render(scene, camera);
    if (playback.playing || drill.phase === 'closing') requestRender();
  }
  function cancelRender() {
    cancelAnimationFrame(frame);
    frame = 0;
    previousTime = undefined;
  }
  const visibilityChanged = () => {
    cancelRender();
    requestRender();
  };
  document.addEventListener('visibilitychange', visibilityChanged);
  controls.addEventListener('change', requestRender);
  resize(); reset();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    stopDrill();
    stopped = true;
    cancelRender();
    document.getElementById('viewer-status')!.textContent = '3D表示が停止しました。ページを再読み込みしてください。';
    document.getElementById('viewer-controls')!.hidden = true;
    document.getElementById('viewer-intro')!.hidden = false;
    const retry = document.getElementById('load-model') as HTMLButtonElement;
    retry.disabled = false;
    retry.textContent = 'ページを再読み込み';
    retry.onclick = () => location.reload();
    retry.focus();
  });
  window.addEventListener('pagehide', event => {
    stopDrill();
    if (event.persisted) return;
    stopped = true;
    cancelRender();
    document.removeEventListener('visibilitychange', visibilityChanged);
    controls.removeEventListener('change', requestRender);
    playback.dispose(); observer.disconnect(); controls.dispose(); renderer.dispose();
  });
}
