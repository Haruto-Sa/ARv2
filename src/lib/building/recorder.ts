import type { Profile } from './profile';
export type Mark = { t: number; event: string; [key: string]: unknown };
export type Trial = {
  id: string;
  site: string;
  method: string;
  registration?: 'camera';
  device: string;
  build: string;
  engine: string;
  cv: string;
  profile: Omit<Profile, 'reference' | 'target'> & {
    targetWidth?: number;
    modelFromTarget?: Profile['adjust'];
  };
  started: string;
  events: Mark[];
  note: string;
};
const dbName = 'arv2-building-v1';
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('records');
      r.result.createObjectStore('profiles');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function put(store: string, key: string, value: unknown) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function read<T>(store: string, key?: string): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const s = db.transaction(store).objectStore(store);
      const r = key === undefined ? s.getAll() : s.get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
export class Recorder {
  trial: Trial | null = null;
  private zero = 0;
  private pending: Promise<void> = Promise.resolve();
  checkpoint() {
    const copy = this.trial && structuredClone(this.trial);
    if (!copy) return this.pending;
    this.pending = this.pending.catch(() => {}).then(() => put('records', copy.id, copy));
    return this.pending;
  }
  start(site: string, method: string, p: Profile, build: string, origin = performance.now()) {
    const { reference: _ref, target, ...profile } = structuredClone(p);
    this.zero = origin;
    this.trial = {
      id: crypto.randomUUID(),
      site,
      method,
      device: navigator.userAgent,
      build,
      engine:
        method === 'P'
          ? 'rear-camera-photo'
          : method.startsWith('E-')
            ? method
            : '8thwall/engine-binary@1.0.0',
      cv: ['B', 'D'].includes(method) ? 'OpenCV 4.12.0' : 'unused',
      profile: { ...profile, targetWidth: target?.width, modelFromTarget: target?.modelFromTarget },
      started: new Date(Date.now() - (performance.now() - origin)).toISOString(),
      events: [],
      note: '',
    };
  }
  resume(trial: Trial) {
    this.trial = trial;
    this.zero = performance.now() - (Date.now() - Date.parse(trial.started));
  }
  mark(event: string, data: Record<string, unknown> = {}) {
    this.trial?.events.push({ t: Math.round(performance.now() - this.zero), event, ...data });
  }
  async save(note: string) {
    if (!this.trial) return;
    const trial = this.trial;
    trial.note = note;
    await this.checkpoint();
    if (trial === this.trial) this.trial = null;
  }
}
export function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function csv(trials: Trial[]) {
  const q = (x: unknown) => '"' + String(x ?? '').replaceAll('"', '""') + '"';
  const lines = [['id', 'site', 'method', 'started', 'ms', 'event', 'data_json'].join(',')];
  for (const t of trials)
    for (const { t: ms, event, ...data } of t.events)
      lines.push([t.id, t.site, t.method, t.started, ms, event, JSON.stringify(data)].map(q).join(','));
  return lines.join('\r\n');
}
