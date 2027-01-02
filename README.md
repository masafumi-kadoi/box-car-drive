# 箱車ドライブ

3D地図の中を、空も飛べる車(R35)で走るブラウザアプリ。地図は2種類から選べる。

- **Googleの3D地図**: Photorealistic 3D Tiles(Map Tiles API)。APIキーが必要で、無料枠の中だけで使う作りにしている
- **名古屋市データ**: 無料の公開データ。キーは不要。Googleの地図が使えない時は、自動でこちらに切り替わる

## 使い方

<https://masafumi-kadoi.github.io/box-car-drive/> を開き、地図とスタート地点を選ぶ。通信量が多いので、Wi-Fi での利用をすすめる。

APIキーの作り方と、課金を防ぐ設定は [docs/google-setup.md](docs/google-setup.md) を参照。キーは画面の入力欄に入れる。コードには書かない。

## 操作

W/S・↑↓ 走る/バック、A/D・←→ ハンドル、Space ブレーキ、Shift ターボ、F 飛ぶ、C 視点、R 復帰、ドラッグで見回す。スマホは画面のボタン。

飛行中はタイヤが90度倒れて水平になる。操作は飛行機ゲーム式で、S・↓ 機首上げ、W・↑ 機首下げ、A/D 旋回、E/Q 出力を上げる/下げる(離しても保つ)、Shift アフターバーナー、Space 減速、F 着陸(真下に自動で降りる)。高度の上限は Google の地図で1500m、名古屋市データで600m。飛んでも Google の回数は増えない。

最高速度は画面の「速度」で、走行と飛行を別々に変えられる。初期値は走行 180 km/h(ターボ 340)、飛行 1835 km/h(アフターバーナー 2414)。スライダはターボ中の速度を動かし、上限は走行 490 km/h、飛行 3529 km/h。通常の速度も同じ割合で変わる。ブラウザに保存される。速すぎると、地図の読み込みが追いつかないことがある。

## 名古屋市データの内容

| 内容 | 提供元 | 備考 |
|---|---|---|
| 建物 | [Project PLATEAU](https://www.mlit.go.jp/plateau/) 名古屋市 2022年度 | 全16区。写真つきは東・西・中村・中・中川・港区 |
| 地面の写真・標高 | [地理院タイル](https://maps.gsi.go.jp/development/ichiran.html) | 全国最新写真、標高タイル |

どちらも出典の表示が条件なので、画面下の出典は消さないこと。高架道路や橋、街路樹はデータになく、地面は平らな写真になる。

## 車のモデル

`dist/car.bin` は、R35 のモデルを軽くしてアプリ専用の形式にしたもの。読み込めない時は箱の車で走る。

- 利用条件は「アプリに組み込み、モデル単体を取り出せない形式で配ること」。元データ(`model/`)や GLB などの汎用形式を、Git や公開ページに入れないこと
- 作り直す時は、元データを `model/R35` に置いて `blender -b --factory-startup -P make_car.py -- model/R35/GTR+35.blend dist/car.bin`(約1分)

## 開発

- `npm install` のあと `npm run build` で `dist/index.html` を作る
- `npm test` は、本物のデータを読み込んで走行を確かめる(初回は `npx playwright install chromium`)
- `node update-wards.mjs` で、建物データの場所の一覧 `wards.json` を更新する
- `python3 make_textures.py フォルダ` で、大きすぎる壁の写真を縮める(スマホのメモリ不足を防ぐため)
- `./publish.sh [写真のフォルダ]` で、公開ページ(`gh-pages` ブランチ)に反映する
- `GPU=1 node test.mjs drive` のように `GPU=1` をつけると、GPU で描いて速く確かめられる(Linux)。PC が重くて読み込みが間に合わない時は `WAIT=150000` もつける
- `npm test` は Google には接続せず、模擬の応答で確かめる
- `main.js` が本体、`car.js` が車、`google.js` が Google の接続と回数管理、`terrain.js` が地面、`index.src.html` が画面
