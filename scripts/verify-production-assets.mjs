/** Static release smoke checks for every currently published experience.
 * Verifies files, not the execution or visual quality of Unity/WebXR.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'dist');
const expectedHtml = [
  ['index.html', '<h1>'],
  ['ar/place/index.html', 'id="placement"'],
  ['viewer/index.html', 'id="placement"'],
  ['heigawa/index.html', 'id="unity-canvas"'],
  ['unity/index.html', 'id="unity-canvas"'],
  ['matterport/index.html', 'my.matterport.com'],
  ['docs/ar-engineering-guide.html', '<html'],
];
const images = [
  'images/menu/place-ar.jpg',
  'images/menu/heigawa-unity.jpg',
  'images/menu/driftwood-unity.jpg',
  'images/menu/matterport.jpg',
];
const unityBuilds = [
  ['heigawa', 'heigawa'],
  ['unity', 'webgl-unity6-verify'],
];
let failures = 0;
async function check(relative, verify) {
  try {
    const file = path.join(root, relative);
    const info = await stat(file);
    if (!info.isFile() || info.size === 0) throw new Error('missing or empty file');
    await verify?.(file, info.size);
    console.log('OK:', relative, info.size, 'bytes');
  } catch (error) {
    failures++;
    console.error('NG:', relative, error.message);
  }
}
for (const [file, marker] of expectedHtml) {
  await check(file, async file => {
    if (!(await readFile(file, 'utf8')).includes(marker)) throw new Error('unexpected HTML content');
  });
}
for (const image of images) {
  await check(image, async file => {
    const bytes = await readFile(file);
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error('not a JPEG');
  });
}
for (const [dir, prefix] of unityBuilds) {
  await check(`${dir}/Build/${prefix}.loader.js`, async file => {
    if (!(await readFile(file, 'utf8')).includes('createUnityInstance')) throw new Error('not a Unity loader');
  });
  for (const suffix of ['data.unityweb', 'framework.js.unityweb', 'wasm.unityweb']) {
    await check(`${dir}/Build/${prefix}.${suffix}`, async (_, size) => {
      // Reject Git LFS pointers and tiny placeholder/error pages.
      if (size < 1024) throw new Error('unexpectedly small Unity build asset');
    });
  }
}
if (failures) {
  console.error(`${failures} production asset checks failed.`);
  process.exitCode = 1;
}
