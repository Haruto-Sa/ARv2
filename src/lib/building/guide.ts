import type { XYZ } from './geometry';

export const methods: Record<string, { steps: string[]; ready: string }> = {
  A: {
    steps: [
      '建物の正面までの距離を、下の欄にメートルで入れます。',
      'カメラを水平に向け「ここに置く」を押します。',
      '輪郭が重なったら「この位置で確定」。横に一歩動いて確認します。',
    ],
    ready: '重ねたい場所を画面中央に入れ、端末を水平に向けてください。',
  },
  B: {
    steps: [
      '柱など、正面と右側面が一緒に見える位置に立ちます。',
      '実測した寸法と目印を登録し、すべての角を1枚に収めて撮影します。',
      '静止画で指定された角を順にタップ。最後に別の目印でずれを確かめます。',
    ],
    ready: '登録した角をすべて画面に入れ、「角を写して撮影」を押してください。',
  },
  C: {
    steps: [
      '印刷した目印か看板の画像・実測幅・取付位置を登録します。',
      'ARを開始し、目印の四隅を映します。読み取りは自動です。',
      '建物にモデルが重なったら、目印を画面から外して固定を確かめます。',
    ],
    ready: '登録した目印を四隅まで映してください。読み取るとモデルが表示されます。',
  },
  D: {
    steps: [
      '壁や看板を正面から撮った画像と、幅・取付位置を登録します。',
      'ARを開始し、その面全体を映して自動検出を待ちます。',
      '候補が見つかったら、側面など別の奥行きの目印を写真でタップします。',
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
