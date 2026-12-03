import type { APIRoute } from 'astro';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const xr = 'node_modules/@8thwall/engine-binary/dist';
const cv = 'node_modules/@techstark/opencv-js';
export function getStaticPaths() {
  const files = ['xr.js', 'xr-slam.js', 'LICENSE', 'resources/powered-by.svg', 'resources/media-worker.js'];
  return [
    ...files.map((asset) => ({ params: { asset: 'xr/' + asset }, props: { file: join(xr, asset) } })),
    ...[
      ['opencv.js', 'dist/opencv.js'],
      ['opencv-LICENSE.txt', 'LICENSE'],
    ].map(([asset, file]) => ({ params: { asset }, props: { file: join(cv, file) } })),
  ];
}
export const GET: APIRoute = ({ props }) =>
  new Response(readFileSync(props.file), {
    headers: {
      'Content-Type': props.file.endsWith('.js')
        ? 'text/javascript'
        : props.file.endsWith('.svg')
          ? 'image/svg+xml'
          : props.file.endsWith('.png')
            ? 'image/png'
            : 'text/plain',
    },
  });
