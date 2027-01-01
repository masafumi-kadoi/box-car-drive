// 本物の PLATEAU と地理院タイルを読み込んで走らせる(要インターネット)。node test.mjs [drive|phone|places]
import { createRequire } from 'module'; import assert from 'assert/strict'; import path from 'path';
const pw = createRequire(import.meta.url)('playwright'), proxy = process.env.HTTPS_PROXY;
const only = process.argv[2], errors = [];
const kind = process.argv[3] || 'chromium';
const b = await pw[kind].launch({ proxy: proxy ? { server: proxy } : undefined, args: kind !== 'chromium' ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async o => {
  const p = await b.newPage(o); p.bytes = 0;
  p.on('pageerror', e => errors.push(e.stack)); p.on('console', m => m.type() === 'error' && !/\/xyz\/dem5a/.test(m.location().url) && errors.push(m.text() + m.location().url)); // 詳しい標高がない区画の404は想定内
  p.on('requestfinished', async r => { p.bytes += (await r.sizes().catch(() => null))?.responseBodySize || 0; });
  await p.addInitScript(() => { // 大きな画像を展開していないかを記録する
    const f = createImageBitmap; window.__big = 0; window.createImageBitmap = async (...a) => { const r = await f(...a); window.__big = Math.max(window.__big, r.width, r.height); return r; };
  });
  await p.goto('file://' + path.resolve('.tmp/test.html')); return p;
};
const ready = p => p.waitForFunction(() => __t.mode === 'drive', null, { timeout: 45000 });
const state = p => p.evaluate(() => ({ x: __t.drive.pos.x, y: __t.drive.pos.y, z: __t.drive.pos.z, v: __t.drive.speed, h: __t.drive.heading, g: __t.drive.grounded }));
const run = (p, keys, sec) => p.evaluate(([keys, sec]) => { for (const k in __t.input) __t.input[k] = false; for (const k of keys) __t.input[k] = true; for (let i = 0; i < sec * 60; i++) __t.step(1 / 60); for (const k of keys) __t.input[k] = false; }, [keys, sec]);

async function drive() {
  const p = await open({ viewport: { width: 1000, height: 620 } });
  assert.deepEqual(await p.evaluate(() => [__t.parsePlace('35.1, 136.9'), __t.parsePlace('https://www.google.com/maps/@35.17,136.9,17z'), __t.parsePlace('abc')]), [[35.1, 136.9], [35.17, 136.9], null]);
  await p.fill('#place', '35.6595, 139.7005'); await p.click('#go'); assert.match(await p.textContent('#err'), /名古屋市の外/);
  await p.fill('#place', '35.17005, 136.90850'); await p.check('#photo'); const t = Date.now(); await p.click('#go'); await ready(p);
  console.log('栄 読み込み', ((Date.now() - t) / 1000).toFixed(1) + '秒', (p.bytes / 1e6).toFixed(0) + 'MB');
  await p.evaluate(() => __t.input.up = false); await p.waitForTimeout(800); await p.screenshot({ path: '.tmp/sakae.png' });
  await p.keyboard.down('w'); await p.waitForTimeout(1200); await p.keyboard.up('w'); assert((await state(p)).v > .5, 'キー入力で進む');
  await run(p, ['brake'], 4); assert(Math.abs((await state(p)).v) < .1, '止まる');
  const h0 = (await state(p)).h; await run(p, ['up', 'right'], 2); let s = await state(p); assert(s.h > h0 + .1 && s.g, '右へ曲がる');
  // 周囲の壁を1つ探し、正面から突っ込む
  const wall = await p.evaluate(() => {
    const d = __t.drive; let best = null;
    for (let i = 0; i < 72; i++) { const a = i * Math.PI / 36, h = __t.cast(__t.V(d.pos.x, d.pos.y + 1.2, d.pos.z), __t.V(-Math.sin(a), 0, Math.cos(a)), 400); if (h && !h.ground && h.distance > 15 && h.normal.x * -Math.sin(a) + h.normal.z * Math.cos(a) < -.7 && (!best || h.distance < best.distance)) best = { distance: h.distance, a }; }
    d.heading = best.a; d.speed = 0; const s = d.pos.clone(); let far = 0, top = 0; __t.input.up = true;
    for (let i = 0; i < 900; i++) { __t.step(1 / 60); far = Math.max(far, Math.hypot(d.pos.x - s.x, d.pos.z - s.z)); top = Math.max(top, d.speed); } __t.input.up = false;
    return { wall: best.distance, far, top };
  });
  console.log('壁', wall); assert(wall.top > 5 && wall.far < wall.wall, '壁で止まる');
  const r = await p.evaluate(() => {
    const d = __t.drive; let low = 0, high = 0, dist = 0; __t.input.up = true;
    for (let i = 0; i < 3600; i++) {
      __t.input.left = i % 400 < 60; __t.input.right = i % 900 > 820; __t.input.up = i % 500 > 90; __t.input.down = !__t.input.up; const q = d.pos.clone(); __t.step(1 / 60); dist += q.distanceTo(d.pos);
      if (i % 5) continue; const g = __t.cast(__t.V(d.pos.x, d.pos.y + 1.9, d.pos.z), __t.V(0, -1, 0), 50); if (!g) low++; else high = Math.max(high, d.pos.y - g.point.y);
    }
    for (const k in __t.input) __t.input[k] = false; return { low, high, dist };
  });
  console.log('1分走行', r); assert(r.low === 0 && r.high < 3 && r.dist > 100, '地面に沿って走る');
  const q = await p.evaluate(() => { const d = __t.drive; d.pos.set(-1500, 50, 1500); const A = { ...__t.locate() }; __t.rebase(); const B = { ...__t.locate() }; return Math.hypot(A.lat - B.lat, A.lon - B.lon) * 6.4e6; });
  assert(q < .1, '原点の置き直しで位置が飛ばない'); await p.close();
}
// 写真つきをスマホで。iPhone と同じ系統の webkit でも動かせる: node test.mjs phone webkit
async function phone() {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  for (const i of [1, 2]) {
    const t = Date.now(); await p.tap(`#places button:nth-child(${i})`); await p.check('#photo'); await p.tap('#go'); await ready(p); await run(p, ['up'], 2);
    const r = await p.evaluate(() => { let n = 0; __t.tiles.forEachLoadedModel(s => s.traverse(o => { if (o.material?.map?.image.width > 1) n++; })); return { 最大画像: __big, 写真つき: n, 使用MB: Math.round(__t.tiles.lruCache.resourceTracker.getTotalBytes() / 1e6), v: __t.drive.speed }; });
    console.log('スマホ写真つき', i, r, ((Date.now() - t) / 1000).toFixed(1) + '秒'); await p.waitForTimeout(300); await p.screenshot({ path: `.tmp/ph${i}.png` });
    assert(r.最大画像 <= 2048 && r.写真つき > 0 && r.v > 1); await p.tap('#bPlace');
  }
  await p.tap('#go'); await p.reload(); assert(!await p.isChecked('#photo') && /オフにしました/.test(await p.textContent('#err')), '途中で落ちたら写真なしに戻る');
  await p.close();
}
async function places() {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  assert(!await p.isChecked('#photo'), 'スマホは軽い表示が初期値');
  const names = await p.$$eval('#places button', v => v.map(b => b.textContent));
  for (const [i, n] of names.entries()) {
    const b0 = p.bytes, t = Date.now(); await p.tap(`#places button:nth-child(${i + 1})`); await p.tap('#go'); await ready(p); await run(p, [], 1);
    const r = await p.evaluate(() => { const d = __t.drive; return { ずれ: Math.round(Math.hypot(d.pos.x, d.pos.z)), 標高差: +(d.pos.y - __t.cast(__t.V(d.pos.x, 2000, d.pos.z), __t.V(0, -1, 0), 4000).point.y).toFixed(2), 建物: __t.tiles.visibleTiles.size }; });
    console.log(n, r, ((Date.now() - t) / 1000).toFixed(1) + '秒', ((p.bytes - b0) / 1e6).toFixed(0) + 'MB');
    assert(Math.abs(r.標高差) < .3 && r.建物 > 0, n + ': 道路の上にいる'); await p.waitForTimeout(300); await p.screenshot({ path: `.tmp/p${i}.png` }); await p.tap('#bPlace');
  }
  await p.close();
}
const all = { drive, phone, places };
try { for (const k in all) if (!only || only === k) await all[k](); } finally { await b.close(); if (errors.length) console.log(errors.slice(0, 5)); }
assert.equal(errors.length, 0); console.log('OK');
