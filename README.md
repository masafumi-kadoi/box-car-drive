# 箱車ドライブ

Google Maps の3D地図(Photorealistic 3D Tiles)の上を、箱の車で走るブラウザアプリ。

## 使い方

`dist/index.html` をブラウザで開く。キーなしでもデモの街を走れる。3D地図を走るには Google Maps の APIキーが必要。

1. Google Cloud でプロジェクトを作り、請求先を設定する
2. Map Tiles API を有効にする
3. APIキーを作り、「APIの制限」を Map Tiles API だけにする
4. アプリの画面にキーを貼り付ける(キーはブラウザ内にだけ保存され、リポジトリには入らない)

Web に公開する時は、キーに「ウェブサイトの制限」も付ける。

## 操作

W/S・↑↓ 走る/バック、A/D・←→ ハンドル、Space ブレーキ、Shift 加速、C 視点、R 復帰、ドラッグで見回す。スマホは画面のボタン。

## 開発

- `npm install` のあと `npm run build` で `dist/index.html` を作る
- `npm test` は、デモの街と、Google の応答を模したタイルで動作を確かめる(初回は `npx playwright install chromium`)
- `main.js` が本体、`index.src.html` が画面
