# 箱車ドライブ

3D地図の中を、空も飛べるオリジナルの車「トビウオ」で走るブラウザアプリ。地図は2種類から選べる。

- **Googleの3D地図**: Photorealistic 3D Tiles(Map Tiles API)。APIキーが必要で、無料枠の中だけで使う作りにしている
- **名古屋市データ**: 無料の公開データ。キーは不要。Googleの地図が使えない時は、自動でこちらに切り替わる

## 使い方

<https://masafumi-kadoi.github.io/box-car-drive/> を開き、地図とスタート地点を選ぶ。通信量が多いので、Wi-Fi での利用をすすめる。

APIキーの作り方と、課金を防ぐ設定は [docs/google-setup.md](docs/google-setup.md) を参照。キーは画面の入力欄に入れる。コードには書かない。

## 操作

W/S・↑↓ 走る/バック、A/D・←→ ハンドル、Space ブレーキ、Shift 加速、F 飛ぶ、C 視点、R 復帰、ドラッグで見回す。スマホは画面のボタン。

飛行中は W/S 加速/減速、A/D 旋回、Space・E 上昇、Q 下降、Shift 高速、F 着陸(真下に自動で降りる)。高度の上限は Google の地図で1500m、名古屋市データで600m。飛んでも Google の回数は増えない。

## 名古屋市データの内容

| 内容 | 提供元 | 備考 |
|---|---|---|
| 建物 | [Project PLATEAU](https://www.mlit.go.jp/plateau/) 名古屋市 2022年度 | 全16区。写真つきは東・西・中村・中・中川・港区 |
| 地面の写真・標高 | [地理院タイル](https://maps.gsi.go.jp/development/ichiran.html) | 全国最新写真、標高タイル |

どちらも出典の表示が条件なので、画面下の出典は消さないこと。高架道路や橋、街路樹はデータになく、地面は平らな写真になる。

## 開発

- `npm install` のあと `npm run build` で `dist/index.html` を作る
- `npm test` は、本物のデータを読み込んで走行を確かめる(初回は `npx playwright install chromium`)
- `node update-wards.mjs` で、建物データの場所の一覧 `wards.json` を更新する
- `python3 make_textures.py フォルダ` で、大きすぎる壁の写真を縮める(スマホのメモリ不足を防ぐため)
- `./publish.sh [写真のフォルダ]` で、公開ページ(`gh-pages` ブランチ)に反映する
- `npm test` は Google には接続せず、模擬の応答で確かめる
- `main.js` が本体、`car.js` が車の形、`google.js` が Google の接続と回数管理、`terrain.js` が地面、`index.src.html` が画面
