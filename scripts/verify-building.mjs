// Verify either a built directory or a deployed URL (including its actual base path).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [where, sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()] =
  process.argv.slice(2);
if (!where)
  throw Error('Usage: node scripts/verify-building.mjs <dist-directory | https://site/base/> [commit]');
const remote = /^https?:\/\//.test(where);
async function bytes(file) {
  if (!remote) return readFile(path.join(where, file));
  const reply = await fetch(new URL(file, where.replace(/\/?$/, '/')));
  assert.equal(reply.status, 200, file);
  return Buffer.from(await reply.arrayBuffer());
}
const info = JSON.parse(await bytes('build-info.json'));
assert.equal(info.commit, sha);
assert.equal(info.includeLab, true);
if (remote) assert.equal(info.basePath.replace(/\/?$/, '/'), new URL(where).pathname.replace(/\/?$/, '/'));
const page = (await bytes('lab/building/index.html')).toString();
assert.match(page, /建造物AR位置合わせ実験/);
const assets = [...page.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
assert.ok(assets.length);
for (const asset of assets) {
  assert.ok(asset.startsWith(info.basePath));
  assert.ok((await bytes(asset.slice(info.basePath.length).replace(/^\//, ''))).length);
}
for (const [target, original] of [
  ['lab/building/vendor/xr/xr.js', 'node_modules/@8thwall/engine-binary/dist/xr.js'],
  ['lab/building/vendor/xr/xr-slam.js', 'node_modules/@8thwall/engine-binary/dist/xr-slam.js'],
  [
    'lab/building/vendor/xr/resources/media-worker.js',
    'node_modules/@8thwall/engine-binary/dist/resources/media-worker.js',
  ],
  ['lab/building/vendor/xr/LICENSE', 'node_modules/@8thwall/engine-binary/dist/LICENSE'],
  ['lab/building/vendor/opencv.js', 'node_modules/@techstark/opencv-js/dist/opencv.js'],
  ['lab/building/campus-points.png','public/lab/building/campus-points.png'],
  ['lab/building/gate-points.png','public/lab/building/gate-points.png'],
  ['models/suimon-kousin.glb', 'public/models/suimon-kousin.glb'],
  ['models/lab-chiiki2.glb', 'public/models/lab-chiiki2.glb'],
]) {
  const actual = await bytes(target),
    expected = await readFile(original);
  assert.ok(actual.equals(expected), target + ' differs from its pinned source');
  console.log(target, actual.length, createHash('sha256').update(actual).digest('hex').slice(0, 16));
}
assert.match((await bytes('lab/building/target.svg')).toString(), /<svg/);
console.log(info.commit, info.basePath, 'OK');
