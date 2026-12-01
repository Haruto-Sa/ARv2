import { calcBearing, calcDistanceMeters, normalizeDeg360, offsetLatLon } from '../geo/geodesy';
import { applyLatLonOverride, loadLocationConfig, type LocationConfig } from '../config/locationConfig';
import { withBase } from '../paths';

const KEY = 'arv2.indoor-anchor.v1';
const LIFETIME = 15 * 60 * 1000;
export const INDOOR_DISTANCE = 4;
export type IndoorAnchor = { lat: number; lon: number; bearing: number; accuracy: number; time: number };
type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };

export function cameraBearing(event: CompassEvent, screenAngle: number): number | null {
  if (event.beta == null || event.gamma == null) return null;
  // W3C Device Orientation Appendix A: 端末背面の法線を東・北へ射影する。
  const radians = Math.PI / 180;
  const alpha = (event.alpha ?? 0) * radians;
  const beta = event.beta * radians;
  const gamma = event.gamma * radians;
  const east = -Math.cos(alpha) * Math.sin(gamma) - Math.sin(alpha) * Math.sin(beta) * Math.cos(gamma);
  const north = -Math.sin(alpha) * Math.sin(gamma) + Math.cos(alpha) * Math.sin(beta) * Math.cos(gamma);
  if (!Number.isFinite(east) || !Number.isFinite(north) || Math.hypot(east, north) < 0.35) return null;
  const compass = event.webkitCompassHeading;
  if (compass != null && Number.isFinite(compass) && compass >= 0 && compass < 360 && (event.webkitCompassAccuracy ?? 0) >= 0) {
    return normalizeDeg360(compass + screenAngle);
  }
  if (event.alpha == null || (!event.absolute && event.type !== 'deviceorientationabsolute')) return null;
  return normalizeDeg360(Math.atan2(east, north) / radians);
}

export function makeIndoorAnchor(lat: number, lon: number, bearing: number, accuracy: number): IndoorAnchor {
  const radians = bearing * Math.PI / 180;
  const point = offsetLatLon(lat, lon, INDOOR_DISTANCE * Math.sin(radians), INDOOR_DISTANCE * Math.cos(radians));
  return { ...point, lon: ((point.lon + 540) % 360) - 180, bearing, accuracy, time: Date.now() };
}

export function readIndoorAnchor(): IndoorAnchor | null {
  try {
    const a: IndoorAnchor | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (a && [a.lat, a.lon, a.bearing, a.accuracy, a.time].every(Number.isFinite) &&
        Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180 && a.accuracy >= 0 && a.bearing >= 0 && a.bearing < 360 &&
        a.time <= Date.now() && Date.now() - a.time < LIFETIME) return a;
    clearIndoorAnchor();
  } catch { /* Storage may be unavailable. */ }
  return null;
}

export function clearIndoorAnchor(): void { sessionStorage.removeItem(KEY); }

// A/B/Cは姿勢イベントを使用する。iOSの許可ダイアログはタップの中から呼ぶ。
export async function requestOrientationAccess(): Promise<boolean> {
  const sensor = window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & {
    requestPermission?: (absolute?: boolean) => Promise<string>;
  }) | undefined;
  try {
    return !sensor?.requestPermission || await sensor.requestPermission(true) === 'granted';
  } catch {
    return false;
  }
}

export async function captureIndoorAnchor(): Promise<IndoorAnchor> {
  if (!window.isSecureContext || !navigator.geolocation) throw new Error('HTTPSで開き、位置情報の利用を許可してください。');
  if (!window.DeviceOrientationEvent) throw new Error('この端末から方位を取得できません。方位センサー付きのスマートフォンで開いてください。');
  if (!await requestOrientationAccess()) {
    throw new Error('モーションと方位の利用を許可して、もう一度お試しください。');
  }
  const listeners = new AbortController();
  let timer: number | undefined;
  try {
    const heading = new Promise<number>((resolve, reject) => {
      const onSample = (event: Event) => {
        const angle = screen.orientation?.angle ?? Number((window as Window & { orientation?: number }).orientation ?? 0);
        const bearing = cameraBearing(event as CompassEvent, angle);
        if (bearing !== null) resolve(bearing);
      };
      for (const type of ['deviceorientation', 'deviceorientationabsolute']) {
        window.addEventListener(type, onSample, { signal: listeners.signal });
      }
      timer = window.setTimeout(() => reject(new Error('方位が得られません。端末を起こし、背面カメラを水平に向けて再試行してください。')), 12000);
    });
    const fix = new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(
      resolve, () => reject(new Error('現在地を取得できません。位置情報の許可を確認して再試行してください。')),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 }
    ));
    const [pos, bearing] = await Promise.all([fix, heading]);
    const anchor = makeIndoorAnchor(pos.coords.latitude, pos.coords.longitude, bearing, pos.coords.accuracy);
    sessionStorage.setItem(KEY, JSON.stringify(anchor));
    return anchor;
  } finally {
    listeners.abort();
    window.clearTimeout(timer);
  }
}

export function isIndoorPlacement(): boolean {
  return new URLSearchParams(location.search).get('placement') === 'indoor';
}

function withIndoorPlacement(config: LocationConfig): LocationConfig {
  if (!isIndoorPlacement()) return config;
  const anchor = readIndoorAnchor();
  if (!anchor) throw new Error('屋内の固定地点がありません。比較画面で検証地点を設定し直してください。');
  return { ...config, latitude: anchor.lat, longitude: anchor.lon, altitude: 1.4, altitudeReference: 'local-ground', yawDeg: -anchor.bearing,
    scale: 1, targetHeightMeters: 0.35,
    smoothing: { ...config.smoothing, gpsMinAccuracy: Math.max(config.smoothing.gpsMinAccuracy, anchor.accuracy) } };
}

export function reportTargetDirection(config: LocationConfig, latitude: number, longitude: number): void {
  if (config.latitude === null || config.longitude === null) return;
  const distance = calcDistanceMeters(latitude, longitude, config.latitude, config.longitude);
  const bearing = calcBearing(latitude, longitude, config.latitude, config.longitude);
  window.dispatchEvent(new CustomEvent('lab-target-direction', {
    detail: `モデルまで ${distance.toFixed(1)} m・北から時計回り ${Math.round(bearing) % 360}°`,
  }));
}

// 地点の座標と向きは、表示モデルを切り替えても地点JSONから引き継ぐ。
export async function loadComparisonLocation() {
  const params = new URLSearchParams(location.search);
  const id = params.get('loc') || 'heigawa-suimon';
  const result = await loadLocationConfig(withBase(`/config/locations/${encodeURIComponent(id)}.json`));
  let config = applyLatLonOverride(result.config, params);
  if (config.id === 'lab-chiiki2' && params.get('model') === 'gate') {
    const gate = await loadLocationConfig(withBase('/config/locations/heigawa-suimon.json'));
    config = { ...config, modelPath: gate.config.modelPath, scale: gate.config.scale,
      targetHeightMeters: gate.config.targetHeightMeters, animation: gate.config.animation };
  }
  return { config: withIndoorPlacement(config), issues: result.issues };
}
