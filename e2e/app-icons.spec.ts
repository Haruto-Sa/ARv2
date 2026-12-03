import { test, expect } from '@playwright/test';

test('公開画面からタブとホーム画面の水門アイコンを同じベースパスで取得できる', async ({ request, baseURL }) => {
  const root = new URL(process.env.DEPLOY_TARGET === 'gh-pages' ? '/ARv2/' : '/', baseURL);
  const manifestURL = new URL('site.webmanifest', root);
  for (const path of ['', 'content/', 'ar/onsite/', 'ar/place/', 'heigawa/', 'unity/']) {
    const url = new URL(path, root);
    const response = await request.get(url.href);
    expect(response.ok()).toBe(true);
    const html = await response.text();
    for (const [rel, file] of [['icon', 'icons/heigawa-32.png'], ['apple-touch-icon', 'icons/heigawa-180.png'], ['manifest', 'site.webmanifest']]) {
      const href = html.match(new RegExp('<link[^>]*rel="' + rel + '"[^>]*href="([^"]+)"'))?.[1];
      expect(href, path + ' ' + rel).toBeTruthy();
      expect(new URL(href!, url).href).toBe(new URL(file, root).href);
    }
  }
  const response = await request.get(manifestURL.href);
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  for (const key of ['id', 'scope', 'start_url']) expect(new URL(manifest[key], manifestURL).href).toBe(root.href);
  expect(manifest.icons).toContainEqual(expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }));
  for (const icon of [...manifest.icons, {src:'icons/heigawa-32.png', sizes:'32x32'}, {src:'icons/heigawa-180.png', sizes:'180x180'}]) {
    const asset = await request.get(new URL(icon.src, manifestURL).href);
    expect(asset.ok()).toBe(true);
    const png = await asset.body();
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20)).toBe(icon.sizes);
  }
});
