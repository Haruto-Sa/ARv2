import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Only cache modules actually imported by the field page. The Unity simulations and
// legacy comparison pages have independent entry points and are not part of this kit.
export function writeBuildingWorker(dir, info) {
  const root = info.basePath.replace(/\/?$/, '/');
  const base = root + 'lab/building/';
  const files = new Set([
    base,
    base + 'print/',
    base + 'target.svg',
    base + 'campus-points.png',
    base + 'gate-points.png',
    root + 'build-info.json',
    root + 'models/suimon-kousin.glb',
    root + 'models/lab-chiiki2.glb',
    ...[
      'xr/xr.js',
      'xr/xr-slam.js',
      'xr/LICENSE',
      'xr/resources/media-worker.js',
      'xr/resources/powered-by.svg',
      'opencv.js',
      'opencv-LICENSE.txt',
    ].map((p) => base + 'vendor/' + p),
  ]);
  function addModule(url) {
    if (files.has(url)) return;
    files.add(url);
    const content = readFileSync(path.join(dir, url.slice(root.length)), 'utf8');
    for (const [, dep] of content.matchAll(/["'](\.\/[\w.-]+\.js)["']/g))
      addModule(path.posix.join(path.posix.dirname(url), dep));
  }
  for (const page of ['lab/building/index.html', 'lab/building/print/index.html']) {
    const html = readFileSync(path.join(dir, page), 'utf8');
    for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g))
      if (url.startsWith(root + '_astro/')) addModule(url);
  }
  const prefix = 'arv2-building:' + base + ':';
  const worker = `const prefix=${JSON.stringify(prefix)};
const version=prefix+${JSON.stringify(info.commit + '-' + info.builtAt)};
const files=${JSON.stringify([...files])};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(files.map(url=>new Request(url,{cache:'reload'})))).catch(async error=>{
    await caches.delete(version);throw error;
  }));
});
self.addEventListener('activate', event => {
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==version)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin)return;
  const key=files.includes(url.pathname)?url.pathname:url.pathname.replace(/\\/?$/,'/');
  if(!files.includes(key))return;
  event.respondWith((async()=>{
    const cached=await (await caches.open(version)).match(key);
    if(!cached)return fetch(event.request);
    if(cached.redirected&&event.request.mode==='navigate')return new Response(cached.body,{status:cached.status,headers:cached.headers});
    return cached;
  })());
});`;
  writeFileSync(path.join(dir, 'lab/building/offline-worker.js'), worker);
}
