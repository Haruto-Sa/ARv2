# 建造物AR位置合わせ実験
2026-12-03。12/4 岩手県立大学・12/5 閉伊川水門用。AC1 は自己ホストのメートル単位SLAM、AC2 は同一フレームPnPと独立検証、AC3 は現場登録・端末内記録・持ち出し、AC4 はサブパス配信と本番分離。実機の成功率・絶対誤差は当日記録する。

## 開始時点と採用理由

main・公開中Pagesは `3964f29`。Issue #1 が継続中。PR #41 は画角比較（CI成功、未マージ）、#36 は別の品質改善ドラフト。本実験はmainから独立したブランチで作り、既存の大きな未コミット作業ツリーには変更を入れない。旧方式のGPS精度しきい値15 m、固定初期画角60°、移動とGPS更新のずれが、遠方の建物に対する見かけの跳び・大きさのずれを生む。画角比較だけでは建造物の6DoF姿勢は得られない。[宮古の既存判断](../decisions/0014-miyako-onsite-ar.md)・[技術選定](../eval/building-technology-survey.md)・[実験の座標系](../decisions/0016-building-registration.md)

Astro 7、TypeScript、Three.js r175。公開設定の原寸水門GLBを共用し、初期の底面中央を原点とする。全体およびmon2〜mon5の5クリップ。GLB SHA256 は水門 `2774eaf5ccb65ebf5ff1e5fdba5f18550a42bc4eeb8dc0d53222016f15d5a9ec`、大学 `107333c4b5309b3b549acc42b1307ea399906e753491d8f30f0d3c8bdb870d08`。大学モデルは約72.95 × 6.00 × 16.03 モデル単位。現物と図面の照合前は評価用の真値に使わない。元GLB・既存の音声・アニメーション・入口URLを維持する。

## 実装と実験範囲

|方式|現場でできること|残る確認|
|---|---|---|
|A 実寸SLAM|初期距離に一度置き、XYZ・3軸回転・倍率を数値調整。姿勢はワールド固定、保存は相対補正のみ|実機メートル尺度、回り込みのずれ|
|B PnP|簡易モデルまたはGLBの3D点を登録し、同一静止画の6〜12点で頑健推定。独立点で棄却|実物の点選択と観察距離による精度|
|C 画像ターゲット|印刷図または登録画像＋実測幅・剛体変換。初回認識、画面外ではSLAM継続、再認識で補正|実機で初回認識・幅判定・再取得|
|D ORB|既知実寸の登録面を自動照合し、奥行きの異なる点を確認して確定|実写の反復模様・逆光・熱・ピークメモリ。学習型はオフライン比較のみ|
|E 従来方式|既存GPS・LocAR・マーカー・対応WebXRへ進み、実験画面に戻って操作結果を記録。Quick Lookは観察用|異なる縮尺・端末の試行を別集計。外部ビューアの内部姿勢は取得できない|

[両日の実験手順](../eval/building-field-protocol.md)。現地で測定済みのデータはゼロ件。暫定目標を達成済みとはしない。

## 再現と検証

`npm ci --ignore-scripts && npm rebuild esbuild` 後に `INCLUDE_LAB=1 npm run build`。GitHub Pagesベースの実験成果物は `DEPLOY_TARGET=gh-pages INCLUDE_LAB=1 npm run build`。OpenCVのWASMはJSに内包し、別オリジン・COOP/COEP・外部推論APIを必要としない。XR8コア・SLAMチャンク・必要なWorker/通知・OpenCVはnpm lockfile固定で同一オリジン配信。通常ビルドはlab・SDKを除外。Workers Buildsの当該実験ブランチだけlab入りとし、ブランチ別HTTPSプレビューを利用する。[Workersのビルド変数](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

12/3、Vitest 83件と既存を含むPlaywright 62件が成功。既知の姿勢・中心のずれた投影・縦横・誤対応1点、平面と無効な投影の棄却を検査した。Chromiumで撮影後のカメラ移動、独立点、追跡喪失、原寸GLB、OpenCV.js実モジュールによるORBと平面姿勢、WebKitモバイル幅で設定・通信断を確認。模擬パイプラインが通知した画像イベントはXR8の実画像検出の証明ではない。別途、実配布のXR8＋SLAMチャンクをAndroid Chrome相当のChromiumで初期化し、模擬カメラ開始まで確認した。模擬機器が背面指定を満たさないため試験側のgetUserMediaで代替入力を提供した。実機のNORMALや精度をこの試験では確認できない。

`npx tsx scripts/building-synthetic.ts > docs/measurements/building-synthetic.json` と `python scripts/plot-building-trials.py docs/measurements/building-synthetic.json result.png` (matplotlib)。[8条件の生データ](../measurements/building-synthetic.json)。短辺390px、ずれた1点に加えて最大3px相当の合成タップ誤差を加えた縦試行では、独立点が短辺の1.009%ずれ、暫定1%基準で棄却した。グラフの空欄は欠測。実機のJSONに同じ描画スクリプトを使用できる。

`npm audit` は中4、高0、重大0。中4は既存のglTF変換開発CLI系の依存。型検査では既存のtsconfigのbaseUrl警告が残る。以前のPages失敗はデプロイ段階でアップロード済みartifactのメタデータを取得できなかったもの。再実行と現在のmain配信は成功。公開mainのbuild-infoは3964f29・includeLab=falseと一致。[失敗ログ](https://github.com/Haruto-Sa/ARv2/actions/runs/46687890848)・[回復した配信](https://github.com/Haruto-Sa/ARv2/actions/runs/46688278283)・[現行Pages](https://github.com/Haruto-Sa/ARv2/actions/runs/46696092214)

## 公開とレビューの記録
[ブランチ専用HTTPS](https://experiment-building-registration-arv2.s231y013.workers.dev/lab/building/)・[PR #42](https://github.com/Haruto-Sa/ARv2/pull/42)。独立プレビューで `node scripts/verify-building.mjs https://experiment-building-registration-arv2.s231y013.workers.dev/` を実行し、配信コミットと元のJS、SLAM、OpenCV、Worker、通知、両GLBをバイト単位で照合した。通常Pagesの本番公開手順はPRに含めない。Pages基点のlab成果物も同じスクリプトで検証する。

操作レビューで、手動の仮配置直後に成功時間が計上される問題を修正。「この位置で確定」までを位置合わせ時間として記録する。遮蔽後の画像再認識は新規成功と区別する。再投影残差にはXY方向も保存し、同じ目印・画面寸法・ワールドで初回からの変化をpxで記録する。外部レビューCLIは既定モデル非対応となり、代替モデルへの差分・テストログ送信は自動承認で拒否された。ローカルで実装を再確認し、型検査、oxlint、回帰試験を実行した。

12/3 02:08 JST時点でWorkersビルドは成功。GitHub Actionsは公式障害発生中でPRのActions結果が当時未生成。後続ステータスはPR Checksを参照。[公式インシデント](https://stspg.io/1vhl5mtky7g3)。端末内での実建造物追跡、精度、発熱・メモリ、公開採用の判断は当日試行の対象。

12/3に現地用の明示的な端末保存も追加した。選択した場合のみ、実験UIが参照するJS、両GLB、XR8、OpenCV、印刷図を同一オリジンに保存する。Service Workerの制御範囲は実験ルート。Unityと従来方式は対象外。Chromiumでネットワークを切断して画面を再読込し、実モデルと両ライブラリを読み出せた。ブラウザによるストレージ削除や実機の空き容量は当日確認する。

`5102e04` の公開HTTPS上でも、PnPの同期、C・Dの独立点、GLB、通信エラー、ネットワーク切断後の再読込を含む6件のブラウザ試験が成功した（13.5秒）。WebKit 375×667／820×1180、Chromium 844×390で横方向のはみ出しがないことを確認。独立点の3px合成条件に加え、[同一画像を使った4種類の特徴照合実測](../measurements/building-feature-benchmark.json)を保存した。当日使用する最終SHA・追試結果はPR本文の配信確認欄に記録する。

## 12月3日　カメラの表示範囲と方式別の操作

高密度画面で映像が拡大され、方式ごとの操作が判別しにくいとの報告を受けた。AC1・AC2の再検証はカメラ映像が四辺とも画面に入り、同じ投影で点をタップできること。旧版 c2958ed のHTTPS上で、390×844 CSS px・DPR 3 のChromiumに配布版Three.js連携と同じ setSize のCSS設定を再現し、実表示が1170×2532 CSS pxになった。8th Wallはカメラと描画先の縦横比が異なる場合にも中央を切り取る。

実験ページではカメラが報告した映像の幅・高さを描画バッファに使い、CSS表示寸法を別に決める。映像と操作欄の領域を分け、縦横回転時にも全体を収める。レンズ倍率やSLAMの射影行列の数値は変更しない。A〜Eは開始前に方式別の3手順を表示する。Aは仮置きと確定、Bは角の名前と直方体上の位置、C・Dは自動読取、Eは比較画面から戻って成否を選ぶ操作を案内する。[XR8の映像寸法](https://8thwall.org/docs/api/engine/camerapipelinemodule/onstart)・[カメラ状態の通知](https://8thwall.org/docs/api/engine/camerapipelinemodule/oncamerastatuschange)・[当日手順](../eval/building-field-protocol.md)（12月3日確認）。

12:18 JST、型検査・Oxlint・設定検証、Vitest 83件、実験ページのPlaywright 8件を確認。模擬カメラ480×640から横640×480への切替、回転時の撮り直し、既知の角のタップによるPnP確定、画像読取、WebKitによる全方式の案内、オフライン再読込を含む。現地レンズの画角と建物を撮影できる距離は実機で確認する。

## 12月3日　スマートフォンのカメラから登録

実験者からAとGPS以外は入力不足で起動できないとの報告。旧版 `c808bab` のB〜DはARを開始する前に実測点または実測した画像設定を要求した。カメラの開始、モデルの読み込み、OpenCVの初期化を切り分けた。大学と宮古のGLBから目印の見本を作り、Bでは写真上の6点と独立1点で合わせる。CとDではカメラの枠内を撮って同じ端末に登録する。追跡待ちでも撮影でき、モーション権限を拒否した時は背面カメラで撮影・写真上のモデル位置合わせを続けられる。[判断記録](../decisions/0017-camera-first-registration.md)・[数値を入力せずに試す手順](../eval/building-field-protocol.md)。

13:03 JST、`npm run check` はエラー0（既存のbaseUrl警告）、`npm run validate-config` は2地点成功、変更範囲のOxlintは指摘0、`npm test` は83件成功。`CI=1 npm run test:e2e -- e2e/building.spec.ts` は15件成功。保存済み設定のない両GLBのPnP、画像登録と再利用、実OpenCVでのORB候補、OpenCVの遅延中の目視配置、追跡開始前の下書き、モーション拒否時の撮影・終了時のカメラ解放を含む。

配布版XR8とChromiumの模擬カメラ映像640×480でも、C・Dで追跡がLIMITED/INITIALIZINGの間に目印を仮撮影し、静止画に大学GLBを重ねてタップ操作で描画画素が変わることを確認した。試験側で映像とモーションイベントを与えた。ワールド固定の自動試験は合成姿勢、Cの認識通知は模擬イベントを使用。現場のiPhone/Androidでの初回認識・回り込み・復帰と、水門や地域連携棟への絶対精度は未測定。最新の配信コミットとCIの記録は[PR #42](https://github.com/Haruto-Sa/ARv2/pull/42)を参照。

## 12月3日夕方　大学で撮影した録画に基づく修正

17:07の実機録画では、3分21秒に独立点のずれ1,191.2 px（画面短辺155.10%）を表示したまま「追跡中」が続き、3分39秒にはGPS比較でポップアップを許可するよう表示され遷移できなかった。写真の保存操作も画面下端に隠れた。比較試行を同一タブで永続化して開始し、復帰後に成否を記録する。建物実験のGPS＋輪郭は地点設定の測位しきい値を使い、粗いときも推定精度を表示する。カメラ再生がユーザー操作を必要とする場合には再生ボタンを表示する。

建物の外形を明るい線で描き、1本の縦の角の上下端が写れば、方式Fで距離と位置を求めて向きを合わせられる。暗所にはGPSやSLAMを使わず、方式Pで撮影して同じ2点を写真上で合わせる入口も設けた。独立点の検査に落ちた確定済みの配置を解除し、以後の成功集計にも反映する。[方式の前提と限界](../decisions/0018-field-vertical-edge.md)・[大学・水門での操作](../eval/building-field-protocol.md)。

12月3日17時台（JST）、`npm test` 87件、`CI=1 npm run test:e2e -- e2e/building.spec.ts` 19件、型検査、2地点の設定検証を実施。上下2点から既知の位置を復元する4条件、横移動後の独立点の棄却、ポップアップ禁止のモバイルWebKitでGPS2方式の起動・配置・結果保存、写真の2点合わせ・輪郭描画・保存操作を検査した。XR8の姿勢・GPS・方位はブラウザ試験用の入力。

別途、録画の72〜79秒の映像部分をローカルのChromiumに入力した。写真上の輪郭合わせから端末内保存ができ、720 CSS px高の画面で記録ボタンの下端は702 pxだった。録画再生＋模擬モーションで配布版XR8を起動した試行では18秒後も初期化中だった。元録画・静止画は配布物に含めていない。地域連携棟で同じ点をタップしたときの距離誤差、実際のGPS・方位、低照度での追跡開始・回り込みは未測定。ビルドのSHA・公開先・公開後の検査結果は[PR #42](https://github.com/Haruto-Sa/ARv2/pull/42)に記録する。

17:52 JST、公開版 `02a5243` の大学GLBを実際に描画し、模擬センサーでGPS＋手動輪郭の確定直後に45°回したところ、画面中央からの変位がほぼゼロのままだった。相対方位の購読を確定後に始めたため、最初の回転済みサンプルが基準になっていた。確定前から相対方位の最新値を取り込み、タップ時点の値を基準に引き継ぐ。相対方位が取得できない端末はその場で補正した既存の方位入力を使う。

17:56 JST、`CI=1 npm run test:e2e -- e2e/indoor-placement.spec.ts --grep campus-building` でLocAR、GPS＋手動輪郭の両方が成功。実際の大学GLBの描画・45°の向き変更による画面上の変位・3 mの模擬移動による視点変化・同じモデル座標を検査した。修正前は同一試験のGPS＋手動輪郭で回転検査に失敗した。実地センサーによる精度は当日の測定対象。
