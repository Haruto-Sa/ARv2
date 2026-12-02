# 建造物WebARの技術選定　2026-12-03
日付は固定パッケージの公開日または参照した公式リポジトリ既定ブランチの最終コミット日。規格・実装・モデル重みを分けた。負荷と難易度は実装判断であり、スマートフォンでの実測FPSではない。

| 技術・参照版／更新日 | 配布条件・重み | ブラウザ・静的配信、負荷と判断 |
|---|---|---|
| [8th Wall Distributed Engine Binary](https://github.com/8thwall/engine) 1.0.0、2026-04-03 | [XR Engine License](https://8thwall.org/docs/engine/license)。無償の独自バイナリ、通知・免責を添え原形で配信。MIT版のみではWorld Trackingを含まない。VPS別。 | ブラウザ内SLAM、WebGL＋WASM、継続的なカメラ処理、中～高負荷。静的配信可。Absolute Scale・NORMALと実測精度を区別。A〜Dで共通使用。 |
| [8th Wall Image Targets](https://8thwall.org/docs/api/engine/xrcontroller/configure)、上の固定版。公開ツール本体 2026-12-01 | バイナリの条件は同上。別配布の[画像処理CLI](https://github.com/8thwall/8thwall/tree/main/apps/image-target-cli)はMIT。参照画像は自作または利用可能なもの。 | Cは画面に入れた登録面の6DoFとSLAMを併用。物理幅を独立照合。実寸設定と対象までの剛体変換が必要、中難度。 |
| [OpenCV calib3d](https://docs.opencv.org/4.x/d5/d1f/calib3d_solvePnP.html) 本体2026-12-02、[JS配布版](https://github.com/TechStark/opencv-js) 4.12.0-release.1、2025-11-08 | Apache-2.0、手作業のPnP・ORB・AKAZEに学習重み不要。 | 単一JSに組み込まれたWASMを端末でロード。solvePnP、solvePnPRansac、Rodrigues、ORB、AKAZEを実モジュールで確認。solvePnPGenericのJS公開関数はこの版にない。Bは撮影時のみ、Dは長辺640px以下に縮小して間隔を空ける。[照合手順](https://docs.opencv.org/4.x/d1/de0/tutorial_py_feature_homography.html) |
| [MindAR](https://github.com/hiukim/mind-ar-js) 2024-01-16 | MIT。登録画像は別途権利を確認。 | スマホブラウザ・静的配信可。画像だけの検出は画面外の移動を測れない。独立実験に既存資産。二重のカメラ処理とワールドの整合が必要なため今期はXR8画像追跡を優先。 |
| [WebXR Device API](https://www.w3.org/TR/webxr/) 仕様リポジトリ2026-11-09 | Web標準。端末の実装を呼ぶ、同梱重みなし。 | HTTPS・実行時のimmersive-ar検査必須。Androidはブラウザ・端末依存。iPhone/iPadは未対応時に起動させない。既存の平面配置がE、[Quick Look](https://developer.apple.com/augmented-reality/quick-look/)は別の閲覧用途。 |
| [AprilTag 3](https://github.com/AprilRobotics/apriltag) 2026-08-07、[ArUco](https://docs.opencv.org/4.x/d5/dae/tutorial_aruco_detection.html) はOpenCV本体に準ずる | AprilTagコードはBSD-2-Clause、OpenCVはApache-2.0、辞書方式で学習重み不要。 | WASMビルドで静的配信可。白黒角の既知寸法は有利。小さな印の遠距離・斜視は弱い。タグの位置を測量しなければ建物は定位できない。既存の印刷マーカー比較と区別。 |
| [ALIKED](https://github.com/Shiaoming/ALIKED) 2024-05-05、[LightGlue](https://github.com/cvg/LightGlue) 2026-10-25 | ALIKEDはBSD-3-Clause、LightGlueコード・作者配布重みはApache-2.0。SuperPointには別の制限。ONNX再配布物について個別条件の照合が必要。 | PyTorch参照実装。演算子・入力点数の調整とONNX変換で端末内の可能性。WASMは負荷、WebGPUは端末差が大きい。端末への重み同梱は保留。[ICCV論文](https://openaccess.thecvf.com/content/ICCV2023/papers/Lindenberger_LightGlue_Local_Feature_Matching_at_Light_Speed_ICCV_2023_paper.pdf) |
| [LoMa](https://github.com/davnords/LoMa) 2026-11-17 | 本体MIT、LightGlue由来マッチャーはApache-2.0。学習データの系統で重みが異なる。配布候補を固定し個別カードを確認してから使用。 | ECCV 2026。軽量化されたB64を含むが著者のGPUベンチをiPhone上の証拠にできない。SfMや既知3D点との対応が別途必要。オフライン研究候補。[論文](https://arxiv.org/abs/2604.04931) |
| [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html) npm 1.31.1、配布メタデータ2026-11-12。[WebGPU](https://www.w3.org/TR/webgpu/) 仕様リポジトリ2026-11-28 | ORTコードMIT、推論モデルは別。WebGPUはブラウザ標準。 | JS・WASM・重みを自己ホスト可。WebGPU対応とモデルの演算子対応を個別確認。単一スレッドWASMが静的配信の基準。マルチスレッドはcrossOriginIsolatedを要し通常のPagesで前提にできない。 |
| [OpenVPS](https://github.com/OpenArCloud/openvps) 2026-09-29、[hloc](https://github.com/cvg/Hierarchical-Localization) 2025-12-10、[COLMAP](https://colmap.github.io/) 2026-12-02 | OpenVPSはMIT、hlocはApache-2.0、COLMAP本体はnew BSD。各特徴器・マッチャーの重み、第三者ライブラリは別。 | 地図を事前構築する際に有力。OpenVPSの照会サーバーを必須にすると今回の端末内・静的配信条件を満たしにくい。オフラインSfMで実測スケールに変換し小さなランドマーク地図を配る方法はP2。 |
| [AlvaAR](https://github.com/alanross/AlvaAR) 2023-07-03、[encantar.js](https://encantar.dev/license/) | AlvaARはGPLv3、encantar.jsの無償版にもGPL条件がある。学習重みは今回同梱しない。 | AlvaARはブラウザ内単眼SLAM、encantarは平面画像追跡。静的配信可能でも本リポジトリのAR仕様§10.3に従い依存に追加しない。 |

Dの比較では同一の未使用撮影位置をテストに回し、正面・斜視・逆光・反復窓・対象が写らない対照を用意する。ORBのホモグラフィの正解率、認識時間、独立検証点の誤差を基準とする。学習方式を加える際も同じ画像対・実測平面または3D地図を使い、データ準備時間、初回ロード、定常時間、ピークメモリを別々に測る。今回の成果物には学習済み重みおよび建造物の現地参照写真は含まれない。

## 同じ画像対でのオフライン実測

2026-12-03、Mac arm64、Python 3.12、OpenCV 4.12.0、PyTorch 2.15.0。作者配布のALIKED N16、LightGlue ALIKED、LoMaBを別環境に取得した。以下は640×480の決定論的な合成平面と既知の射影変形1組、キャッシュ済み重みでの1回の値。4つの独立点の周辺8px以上を除外して対応点から平面変換を推定した。時間はセットアップ後の画像読込・特徴抽出から幾何検証まで。RSSはOSが報告したプロセスのピークでGPU専用メモリは含まない。学習方式にとって容易な合成画像であり、実建物の優劣は決められない。

|方式|実行先|処理時間|最大独立点誤差|ピークRSS|
|---|---|---:|---:|---:|
|ORB|cpu|0.103秒|0.217px|75.3 MiB|
|AKAZE|cpu|0.103秒|0.229px|113.6 MiB|
|ALIKED-LightGlue|cpu|3.738秒|0.209px|2345.6 MiB|
|LoMa|mps|6.325秒|0.173px|3175.1 MiB|

[数値と照合数](../measurements/building-feature-benchmark.json)・[比較スクリプト](../../scripts/compare-building-features.py)。再現には独立したPython環境で `opencv-python==4.12.0.88`、ALIKED比較には `git+https://github.com/cvg/LightGlue.git@5a650c444`、LoMa比較には `lomatch==1.2.0` を使う。例は `python scripts/compare-building-features.py --method LoMa`。現地で採取した画像対の評価は `--pair pair.json` を加える。JSONは相対ファイル名 `a`、`b`、未使用対応点のpx配列 `checkA`、`checkB`。初回の重みダウンロードはこのオフライン評価環境のみ。LoMa関連を含むPyTorchキャッシュは今回合計約1.9GiBで、スマートフォンの配信物には含めない。
