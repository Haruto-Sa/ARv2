// engine.ts (Pattern A: LocAR)
// ARv2 の src/ar/locationScene.ts をほぼそのまま移植。
// LocAR + three.js による位置ベース AR の土台(カメラ・GPS平滑化・方位センサー・
// タッチfallback・高度処理)。実証済みのため原則そのまま使う。
// モデルの transform は呼び出し側(main.ts)が設定ファイルから決める。

import * as THREE from 'three';
import { DeviceOrientationControls, LocAR, Webcam } from 'locar';
import { calcDistanceMeters, siteProjection } from '../../lib/geo/geodesy';

export type LatLon = {
  lat: number;
  lon: number;
};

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
  onGpsWait?: (message: string) => void;
  site: { latitude: number; longitude: number };
  gpsMinDistance?: number;
  gpsMinAccuracy?: number;
  localHeight?: boolean;
  videoElementId?: string;
  facingMode?: 'environment' | 'user';
};

type OrientationStatus = 'pending' | 'sensor' | 'touch';

export class LocationScene {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private locationBased: LocAR | null = null;
  private webcam: Webcam | null = null;
  private deviceControls: DeviceOrientationControls | null = null;
  private videoElement: HTMLVideoElement | null;
  private pendingAdds: PendingPlacement[] = [];
  private animationFrameId = 0;
  private originReady = false;
  private isDisposed = false;
  private readonly handleResize = () => this.onResize();
  private readonly handleBeforeUnload = () => this.dispose();
  private readonly gpsMinDistance: number;
  private readonly gpsMinAccuracy: number;
  private readonly localHeight: boolean;
  private geolocationWatchId: number | null = null;
  private gpsCallbacks: Array<(pos: { latitude: number; longitude: number; accuracy: number; altitude: number | null }) => void> = [];
  private webcamStatusCallbacks: Array<(status: { ok: boolean; code?: string; message?: string }) => void> = [];
  private gpsSamples: GpsSample[] = [];
  private lastInjectedGps: GpsSample | null = null;
  private smoothedElevation: number | null = null;

  private _orientationStatus: OrientationStatus = 'pending';
  private orientationEventReceived = false;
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
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      200000
    );
    this.camera.position.set(0, 1.6, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });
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

    const facingMode = options.facingMode ?? 'environment';
    const videoSelector = this.videoElement ? `#${this.videoElement.id}` : undefined;
    this.webcam = new Webcam({ video: { facingMode } }, videoSelector);
    if (this.webcam.on) {
      this.webcam.on('webcamstarted', () => {
        if (this.videoElement) {
          this.videoElement.style.opacity = '1';
        }
        for (const cb of this.webcamStatusCallbacks) cb({ ok: true });
      });
      this.webcam.on('webcamerror', (event: any) => {
        console.warn('[LocationScene] カメラの初期化に失敗しました', event);
        if (this.videoElement) {
          this.videoElement.style.opacity = '0';
        }
        for (const cb of this.webcamStatusCallbacks) {
          cb({ ok: false, code: event?.code, message: event?.message });
        }
      });
    }

    this.locationBased = new LocAR(this.scene, this.camera, {
      gpsMinDistance: this.gpsMinDistance,
      gpsMinAccuracy: this.gpsMinAccuracy,
    });
    this.locationBased.setProjection(siteProjection(options.site.latitude, options.site.longitude));
    this.startGeolocationWatch(options.onGpsWait);

    this.deviceControls = new DeviceOrientationControls(this.camera, {
      enablePermissionDialog: false,
    });
    this.deviceControls.init();
    this.deviceControls.connect();

    this.setupOrientationWatchdog();
    this.setupTouchControls();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('beforeunload', this.handleBeforeUnload);

    this.animate();
  }

  // --- Orientation watchdog ---

  private setupOrientationWatchdog(): void {
    const handler = () => {
      if (this.orientationEventReceived) return;
      this.orientationEventReceived = true;
      this.setOrientationStatus('sensor');
      window.removeEventListener('deviceorientation', handler);
      window.removeEventListener('deviceorientationabsolute', handler);
      console.log('[LocationScene] deviceorientation event detected -> sensor mode');
    };

    window.addEventListener('deviceorientation', handler);
    window.addEventListener('deviceorientationabsolute', handler);

    this.watchdogTimer = setTimeout(() => {
      if (!this.orientationEventReceived) {
        this.setOrientationStatus('touch');
        console.log('[LocationScene] No deviceorientation events -> touch fallback mode');
      }
      window.removeEventListener('deviceorientation', handler);
      window.removeEventListener('deviceorientationabsolute', handler);
    }, ORIENTATION_WATCHDOG_MS);
  }

  private setOrientationStatus(status: OrientationStatus): void {
    if (this._orientationStatus === status) return;
    this._orientationStatus = status;
    for (const cb of this.orientationStatusCallbacks) {
      try { cb(status); } catch (e) { console.warn('[LocationScene] orientation status callback error', e); }
    }
  }

  /** Re-run the watchdog after iOS permission is granted */
  restartOrientationDetection(): void {
    this.orientationEventReceived = false;
    this._orientationStatus = 'pending';
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.setupOrientationWatchdog();
  }

  // --- GPS filtering ---

  private startGeolocationWatch(report?: (message: string) => void): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      report?.('このブラウザは位置情報に対応していません。');
      console.warn('[LocationScene] Geolocation API が利用できません');
      return;
    }

    try {
      this.geolocationWatchId = navigator.geolocation.watchPosition(
        (position) => {
          if (position.coords.accuracy > this.gpsMinAccuracy)
            report?.(`GPSの精度は約${Math.round(position.coords.accuracy)} mです。${this.gpsMinAccuracy} m以内の測位を待っています。`);
          this.handleGpsPosition(position);
        },
        (error) => {
          report?.(error.code === 1
            ? '位置情報が許可されていません。ブラウザの設定で許可して開き直してください。'
            : '現在地を取得できません。空が見える場所で再測位を待ってください。');
          console.warn('[LocationScene] GPS 取得中にエラーが発生しました', error);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 10000,
        }
      );
    } catch (error) {
      console.warn('[LocationScene] GPS watchPosition の開始に失敗しました', error);
    }
  }

  private handleGpsPosition(position: GeolocationPosition): void {
    try {
      const coords = position.coords;
      const raw: GpsSample = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: typeof coords.accuracy === 'number' && Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
        altitude:
          typeof coords.altitude === 'number' && Number.isFinite(coords.altitude) ? coords.altitude : null,
      };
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
    if (moved >= this.movementThresholdMeters(raw, smoothed)) {
      return true;
    }

    return smoothed.accuracy + GPS_ACCURACY_IMPROVEMENT_METERS < this.lastInjectedGps.accuracy;
  }

  private injectGps(data: GpsSample): void {
    this.locationBased?.fakeGps(data.longitude, data.latitude, undefined, data.accuracy);
    this.lastInjectedGps = data;

    if (!this.originReady) {
      this.originReady = true;
      console.log('[LocationScene] GPS origin established');
    }

    this.flushPendingAdds();
    if (!this.localHeight) this.updateCameraElevation(data.altitude);

    for (const cb of this.gpsCallbacks) {
      cb(data);
    }
  }

  private movementThresholdMeters(raw: GpsSample, smoothed: GpsSample): number {
    const effectiveAccuracy = Math.max(
      raw.accuracy || 0,
      smoothed.accuracy || 0,
      this.lastInjectedGps?.accuracy || 0
    );
    const accuracyScaledDeadband = Math.min(
      GPS_DYNAMIC_DEADBAND_MAX_METERS,
      effectiveAccuracy * GPS_DYNAMIC_DEADBAND_ACCURACY_FACTOR
    );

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
      const dx = x - this.touchPrevX;
      const dy = y - this.touchPrevY;
      this.touchYaw -= dx * TOUCH_SENSITIVITY;
      this.touchPitch -= dy * TOUCH_SENSITIVITY;
      this.touchPitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.touchPitch));
      this.touchPrevX = x;
      this.touchPrevY = y;
    }, { passive: true });

    el.addEventListener('touchend', () => {
      this.touchActive = false;
    }, { passive: true });

    el.addEventListener('touchcancel', () => {
      this.touchActive = false;
    }, { passive: true });

    // Mouse fallback for desktop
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
      const dx = e.clientX - mouseX;
      const dy = e.clientY - mouseY;
      this.touchYaw -= dx * TOUCH_SENSITIVITY;
      this.touchPitch -= dy * TOUCH_SENSITIVITY;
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
      if (!element.style.opacity) {
        element.style.opacity = '0';
      }
    }
    return element;
  }

  // --- Animation loop ---

  private animate = () => {
    this.animationFrameId = window.requestAnimationFrame(this.animate);
    if (this._orientationStatus === 'sensor' && this.deviceControls?.update) {
      this.deviceControls.update();
    } else if (this._orientationStatus === 'touch') {
      this.applyTouchRotation();
    } else if (this._orientationStatus === 'pending' && this.deviceControls?.update) {
      // While pending, try LocAR controls (they're no-op if no sensor data)
      this.deviceControls.update();
    }
    this.renderer.render(this.scene, this.camera);
  };

  // --- Object placement ---

  private tryPlaceObject(placement: PendingPlacement): boolean {
    if (!this.locationBased) return false;
    try {
      this.locationBased.add(placement.object, placement.lon, placement.lat, placement.altitude);
      return true;
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      if (typeof message === 'string' && message.includes('No initial position determined')) {
        return false;
      }
      console.error('[LocationScene] addAtLatLon でエラーが発生しました', error);
      return true;
    }
  }

  private flushPendingAdds(): void {
    if (!this.pendingAdds.length) return;
    this.pendingAdds = this.pendingAdds.filter((placement) => !this.tryPlaceObject(placement));
  }

  addAtLatLon(object: THREE.Object3D, lat: number, lon: number, altitude?: number): void {
    const height =
      typeof altitude === 'number'
        ? altitude
        : typeof object.position?.y === 'number'
        ? object.position.y
        : 0;
    const placement: PendingPlacement = { object, lat, lon, altitude: height };
    if (!this.tryPlaceObject(placement)) {
      this.pendingAdds.push(placement);
    }
  }

  remove(object: THREE.Object3D): void {
    this.pendingAdds = this.pendingAdds.filter((placement) => placement.object !== object);
    if (object.parent === this.scene) {
      this.scene.remove(object);
    }
  }

  // --- Public API ---

  private smoothGps(sample: GpsSample): GpsSample {
    this.gpsSamples.push(sample);
    if (this.gpsSamples.length > GPS_SMOOTHING_WINDOW) {
      this.gpsSamples.shift();
    }

    const len = this.gpsSamples.length;
    if (!len) return sample;

    let lat = 0;
    let lon = 0;
    let acc = 0;
    let accWeightSum = 0;
    let weightSum = 0;
    let alt = 0;
    let altWeightSum = 0;
    let altCount = 0;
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

    // 高度ノイズでカメラが上下すると、固定モデルが追従して見えるため反映頻度を絞る。
    if (
      this.smoothedElevation === null ||
      Math.abs(altitude - this.smoothedElevation) >= ELEVATION_UPDATE_THRESHOLD_METERS
    ) {
      this.locationBased?.setElevation(altitude);
      this.smoothedElevation = altitude;
    }
  }

  fakeGps(lon: number, lat: number, altitude?: number, accuracy?: number): void {
    this.locationBased?.fakeGps(lon, lat, altitude ?? null, accuracy ?? 0);
  }

  onGpsUpdate(callback: (pos: { latitude: number; longitude: number; accuracy: number; altitude: number | null }) => void): void {
    this.gpsCallbacks.push(callback);
  }

  /** カメラ起動の成否を受け取る(映像が出ない原因の可視化用)。 */
  onWebcamStatus(callback: (status: { ok: boolean; code?: string; message?: string }) => void): void {
    this.webcamStatusCallbacks.push(callback);
  }

  get isOriginReady(): boolean {
    return this.originReady;
  }

  /** デバッグ描画(グリッド等)を追加するための three.js Scene。 */
  get threeScene(): THREE.Scene {
    return this.scene;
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
    try {
      this.deviceControls.disconnect();
    } catch (_e) { /* ignore */ }
    this.deviceControls.connect();
    this.restartOrientationDetection();
    console.log('[LocationScene] DeviceOrientationControls reconnected + watchdog restarted');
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
      try {
        navigator.geolocation.clearWatch(this.geolocationWatchId);
      } catch (error) {
        console.warn('[LocationScene] clearWatch 実行中にエラー', error);
      }
      this.geolocationWatchId = null;
    }

    try {
      this.deviceControls?.disconnect();
      this.deviceControls?.dispose?.();
    } catch (error) {
      console.warn('[LocationScene] DeviceOrientationControls の破棄に失敗しました', error);
    }

    try {
      this.webcam?.dispose();
    } catch (error) {
      console.warn('[LocationScene] Webcam の破棄に失敗しました', error);
    }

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
