import type { XYZ } from './geometry';

export const methods: Record<string, { steps: string[]; ready: string }> = {
  A: {
    steps: [
      '「カメラを開く」を押して、床と建物の角をゆっくり映します。',
      'カメラを水平に向け「ここに置く」を押します。',
      '輪郭が重なったら「この位置で確定」。横に一歩動いて確認します。',
    ],
    ready: '重ねたい場所を画面中央に入れ、端末を水平に向けてください。',
  },
  B: {
    steps: [
      'カメラを開き、モデルの正面と側面にあたる部分を映します。',
      'モデルを重ねたい場所をタップし、角を1枚に収めて撮影します。',
      '静止画で指定された角を順にタップ。最後に別の目印でずれを確かめます。',
    ],
    ready: '登録した角をすべて画面に入れ、「角を写して撮影」を押してください。',
  },
  C: {
    steps: [
      'カメラを開き、建物をタップしてモデルを重ねます。',
      '看板や壁紙を正面から枠に入れ「枠内の写真を登録」。次から読み取りは自動です。',
      '建物にモデルが重なったら、目印を画面から外して固定を確かめます。',
    ],
    ready: '登録した目印を四隅まで映してください。読み取るとモデルが表示されます。',
  },
  D: {
    steps: [
      'カメラを開き、モデルを重ねたい場所をタップします。',
      '文字や模様のある壁面を枠に入れて登録します。同じ面が映ると自動検出します。',
      'モデルが重なったら「候補を見て固定」を押します。',
    ],
    ready: '登録した壁や看板を画面に収め、そのまま少し待ってください。',
  },
  E: {
    steps: [
      '実物と同じ建物モデルと、試したい方式を選びます。',
      '「比較試行を開始」で別画面を開き、案内に沿って配置します。',
      'この画面に戻り、成功・失敗を選んで「終了」を押します。',
    ],
    ready: '',
  },
};

// Axonometric view from the front-right shows both faces named in the box profile.
export function showPoint(canvas: HTMLCanvasElement, dimensions: XYZ, point: XYZ) {
  const ctx = canvas.getContext('2d')!;
  const [w, h, d] = dimensions;
  const xy = (x: number, y: number, z: number) =>
    [12 + (x / w + 0.5) * 77 + (0.5 - z / d) * 34, 78 - (y / h) * 47 - (0.5 - z / d) * 21] as const;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#e8fff5';
  ctx.lineWidth = 2;
  for (const depth of [d / 2, -d / 2]) {
    ctx.beginPath();
    for (const [i, [x, y]] of [
      [-w / 2, 0],
      [w / 2, 0],
      [w / 2, h],
      [-w / 2, h],
    ].entries()) {
      const p = xy(x, y, depth);
      if (i === 0) ctx.moveTo(...p);
      else ctx.lineTo(...p);
    }
    ctx.closePath();
    ctx.stroke();
  }
  for (const x of [-w / 2, w / 2])
    for (const y of [0, h]) {
      ctx.beginPath();
      ctx.moveTo(...xy(x, y, d / 2));
      ctx.lineTo(...xy(x, y, -d / 2));
      ctx.stroke();
    }
  ctx.beginPath();
  ctx.fillStyle = '#ffb516';
  ctx.arc(...xy(...point), 7, 0, 2 * Math.PI);
  ctx.fill();
}
