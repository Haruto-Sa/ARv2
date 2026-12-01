# 2地点で現地ARの3方式を比較する

[Issue #1](https://github.com/Haruto-Sa/ARv2/issues/1) の比較画面と共通設定を対象とする。公開範囲は[AR仕様 §3.1](../ar-spec.md)、現地の合格基準は同 §4.2 に従う。

- 修正前の `/lab/compare` のリンクは地点を渡さず、GitHub Pages の配信パスも欠けていた。比較画面は検証対象2地点のJSONから地図とリンクを生成し、各方式へ同じ地点IDを渡す。地図タイルを取得できない場合も一覧を使える。
- 第二地域連携棟は既存の学内検証で使っている地点に合わせた。地図とARは同じJSONを参照する。この座標は現地で建物とのずれを測定して確定した値ではない。
- LocAR と AR.js は `normalizeIntoOrigin` 経由、DeviceOrientation は `computeFinalScale` を直接呼び、同じ高さ・倍率の規則を使用する。共通の設定検証でモデルが消える0mと、反転する負の高さも拒否する。CI上のスクリプトは現行の `scripts/validate-config.ts`。

## 検証（2026-12-01）

- Node 22.23.4。高さ0と−2の回帰テストは修正前に2件失敗。修正後の `npm test` は73件成功、`npm run validate-config` は2地点成功。型検査はエラー0、既存のAstroヒント3件とSvelte設定警告1件あり。
- `npm run test:e2e -- e2e/ar-pages.smoke.spec.ts --project=ui --workers=2`。ルート配信と `DEPLOY_TARGET=gh-pages`（`/ARv2/`）のそれぞれで、Chromiumの導入画面4件と地点別の比較2件が成功。幅390pxで地図の地点を選び、リンクを順に開いて各方式が取得したJSONのIDを確認した。Cの開始時はブラウザのモーション権限を付与。地図タイルはテスト中に遮断した。

- `npm run codex-review -- --base origin/main --round 1` は実装コミット `a439477` で pass。CLIの既定モデルは利用できなかったため、アカウントで利用可能な GPT-6.1 Terra を指定した。両方の本番用ビルドに成功し、最後の成果物で `scripts/assert-no-lab.sh` と学内の設定・モデルの除外も確認した。

iPhoneでの入口は検証版の `/lab/compare/#lab-chiiki2`。[開発手順](../development.md)のHTTPS接続を使う。

[元の刷新PR #2](https://github.com/Haruto-Sa/ARv2/pull/2) にはCI成功とStage2のpassが記録されている。マージ履歴はあるが、GitHubの承認レビュー記録はない。実機では第二地域連携棟で同じ基準点から3方式を試し、30m地点のずれ、60秒静止時のドリフト、20m往復時のずれ、起動時間を[配置検証の記録](../eval/placement-run-template.md)に記入する。今回のブラウザ試験ではこれらを測定しておらず、本番方式の採用は未決。
