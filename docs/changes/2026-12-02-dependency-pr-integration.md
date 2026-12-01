# 依存更新とARの回転・移動の回帰確認

2026-12-02。[PR #37](https://github.com/Haruto-Sa/ARv2/pull/37) のマージ後を基準に、Dependabotの5件を同時に検証した。[AR仕様 §10](../ar-spec.md) と [屋内配置の判断記録](../decisions/0013-indoor-geographic-anchor.md) を参照。

| PR | package-lock.json の更新 |
| --- | --- |
| [#31](https://github.com/Haruto-Sa/ARv2/pull/31) | svelte-check 4.7.6 → 4.7.8 |
| [#32](https://github.com/Haruto-Sa/ARv2/pull/32) | @playwright/test 1.63.0 → 1.65.0 |
| [#33](https://github.com/Haruto-Sa/ARv2/pull/33) | locar 0.1.9 → 0.2.12 |
| [#34](https://github.com/Haruto-Sa/ARv2/pull/34) | astro 7.3.1 → 7.4.7 |
| [#35](https://github.com/Haruto-Sa/ARv2/pull/35) | vitest 5.0.0 → 5.1.0 |

## 再現と修正

- #37 の最終コミット `6c36797` は、3方式のカメラとモデルを同じ地点基準の東・北メートルに変換する。地理座標と屋内配置の単体テスト19件を再実行した。模擬入力3mに対して描画カメラが3m移動し、扉の位置が固定されることをE2Eが検査する。
- #33 の元のCIは2方式で `LocationBased` の型エラー計4件。両エンジンで既存のシーンとカメラを新版の `LocAR` に渡し、既存の地点投影を直接設定した。0.2.12のnpm配布物のLICENSEはMIT。[失敗したCI](https://github.com/Haruto-Sa/ARv2/actions/runs/42663694701/job/129321611014)・[LocAR公式API](https://ar-js-org.github.io/locar.js/api/classes/LocAR.html)
- #32 と #37 を組み合わせると屋内・学内で回転テスト6件が失敗した。Playwright 1.65 の Chromium 用設定は模擬端末の `screen` から画面角度を決める。試験は描画領域のみ縦長にし、画面にはデスクトップの横長設定を継承していた。45°のヨーに加えてカメラに90°のロールがかかることを確認した。試験の画面と描画領域をともに390×844に揃え、実GLBの水平移動・世界座標・歩行距離の判定は維持した。[Playwrightの画面設定](https://playwright.dev/docs/api/class-browser#browser-new-context-option-screen)

## 検証と残件

- Node 22.23.4 で `npm ci --ignore-scripts`、`npm rebuild esbuild`、`npm ls --all` を実行。型チェックのエラー0件、単体テスト79件、地点設定2件が成功。svelte-check は従来の TypeScript の baseUrl に対する非推奨警告1件を出力した。縦画面修正後は3方式×2地点での回転と3m歩行のE2Eが成功。
- npm監査の指摘は更新前19件、5件の統合後10件、互換範囲の修正版をロックファイルに適用した後4件。最終版の `npm audit --omit=dev` は0件。残る4件はGLB加工用の開発依存 `@gltf-transform/cli → @donmccurdy/caporal → glob → minimatch` の中リスク。CLI 4.5.1 の依存範囲では修正版globを選べず、npmの自動提案はCLI 3.5.1へのダウングレード。使用中のメジャー版を維持し、上流の互換更新を待つ。
- ブラウザ検証の入力は模擬GPS・方位。iPhoneでの現地誤差の実測は [Issue #1](https://github.com/Haruto-Sa/ARv2/issues/1) に残る。
