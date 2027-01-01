# 箱車ドライブ 名古屋

名古屋市の3D都市モデルの中を、箱の車で走るブラウザアプリ。データもアプリも無料で、登録やAPIキーは不要。

## 使い方

`dist/index.html` をブラウザで開き、スタート地点を選ぶ。建物データが大きいので、Wi-Fi での利用をすすめる。

## 操作

W/S・↑↓ 走る/バック、A/D・←→ ハンドル、Space ブレーキ、Shift 加速、C 視点、R 復帰、ドラッグで見回す。スマホは画面のボタン。

## 使っているデータ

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
- `main.js` が本体、`terrain.js` が地面、`index.src.html` が画面
