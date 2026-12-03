// engine.ts (Pattern C: 独自 DeviceOrientation)
// 旧 suimonAR の src/location/core.ts を移植。Pattern A の engine.ts と同じく
// LocAR を GPS 原点・カメラ描画の土台として使うが、こちらは追加で
// コンパス非依存のヨー補正(シルエット合わせで確定)と RelativeOrientationControls
// への切り替えを提供する。Pattern A とは意図的に import を共有しない
// (パターン間の独立性を保つため、GPSスムージング等のロジックは重複を許容する)。

import * as THREE from 'three';
import { DeviceOrientationControls, LocAR } from 'locar';
import { calcDistanceMeters, siteProjection } from '../../lib/geo/geodesy';
import { yawCorrectionQuaternion } from '../../lib/alignment/heading';
import { RelativeOrientationControls } from '../../lib/ar/RelativeOrientationControls';

const DEFAULT_VIDEO_ELEMENT_ID = 'locar-video-feed';
const ORIENTATION_WATCHDOG_MS = 5000;
const TOUCH_SENSITIVITY = 0.004;
const PITCH_LIMIT = Math.PI * 0.45;
const GPS_SMOOTHING_WINDOW = 8;
const GPS_POSITION_DEADBAND_METERS = 1.5;
const GPS_ACCURACY_IMPROVEMENT_METERS = 8;
const GPS_DYNAMIC_DEADBAND_ACCURACY_FACTOR = 0.5;
const GPS_DYNAMIC_DEADBAND_MAX_METERS = 12;
const ELEVATION_UPDATE_THRESHOLD_METERS = 4;

type PendingPlacement = {
  object: THREE.Object3D;
  lat: number;
  lon: number;
  altitude: number;
};

type GpsSample = {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
};

export type LocationSceneOptions = {
  site: { latitude: number; longitude: number };
  gpsMinDistance?: number;
  gpsMinAccuracy?: number;
  localHeight?: boolean;
  onCameraReady?: () => void;
  onPlaybackBlocked?: (resume: () => void) => void;
  onCameraError?: () => void;
  onGpsDenied?: () => void;
  videoElementId?: string;
  facingMode?: 'environment' | 'user';
};

type OrientationStatus = 'pending' | 'sensor' | 'touch';

export class LocationScene {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private locationBased: LocAR | null = null;
  private stream: MediaStream | null = null;
  private deviceControls: DeviceOrientationControls | null = null;
  private videoElement: HTMLVideoElement | null;
  private pendingAdds: PendingPlacement[] = [];
  private animationFrameId = 0;
  private originReady = false;
  private isDisposed = false;
  private previewCovered = false;
  private readonly handleResize = () => this.onResize();
  private readonly handleBeforeUnload = () => this.dispose();
  private readonly gpsMinDistance: number;
  private readonly gpsMinAccuracy: number;
  private readonly localHeight: boolean;
  private geolocationWatchId: number | null = null;
  private gpsCallbacks: Array<(pos: GpsSample) => void> = [];
  private gpsSampleCallbacks: Array<(pos: GpsSample) => void> = [];
  private gpsSamples: GpsSample[] = [];
  private lastInjectedGps: GpsSample | null = null;
  private smoothedElevation: number | null = null;

  // ヨー補正(シルエット合わせの確定値)。orientation 更新の「後」に premultiply する。
  // iOS では locar の DeviceOrientationControls が毎フレーム compass でヨーを
  // 上書きするため、補正はフレーム毎の後段適用でしか成立しない。
  private yawCorrectionDeg = 0;
  private yawCorrectionQuat: THREE.Quaternion | null = null;
  // 補正適用前のセンサ生姿勢(getCameraQuaternion が補正込みの値を合成するために保持)
  private readonly lastRawQuaternion = new THREE.Quaternion();
  private readonly relativeControls = new RelativeOrientationControls();
  private useRelativeHeading = false;
  private beforeRenderCallbacks: Array<(deltaSeconds: number) => void> = [];
  private readonly renderClock = new THREE.Clock();

  private _orientationStatus: OrientationStatus = 'pending';
  private readonly sensorListeners = new AbortController();
  private orientationStatusCallbacks: Array<(status: OrientationStatus) => void> = [];
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  private touchYaw = 0;
  private touchPitch = 0;
  private touchActive = false;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchPrevX = 0;
  private touchPrevY = 0;

  constructor(options: LocationSceneOptions) {
    this.localHeight = options.localHeight ?? false;
    this.gpsMinDistance = options.gpsMinDistance ?? 3;
    this.gpsMinAccuracy = options.gpsMinAccuracy ?? 60;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200000);
    this.camera.position.set(0, 1.6, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x000000, 0);

    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(1, 2, 1);
    this.scene.add(ambient);
    this.scene.add(dir);

    this.videoElement = this.setupVideoElement(options.videoElementId);

    const mountTarget = document.body || document.documentElement;
    if (mountTarget) {
      mountTarget.appendChild(this.renderer.domElement);
    }
    const canvas = this.renderer.domElement;
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100vw';
    canvas.style.height = '100vh';
    canvas.style.zIndex = '0';
    canvas.style.display = 'block';
    canvas.style.backgroundColor = 'transparent';
    canvas.setAttribute('aria-hidden', 'true');

    void this.startCamera(options);

    this.locationBased = new LocAR(this.scene, this.camera, {
      gpsMinDistance: this.gpsMinDistance,
      gpsMinAccuracy: this.gpsMinAccuracy,
    });
    this.locationBased.setProjection(siteProjection(options.site.latitude, options.site.longitude));
    this.startGeolocationWatch(options.onGpsDenied);

    this.deviceControls = new DeviceOrientationControls(this.camera, {
      enablePermissionDialog: false,
    });
    this.deviceControls.init();
    this.deviceControls.connect();
    // Keep the last relative reading from before the user confirms the silhouette.
    this.relativeControls.connect();

    this.setupTouchControls();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('beforeunload', this.handleBeforeUnload);

    this.animate();
  }

  // --- Orientation watchdog ---

  private setupOrientationWatchdog(): void {
    const handler = (event: DeviceOrientationEvent) => {
      if (![event.alpha, event.beta, event.gamma].every(Number.isFinite)) return;
      this.sensorListeners.abort();
      if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
      this.setOrientationStatus('sensor');
    };
    const options = { signal: this.sensorListeners.signal };
    window.addEventListener('deviceorientation', handler, options);
    window.addEventListener('deviceorientationabsolute', handler as EventListener, options);
    this.watchdogTimer = setTimeout(() => {
      this.sensorListeners.abort();
      this.setOrientationStatus('touch');
    }, ORIENTATION_WATCHDOG_MS);
  }

  private setOrientationStatus(status: OrientationStatus): void {
    if (this._orientationStatus === status) return;
    this._orientationStatus = status;
    for (const cb of this.orientationStatusCallbacks) {
      try { cb(status); } catch (e) { console.warn('[LocationScene] orientation status callback error', e); }
    }
  }

  // --- GPS filtering ---

  private startGeolocationWatch(onDenied?: () => void): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      console.warn('[LocationScene] Geolocation API が利用できません');
      return;
    }
    try {
      this.geolocationWatchId = navigator.geolocation.watchPosition(
        (position) => this.handleGpsPosition(position),
        (error) => {
          if (error.code === error.PERMISSION_DENIED) onDenied?.();
          console.warn('[LocationScene] GPS 取得中にエラーが発生しました', error);
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
      );
    } catch (error) {
      console.warn('[LocationScene] GPS watchPosition の開始に失敗しました', error);
    }
  }

  handleGpsPosition(position: GeolocationPosition): void {
    try {
      const coords = position.coords;
      const raw: GpsSample = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: typeof coords.accuracy === 'number' && Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
        altitude: typeof coords.altitude === 'number' && Number.isFinite(coords.altitude) ? coords.altitude : null,
      };
      // 確定後のGPSドリフト計測には平滑化前のサンプルを使う
      for (const cb of this.gpsSampleCallbacks) {
        try { cb(raw); } catch (e) { console.warn('[LocationScene] gps sample callback error', e); }
      }
      if (!Number.isFinite(coords.accuracy) || coords.accuracy > this.gpsMinAccuracy) return;
      const previous = this.lastInjectedGps;
      if (previous && calcDistanceMeters(previous.latitude, previous.longitude, raw.latitude, raw.longitude) > previous.accuracy + raw.accuracy) {
        this.gpsSamples = [];
      }
      const data = this.smoothGps(raw);
      if (!this.shouldInjectGps(raw, data)) return;
      this.injectGps(data);
    } catch (error) {
      console.warn('[LocationScene] GPS callback dispatch error', error);
    }
  }

  private shouldInjectGps(raw: GpsSample, smoothed: GpsSample): boolean {
    if (!this.lastInjectedGps) return true;

    const moved = calcDistanceMeters(
      this.lastInjectedGps.latitude,
      this.lastInjectedGps.longitude,
      smoothed.latitude,
      smoothed.longitude
    );
    if (moved >= this.movementThresholdMeters(raw, smoothed)) return true;
    return smoothed.accuracy + GPS_ACCURACY_IMPROVEMENT_METERS < this.lastInjectedGps.accuracy;
  }

  private injectGps(data: GpsSample): void {
    this.locationBased?.fakeGps(data.longitude, data.latitude, undefined, data.accuracy);
    this.lastInjectedGps = data;
    if (!this.originReady) this.originReady = true;
    this.flushPendingAdds();
    if (!this.localHeight) this.updateCameraElevation(data.altitude);
    for (const cb of this.gpsCallbacks) cb(data);
  }

  private movementThresholdMeters(raw: GpsSample, smoothed: GpsSample): number {
    const effectiveAccuracy = Math.max(raw.accuracy || 0, smoothed.accuracy || 0, this.lastInjectedGps?.accuracy || 0);
    const accuracyScaledDeadband = Math.min(GPS_DYNAMIC_DEADBAND_MAX_METERS, effectiveAccuracy * GPS_DYNAMIC_DEADBAND_ACCURACY_FACTOR);
    return Math.max(this.gpsMinDistance, GPS_POSITION_DEADBAND_METERS, accuracyScaledDeadband);
  }

  // --- Touch drag fallback ---

  private setupTouchControls(): void {
    const el = this.renderer.domElement;

    el.addEventListener('touchstart', (e: TouchEvent) => {
      if (this._orientationStatus === 'sensor') return;
      if (e.touches.length !== 1) return;
      this.touchActive = true;
      this.touchStartX = e.touches[0].clientX;
      this.touchStartY = e.touches[0].clientY;
      this.touchPrevX = this.touchStartX;
      this.touchPrevY = this.touchStartY;
    }, { passive: true });

    el.addEventListener('touchmove', (e: TouchEvent) => {
      if (!this.touchActive || this._orientationStatus === 'sensor') return;
      if (e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      this.touchYaw -= (x - this.touchPrevX) * TOUCH_SENSITIVITY;
      this.touchPitch -= (y - this.touchPrevY) * TOUCH_SENSITIVITY;
      this.touchPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.touchPitch));
      this.touchPrevX = x;
      this.touchPrevY = y;
    }, { passive: true });

    el.addEventListener('touchend', () => { this.touchActive = false; }, { passive: true });
    el.addEventListener('touchcancel', () => { this.touchActive = false; }, { passive: true });

    let mouseDown = false;
    let mouseX = 0;
    let mouseY = 0;
    el.addEventListener('mousedown', (e: MouseEvent) => {
      if (this._orientationStatus === 'sensor') return;
      mouseDown = true;
      mouseX = e.clientX;
      mouseY = e.clientY;
    });
    el.addEventListener('mousemove', (e: MouseEvent) => {
      if (!mouseDown || this._orientationStatus === 'sensor') return;
      this.touchYaw -= (e.clientX - mouseX) * TOUCH_SENSITIVITY;
      this.touchPitch -= (e.clientY - mouseY) * TOUCH_SENSITIVITY;
      this.touchPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.touchPitch));
      mouseX = e.clientX;
      mouseY = e.clientY;
    });
    el.addEventListener('mouseup', () => { mouseDown = false; });
    el.addEventListener('mouseleave', () => { mouseDown = false; });
  }

  private applyTouchRotation(): void {
    const euler = new THREE.Euler(this.touchPitch, this.touchYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  // --- Video element setup ---

  private async startCamera(options: LocationSceneOptions): Promise<void> {
    const video = this.videoElement;
    if (!video) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: options.facingMode ?? 'environment' } });
      if (this.isDisposed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      const play = () => {
        if (this.isDisposed) return;
        void video.play().then(() => {
          if (this.isDisposed) return;
          video.style.opacity = '1';
          options.onCameraReady?.();
        }).catch(error => {
          if (this.isDisposed) return;
          if (error.name === 'NotAllowedError') options.onPlaybackBlocked?.(play);
          else options.onCameraError?.();
        });
      };
      video.addEventListener('loadedmetadata', play, { once: true });
      video.srcObject = stream;
    } catch (error) {
      if (this.isDisposed) return;
      console.warn('[LocationScene] カメラの初期化に失敗しました', error);
      options.onCameraError?.();
    }
  }

  private setupVideoElement(preferredId?: string): HTMLVideoElement | null {
    if (typeof document === 'undefined') return null;
    const targetId = preferredId || DEFAULT_VIDEO_ELEMENT_ID;
    let element = document.getElementById(targetId) as HTMLVideoElement | null;
    if (!element) {
      element = document.createElement('video');
      element.id = targetId;
      element.muted = true;
      element.defaultMuted = true;
      element.playsInline = true;
      element.autoplay = true;
      element.controls = false;
      element.loop = false;
      element.setAttribute('playsinline', 'true');
      element.setAttribute('webkit-playsinline', 'true');
      element.setAttribute('muted', 'true');
      element.setAttribute('autoplay', 'true');
      element.setAttribute('aria-hidden', 'true');
      element.style.position = 'fixed';
      element.style.inset = '0';
      element.style.width = '100vw';
      element.style.height = '100vh';
      element.style.objectFit = 'cover';
      element.style.zIndex = '-1';
      element.style.pointerEvents = 'none';
      element.style.backgroundColor = '#000';
      element.style.opacity = '0';
      element.style.transition = 'opacity 0.25s ease';
      element.classList.add('locar-video-feed');
      const target = document.body || document.documentElement;
      target?.prepend(element);
    }
    if (element) {
      element.style.zIndex = '-1';
      element.style.pointerEvents = 'none';
      if (!element.style.opacity) element.style.opacity = '0';
    }
    return element;
  }

  // --- Animation loop ---

  private animate = () => {
    this.animationFrameId = window.requestAnimationFrame(this.animate);
    if (this.useRelativeHeading) {
      // ステージ3: コンパス非依存追従(オフセットは alignTo で引き継ぎ済み)
      if (this.relativeControls.update(this.camera.quaternion)) {
        this.lastRawQuaternion.copy(this.camera.quaternion);
      }
    } else {
      if (this._orientationStatus === 'sensor' && this.deviceControls?.update) {
        this.deviceControls.update();
      } else if (this._orientationStatus === 'touch') {
        this.applyTouchRotation();
      } else if (this._orientationStatus === 'pending' && this.deviceControls?.update) {
        this.deviceControls.update();
      }
      this.lastRawQuaternion.copy(this.camera.quaternion);
      if (this.yawCorrectionQuat) {
        this.camera.quaternion.premultiply(this.yawCorrectionQuat);
      }
    }
    const delta = this.renderClock.getDelta();
    for (const cb of this.beforeRenderCallbacks) {
      try { cb(delta); } catch (e) { console.warn('[LocationScene] before-render callback error', e); }
    }
    if (!this.previewCovered) this.renderer.render(this.scene, this.camera);
  };

  // --- Object placement ---

  private tryPlaceObject(placement: PendingPlacement): boolean {
    if (!this.locationBased) return false;
    try {
      this.locationBased.add(placement.object, placement.lon, placement.lat, placement.altitude);
      return true;
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      if (typeof message === 'string' && message.includes('No initial position determined')) return false;
      console.error('[LocationScene] addAtLatLon でエラーが発生しました', error);
      return true;
    }
  }

  private flushPendingAdds(): void {
    if (!this.pendingAdds.length) return;
    this.pendingAdds = this.pendingAdds.filter((placement) => !this.tryPlaceObject(placement));
  }

  addAtLatLon(object: THREE.Object3D, lat: number, lon: number, altitude?: number): void {
    const height = typeof altitude === 'number' ? altitude : typeof object.position?.y === 'number' ? object.position.y : 0;
    const placement: PendingPlacement = { object, lat, lon, altitude: height };
    if (!this.tryPlaceObject(placement)) this.pendingAdds.push(placement);
  }

  remove(object: THREE.Object3D): void {
    this.pendingAdds = this.pendingAdds.filter((placement) => placement.object !== object);
    if (object.parent === this.scene) this.scene.remove(object);
  }

  // --- GPS smoothing ---

  private smoothGps(sample: GpsSample): GpsSample {
    this.gpsSamples.push(sample);
    if (this.gpsSamples.length > GPS_SMOOTHING_WINDOW) this.gpsSamples.shift();

    const len = this.gpsSamples.length;
    if (!len) return sample;

    let lat = 0, lon = 0, acc = 0, accWeightSum = 0, weightSum = 0, alt = 0, altWeightSum = 0, altCount = 0;
    this.gpsSamples.forEach((s, index) => {
      const recencyWeight = 1 + index / len;
      const accuracyWeight = 1 / Math.max(s.accuracy, 1);
      const weight = recencyWeight * accuracyWeight;
      lat += s.latitude * weight;
      lon += s.longitude * weight;
      acc += s.accuracy * recencyWeight;
      accWeightSum += recencyWeight;
      weightSum += weight;
      if (typeof s.altitude === 'number') {
        alt += s.altitude * weight;
        altWeightSum += weight;
        altCount += 1;
      }
    });

    const normalizedWeight = weightSum || 1;
    return {
      latitude: lat / normalizedWeight,
      longitude: lon / normalizedWeight,
      accuracy: acc / (accWeightSum || 1),
      altitude: altCount > 0 ? alt / (altWeightSum || 1) : null,
    };
  }

  private updateCameraElevation(altitude: number | null): void {
    if (typeof altitude !== 'number' || !Number.isFinite(altitude)) return;
    if (this.smoothedElevation === null || Math.abs(altitude - this.smoothedElevation) >= ELEVATION_UPDATE_THRESHOLD_METERS) {
      this.locationBased?.setElevation(altitude);
      this.smoothedElevation = altitude;
    }
  }

  // --- Public API ---

  get verticalFov(): number { return this.camera.fov; }

  setVerticalFov(degrees: number): void {
    this.camera.fov = degrees;
    this.camera.updateProjectionMatrix();
  }

  setPreviewCovered(covered: boolean): void { this.previewCovered = covered; }

  get cameraFeed(): HTMLVideoElement | null { return this.videoElement; }

  // Copy immediately after render; WebGL's default drawing buffer is cleared after presentation.
  renderSnapshot(): HTMLCanvasElement {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  onGpsUpdate(callback: (pos: GpsSample) => void): void {
    this.gpsCallbacks.push(callback);
  }

  /** 平滑化前の全GPSサンプルを計測用に通知する。 */
  onGpsSample(callback: (pos: GpsSample) => void): void {
    this.gpsSampleCallbacks.push(callback);
  }

  /** ヨー補正込みの現在カメラ姿勢(コピー)を返す。 */
  getCameraQuaternion(out: THREE.Quaternion = new THREE.Quaternion()): THREE.Quaternion {
    out.copy(this.lastRawQuaternion);
    if (!this.useRelativeHeading && this.yawCorrectionQuat) {
      out.premultiply(this.yawCorrectionQuat);
    }
    return out;
  }

  /** カメラのワールド座標(コピー)を返す。 */
  getCameraWorldPosition(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.camera.position);
  }

  /**
   * シルエット合わせで求めたヨー補正を設定する。以後毎フレーム、orientation
   * 更新の後にカメラへ premultiply される(sensor/touch/pending 全モードで有効)。
   */
  setYawCorrectionDeg(deg: number): void {
    this.yawCorrectionDeg = deg;
    this.yawCorrectionQuat = deg === 0 ? null : yawCorrectionQuaternion(deg);
  }

  getYawCorrectionDeg(): number {
    return this.yawCorrectionDeg;
  }

  /**
   * コンパス非依存追従(RelativeOrientationControls)への切り替え。
   * 有効化時は現在の補正込み姿勢へ alignTo して視界の連続性を保ち、
   * ヨー補正は relative 側のオフセットへ引き継ぐ。
   * setYawCorrectionDeg() を呼んだ後に有効化すること。
   */
  useRelativeOrientation(enabled: boolean): void {
    const useRelative = enabled && this.relativeControls.hasSample;
    if (useRelative === this.useRelativeHeading) return;
    if (useRelative) {
      this.relativeControls.alignTo(this.getCameraQuaternion());
      this.yawCorrectionQuat = null;
      this.deviceControls?.disconnect();
    } else {
      this.deviceControls?.connect();
    }
    this.useRelativeHeading = useRelative;
  }

  /** 毎フレーム描画前に呼ばれるフックを登録する(AnimationMixer 駆動などに使う)。 */
  onBeforeRender(callback: (deltaSeconds: number) => void): void {
    this.beforeRenderCallbacks.push(callback);
  }

  /** 地理座標に紐づかないオブジェクトをシーンへ追加する(位置合わせリグ用)。 */
  addSceneObject(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  removeSceneObject(object: THREE.Object3D): void {
    this.scene.remove(object);
  }

  get isOriginReady(): boolean {
    return this.originReady;
  }

  get orientationStatus(): OrientationStatus {
    return this._orientationStatus;
  }

  onOrientationStatus(callback: (status: OrientationStatus) => void): void {
    this.orientationStatusCallbacks.push(callback);
    if (this._orientationStatus !== 'pending') {
      try { callback(this._orientationStatus); } catch (_e) { /* ignore */ }
    }
  }

  reconnectOrientation(): void {
    if (!this.deviceControls) return;
    try { this.deviceControls.disconnect(); } catch (_e) { /* ignore */ }
    this.deviceControls.connect();
    this.setupOrientationWatchdog();
  }

  // --- Resize / Dispose ---

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    cancelAnimationFrame(this.animationFrameId);
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('beforeunload', this.handleBeforeUnload);

    if (this.geolocationWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(this.geolocationWatchId); } catch (error) {
        console.warn('[LocationScene] clearWatch 実行中にエラー', error);
      }
      this.geolocationWatchId = null;
    }

    this.relativeControls.disconnect();

    try {
      this.deviceControls?.disconnect();
      this.deviceControls?.dispose?.();
    } catch (error) {
      console.warn('[LocationScene] DeviceOrientationControls の破棄に失敗しました', error);
    }

    this.sensorListeners.abort();
    this.stream?.getTracks().forEach(track => track.stop());
    if (this.videoElement) this.videoElement.srcObject = null;
    this.stream = null;

    this.pendingAdds = [];
    this.gpsSamples = [];
    this.lastInjectedGps = null;
    this.smoothedElevation = null;
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
    if (this.videoElement && this.videoElement.parentElement) {
      this.videoElement.parentElement.removeChild(this.videoElement);
    }
    this.videoElement = null;
  }
}
