// 本物の PLATEAU と地理院タイルを読み込んで走らせる(要インターネット)。node test.mjs [car|fly|drive|phone|google|places] [chromium|webkit]
import { createRequire } from 'module'; import assert from 'assert/strict'; import path from 'path';
const require = createRequire(import.meta.url), pw = require('playwright'), proxy = process.env.HTTPS_PROXY;
const only = process.argv[2], errors = [], WAIT = +process.env.WAIT || 45000; // 遅いPCでは WAIT=150000 のように読み込みを長く待つ
const kind = process.argv[3] || 'chromium';
const b = await pw[kind].launch({ proxy: proxy ? { server: proxy } : undefined, args: kind !== 'chromium' ? [] : process.env.GPU ? ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const CAR = new URL('dist/car.bin', import.meta.url).pathname;
const open = async o => {
  const p = await b.newPage(o); p.bytes = 0;
  p.on('pageerror', e => errors.push(e.stack)); p.on('console', m => m.type() === 'error' && !/\/xyz\/dem5a/.test(m.location().url) && errors.push(m.text() + m.location().url)); // 詳しい標高がない区画の404は想定内
  p.on('requestfinished', async r => { p.bytes += (await r.sizes().catch(() => null))?.responseBodySize || 0; });
  await p.addInitScript(() => { // 大きな画像を展開していないかを記録する
    const f = createImageBitmap; window.__big = 0; window.createImageBitmap = async (...a) => { const r = await f(...a); window.__big = Math.max(window.__big, r.width, r.height); return r; };
  });
  await p.route('**/box-car-drive/car.bin', r => o.noCar ? r.abort() : r.fulfill({ path: CAR, headers: { 'access-control-allow-origin': '*' } }));
  await p.goto('file://' + path.resolve('.tmp/test.html')); return p;
};
const ready = p => p.waitForFunction(() => __t.mode === 'drive', null, { timeout: WAIT });
const state = p => p.evaluate(() => ({ x: __t.drive.pos.x, y: __t.drive.pos.y, z: __t.drive.pos.z, v: __t.drive.speed, h: __t.drive.heading, g: __t.drive.grounded }));
const run = (p, keys, sec) => p.evaluate(([keys, sec]) => { for (const k in __t.input) __t.input[k] = false; for (const k of keys) __t.input[k] = true; for (let i = 0; i < sec * 60; i++) __t.step(1 / 60); for (const k of keys) __t.input[k] = false; }, [keys, sec]);

// 車のモデル。街は読み込まずに確かめる
async function car() {
  const quiet = o => open({ viewport: { width: 600, height: 400 }, ...o });
  let p = await quiet({}); await p.waitForFunction(() => __t.rig.radius === .36, null, { timeout: 30000 });
  const r = await p.evaluate(() => {
    const { rig, car, V } = __t; car.updateMatrixWorld(true); let tris = 0; const lo = V(9, 9, 9), hi = V(-9, -9, -9), v = V();
    rig.body.traverse(o => { if (!o.isMesh) return; const a = o.geometry.attributes.position; tris += o.geometry.index.count / 3; for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); lo.min(v); hi.max(v); } });
    return { tris, lo: lo.toArray(), hi: hi.toArray(), n: rig.body.parent === car && car.children.filter(c => c.isGroup).length, wheels: rig.wheels.map(w => [w.front, ...w.pivot.position.toArray()]), halfL: rig.halfL, halfW: rig.halfW };
  });
  console.log('R35', r.tris, r.lo.map(x => x.toFixed(2)), r.hi.map(x => x.toFixed(2)));
  assert(r.n === 2, '箱の車と入れ替わる(車体と炎だけ)'); assert(r.tris < 150000, '軽い'); assert(Math.abs(r.lo[1]) < .03, 'タイヤが地面に着く');
  assert(Math.abs(r.hi[2] - r.halfL) < .05 && Math.abs(r.hi[0] - r.halfW) < .05, '当たり判定と車体の大きさが合う');
  assert(r.wheels.length === 4 && r.wheels.every(w => w[0] === w[3] > 0), '前輪は前にある'); await p.close();
  p = await quiet({ noCar: true }); await p.waitForTimeout(1500);
  assert.deepEqual(await p.evaluate(() => [__t.rig.radius, __t.rig.body.parent === __t.car]), [.42, true], '読めなければ箱の車のまま'); await p.close();
  errors.splice(0, errors.length, ...errors.filter(e => !/car\.bin/.test(e))); console.log('車 OK');
}
async function drive() {
  const p = await open({ viewport: { width: 1000, height: 620 } });
  assert.deepEqual(await p.evaluate(() => [__t.parsePlace('35.1, 136.9'), __t.parsePlace('https://www.google.com/maps/@35.17,136.9,17z'), __t.parsePlace('abc')]), [[35.1, 136.9], [35.17, 136.9], null]);
  await p.check('#mapN'); await p.fill('#place', '35.6595, 139.7005'); await p.click('#go'); assert.match(await p.textContent('#err'), /名古屋市の外/);
  await p.fill('#place', '35.17005, 136.90850'); await p.check('#photo'); const t = Date.now(); await p.click('#go'); await ready(p);
  console.log('栄 読み込み', ((Date.now() - t) / 1000).toFixed(1) + '秒', (p.bytes / 1e6).toFixed(0) + 'MB');
  await p.evaluate(() => __t.input.up = false); await p.waitForTimeout(800); await p.screenshot({ path: '.tmp/sakae.png' });
  await p.keyboard.down('w'); await p.waitForTimeout(1200); await p.keyboard.up('w'); assert((await state(p)).v > .5, 'キー入力で進む');
  await run(p, ['brake'], 4); assert(Math.abs((await state(p)).v) < .1, '止まる');
  const h0 = (await state(p)).h; await run(p, ['up', 'right'], 2); let s = await state(p); assert(s.h > h0 + .1 && s.g, '右へ曲がる');
  await p.keyboard.press('f'); await p.waitForTimeout(1500); await p.keyboard.down('s'); await p.waitForTimeout(2000); await p.keyboard.up('s'); const up = await p.evaluate(() => [__t.drive.fly, __t.drive.pos.y - __t.drive.floor]); assert(up[0] === 'air' && up[1] > 8, 'Fキーで飛ぶ'); await p.keyboard.down('Shift'); await p.keyboard.down('d'); await p.waitForTimeout(1500); await p.screenshot({ path: '.tmp/fly-sakae.png' }); await p.keyboard.up('Shift'); await p.keyboard.up('d');
  await p.keyboard.press('f'); await p.waitForFunction(() => !__t.drive.fly && __t.drive.grounded, null, { timeout: 60000 }); // Fキーで着陸。速いので、地図を読みながら実時間で降ろす
 
  await p.keyboard.press('r'); await run(p, [], 1);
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
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }); await p.check('#mapN');
  for (const i of [1, 2]) {
    const t = Date.now(); await p.tap(`#places button:nth-child(${i})`); await p.check('#photo'); await p.tap('#go'); await ready(p); await run(p, ['up'], 2);
    const r = await p.evaluate(() => { let n = 0; __t.tiles.forEachLoadedModel(s => s.traverse(o => { if (o.material?.map?.image.width > 1) n++; })); return { 最大画像: __big, 写真つき: n, 使用MB: Math.round(__t.tiles.lruCache.resourceTracker.getTotalBytes() / 1e6), v: __t.drive.speed }; });
    console.log('スマホ写真つき', i, r, ((Date.now() - t) / 1000).toFixed(1) + '秒'); await p.waitForTimeout(300); await p.screenshot({ path: `.tmp/ph${i}.png` });
    assert(r.最大画像 <= 2048 && r.写真つき > 0 && r.v > 1); await p.tap('#bPlace');
  }
  await p.tap('#go'); await p.reload(); assert(!await p.isChecked('#photo') && /オフにしました/.test(await p.textContent('#err')), '途中で落ちたら写真なしに戻る');
  await p.close();
}
// Googleの応答の模擬。渋谷の緯度経度の接平面に、幅広い地面と正面(北40m)の壁を作る。座標は地球中心
const D = Math.PI / 180, lat = 35.65952 * D, lon = 139.70056 * D, a = 6378137, e2 = 0.00669437999014;
const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon), N = a / Math.sqrt(1 - e2 * sl * sl), H = 70;
const C = [(N + H) * cl * co, (N + H) * cl * so, (N * (1 - e2) + H) * sl];
const E = [-so, co, 0], No = [-sl * co, -sl * so, cl], U = [cl * co, cl * so, sl];
const verts = [], idx = [];
const quad = (...p) => { const b = verts.length / 3; for (const [x, y, z] of p) { const w = [0, 1, 2].map(i => E[i] * x + No[i] * y + U[i] * z); verts.push(w[0], w[2], -w[1]); } idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
quad([-6000, -6000, 0], [6000, -6000, 0], [6000, 6000, 0], [-6000, 6000, 0]);
quad([-30, 40, 0], [30, 40, 0], [30, 40, 30], [-30, 40, 30]);
quad([-30, 40, 30], [30, 40, 30], [30, 60, 30], [-30, 60, 30]);
async function glb() {
  const draco3d = require('draco3d');
  const m = await draco3d.createEncoderModule({}), enc = new m.Encoder(), mb = new m.MeshBuilder(), mesh = new m.Mesh();
  mb.AddFacesToMesh(mesh, idx.length / 3, new Uint16Array(idx));
  const id = mb.AddFloatAttributeToMesh(mesh, m.POSITION, verts.length / 3, 3, new Float32Array(verts));
  enc.SetAttributeQuantization(m.POSITION, 20); enc.SetEncodingMethod(m.MESH_SEQUENTIAL_ENCODING);
  const out = new m.DracoInt8Array(), n = enc.EncodeMeshToDracoBuffer(mesh, out); assert(n > 0);
  let bin = Buffer.from(Int8Array.from({ length: n }, (_, i) => out.GetValue(i)).buffer); bin = Buffer.concat([bin, Buffer.alloc((4 - n % 4) % 4)]);
  const mn = [0, 1, 2].map(k => Math.min(...verts.filter((_, i) => i % 3 === k))), mx = [0, 1, 2].map(k => Math.max(...verts.filter((_, i) => i % 3 === k)));
  let j = JSON.stringify({ asset: { version: '2.0', copyright: 'Google;Test Data Co' }, extensionsUsed: ['KHR_draco_mesh_compression', 'KHR_materials_unlit'], extensionsRequired: ['KHR_draco_mesh_compression'], scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [C[0], C[2], -C[1]] }], materials: [{ extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [.5, .55, .5, 1] }, doubleSided: true }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: id } } } }] }],
    accessors: [{ componentType: 5126, count: verts.length / 3, type: 'VEC3', min: mn, max: mx }, { componentType: 5123, count: idx.length, type: 'SCALAR' }], bufferViews: [{ buffer: 0, byteLength: n }], buffers: [{ byteLength: bin.length }] });
  j = Buffer.from(j.padEnd(Math.ceil(j.length / 4) * 4)); const u = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x, i * 4)); return b; };
  return Buffer.concat([u(0x46546c67, 2, 28 + j.length + bin.length, j.length, 0x4e4f534a), j, u(bin.length, 0x004e4942), bin]);
}


// 本物の Google には1回もつながず、模擬の応答で確かめる
async function mock() {
  const tile = await glb(), cors = { 'access-control-allow-origin': '*' }; let roots = 0, mode = 'ok';
  const fail = { quota: [429, 'Quota exceeded for quota metric Root tileset requests and limit Root tileset requests per day', 'RATE_LIMIT_EXCEEDED'], ref: [403, 'Requests from referer null are blocked.', 'API_KEY_HTTP_REFERRER_BLOCKED'], bad: [400, 'API key not valid.', 'API_KEY_INVALID'] };
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await p.route('https://tile.googleapis.com/**', r => {
    const u = new URL(r.request().url()); if (!u.pathname.endsWith('root.json')) return r.fulfill({ headers: cors, contentType: 'model/gltf-binary', body: tile });
    roots++; if (mode === 'down') return r.abort();
    if (fail[mode]) { const [status, message, reason] = fail[mode]; return r.fulfill({ status, headers: cors, json: { error: { code: status, message, details: [{ reason }] } } }); }
    r.fulfill({ headers: cors, json: { asset: { version: '1.1' }, geometricError: 1e5, root: { boundingVolume: { sphere: [...C, 9000] }, geometricError: 0, refine: 'REPLACE', content: { uri: '/v1/3dtiles/x/tile.glb?session=SESS' } } } });
  });
  const go = async (place, want) => { await p.fill('#place', place); await p.tap('#go'); await p.waitForFunction(k => __t.mode === 'drive' && (k === 'google') === (__t.kind === 'google'), want, { timeout: WAIT }); return p.textContent('#noteText'); };
  return { p, go, get roots() { return roots; }, set roots(v) { roots = v; }, set mode(v) { mode = v; } };
}
const shibuya = '35.65952, 139.70056', sakae = '35.17005, 136.90850';
// 飛行と最高速度。平らな地面と壁だけの模擬の地図で確かめる
async function fly() {
  const G = await mock(), { p, go } = G; let s; await p.fill('#key', 'k'); await go(shibuya, 'google');
  const wheel = () => p.evaluate(() => { const w = __t.rig.wheels; return [__t.rig.radius, w[0].m.rotation.x, w[0].pivot.rotation.y, w[2].pivot.rotation.y]; });
  await p.waitForFunction(() => __t.rig.radius === .36); await p.evaluate(() => { __t.input.up = __t.input.left = true; }); await p.waitForTimeout(600); const w0 = await wheel(); await p.waitForTimeout(600); const w1 = await wheel();
  await p.evaluate(() => { __t.input.up = __t.input.left = false; }); assert(w1[1] > w0[1] + .5, '車輪が回る'); assert(w1[2] > .1 && w1[3] === 0, '前輪だけが左へ向く');
  // 最高速度: 変えるとすぐ効き、開き直しても残る
  await p.tap('#bTop'); const top = (id, v) => p.$eval(id, (r, v) => { r.value = v; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }, v);
  const speeds = () => p.evaluate(() => { const d = __t.drive, r = []; for (const [fly, boost] of [[null, 0], [null, 1], ['air', 0], ['air', 1]]) { Object.assign(d, { fly, heading: 0, speed: 0, throttle: 1, pitch: 0, pull: 0 }); __t.input.up = !fly; __t.input.boost = !!boost; let m = 0; for (let i = 0; i < 2400; i++) { d.pos.set(0, fly ? 200 : 70, 0); d.grounded = !fly; d.vy = 0; d.up.set(0, 1, 0); __t.step(1 / 60); m = Math.max(m, d.speed * 3.6); } r.push(Math.round(m)); } __t.input.up = __t.input.boost = false; d.fly = null; return r; });
  const reach = async (...want) => { const fast = await speeds(); console.log('最高速度 走行/ターボ/飛行/アフターバーナー', fast); want.forEach((v, i) => assert(fast[i] > v * .93 && fast[i] <= v + 1, '設定した最高速度まで出る')); };
  assert.equal(await p.textContent('#roadOut') + await p.textContent('#airOut'), '180 km/h(ターボ 340)1835 km/h(ターボ 2414)'); await reach(180, 340, 1835, 2414);
  await top('#roadTop', 9999); await top('#airTop', 9999); assert.match(await p.textContent('#roadOut') + await p.textContent('#airOut'), /ターボ 490\).*ターボ 3529\)/); await p.screenshot({ path: '.tmp/tune.png' });
  await reach(259, 490, 2683, 3529); assert.equal(await p.evaluate(() => localStorage['boxdrive.max.air']), '3529');
  { // 最高速度でも、地面を突き抜けず、高度の上限を守り、十分に減速してから着地する
    const r = await p.evaluate(() => { const d = __t.drive, fly = (o, keys, sec) => { Object.assign(d, { fly: 'air', heading: Math.PI, speed: 980, throttle: 1, pitch: 0, pull: 0, vy: 0, lift: 0, floor: 70, base: 70 }, o); for (const k of keys) __t.input[k] = true; let lo = 1e9, hi = 0, v = 0, t = 0; for (; t < sec * 60; t++) { d.pos.x = d.pos.z = -60; v = d.speed; __t.step(1 / 60); lo = Math.min(lo, d.pos.y); hi = Math.max(hi, d.pos.y); if (!d.fly) break; } for (const k of keys) __t.input[k] = false; return { 最低: lo, 最高: hi, 接地: v * 3.6, 秒: t / 60 }; };
      d.pos.y = 500; const dive = fly({ pitch: -1.1 }, ['up', 'boost'], 4); d.pos.y = 100; const climb = fly({}, ['down', 'boost'], 12); d.pos.y = 85; const land = fly({ fly: 'land', throttle: 0 }, [], 40); return { dive, climb, land, down: !d.fly }; });
    console.log('高速での飛行', r); assert(r.dive.最低 > 69.9, '急降下しても突き抜けない'); assert(r.climb.最高 - 70 > 1300 && r.climb.最高 - 70 < 1560, '高度の上限'); assert(r.down && r.land.接地 < 150, '減速してから着地する');
  }
  await top('#roadTop', 270); await top('#airTop', 421); await p.tap('#bTop');
  // 飛行: 浮く → 壁に当たる → 上を越える → 2km以上進む → 着陸。その間 Google の回数は増えない
  await p.tap('#bPlace'); await go(shibuya, 'google'); await p.evaluate(() => { __t.drive.heading = 0; }); await p.tap('#bFly');
  const level = (o = {}) => p.evaluate(o => { Object.assign(__t.drive, { throttle: 0, speed: 0, heading: 0, pitch: 0, pull: 0, vy: 0, lift: 0 }, o); }, o);
  await p.evaluate(() => { __t.drive.throttle = 0; }); await run(p, [], 3); s = await state(p); assert(s.y > 76 && s.y < 100, '浮き上がる ' + s.y); await p.waitForTimeout(1200);
  const fold = () => p.evaluate(() => __t.rig.wheels.map(w => +Math.abs(w.pivot.rotation.z * 180 / Math.PI).toFixed(1))); assert.deepEqual(await fold(), [90, 90, 90, 90], 'タイヤが90度倒れる');
  assert(await p.evaluate(() => { const y = __t.rig.wheels.map(w => w.pivot.position.y); return y.every(v => Math.abs(v - .355) < .01); }), 'タイヤの中心は動かず、車体の下にはみ出ない');
  { // 出力ボタンは押している間だけ変わり、離すと保つ
    await p.evaluate(() => { Element.prototype.setPointerCapture = () => {}; }); const thr = () => p.evaluate(() => __t.drive.throttle), hold = async (k, ms) => { const b = p.locator(`[data-k=${k}]`); await b.dispatchEvent('pointerdown', { pointerId: 1 }); await p.waitForTimeout(ms); await b.dispatchEvent('pointerup', { pointerId: 1 }); };
    await hold('more', 700); const a = await thr(); assert(a > .2, '出力が上がる'); await p.waitForTimeout(200); assert.equal(await thr(), a, '離しても保つ'); await hold('less', 300); assert(await thr() < a, '出力が下がる');
  }
  { // 下で機首上げ、上で機首下げ、離すと水平へ戻る
    const at = () => p.evaluate(() => [__t.drive.pitch, __t.drive.pos.y]), home = await p.evaluate(() => ({ ...__t.drive.pos })); await level({ heading: Math.PI, speed: 50, throttle: .6 });
    const q0 = await at(); await run(p, ['down'], 1.2); const q1 = await at(); assert(q1[0] > .6 && q1[1] > q0[1] + 10, '下ボタンで機首が上がる'); await run(p, [], 6); assert(Math.abs((await at())[0]) < .05, '水平に戻る');
    const q2 = await at(); await run(p, ['up'], 1); const q3 = await at(); assert(q3[0] < -.4 && q3[1] < q2[1] - 8, '上ボタンで機首が下がる');
    await level({ speed: 300 }); await p.evaluate(() => { __t.drive.pos.y = 130; __t.drive.pitch = -1.1; }); await run(p, ['up'], 3); assert((await at())[1] > 69.9, '急降下しても地面を突き抜けない');
    await p.evaluate(h => Object.assign(__t.drive.pos, h), home); await level({ throttle: 1 }); await run(p, [], 0);
  }
  const max = await p.evaluate(() => { let m = 0; for (let i = 0; i < 400; i++) { __t.step(1 / 60); m = Math.max(m, __t.drive.pos.z); } return m; });
  assert(max > 30 && max < 40, '飛んでいても壁は抜けない ' + max);
  const gap = () => p.evaluate(() => { const d = __t.drive; return __t.cast(__t.V(d.pos.x, d.pos.y + 1.2, d.pos.z), __t.V(0, 0, 1), 60)?.distance; });
  await p.evaluate(g => { const d = __t.drive; d.pos.z += g - .5; d.speed = 0; d.heading = 0; __t.toggleFly(); }, await gap()); await run(p, [], 20);
  assert(await p.evaluate(() => !__t.drive.fly) && await gap() > 2.35, '壁ぎわに降りても車体が埋まらない'); await p.evaluate(() => __t.toggleFly());
  await level(); await p.evaluate(() => { __t.drive.pos.y = 150; }); await p.evaluate(() => { __t.input.boost = true; }); await p.waitForTimeout(700); await p.screenshot({ path: '.tmp/fly.png' }); await p.evaluate(() => { __t.input.boost = false; }); await level({ throttle: 1 });
  await run(p, [], 5); s = await state(p); assert(s.z > 60 && s.y > 110, '建物の上を越える'); await run(p, ['boost'], 25); await p.waitForTimeout(500);
  assert(Math.hypot((await state(p)).x, (await state(p)).z) < 2000, '原点を置き直す'); await p.tap('#bFly'); await run(p, [], 20);
  s = await state(p); assert(s.g && await p.evaluate(() => !__t.drive.fly), '着陸する'); await p.waitForTimeout(1200); assert.deepEqual(await fold(), [0, 0, 0, 0], 'タイヤが元に戻る'); await run(p, ['up'], 2); assert((await state(p)).v > 5, '着陸後に走れる'); assert.equal(G.roots, 1, '飛んでも1カウントのまま');
  errors.splice(0, errors.length, ...errors.filter(e => !/tile\.googleapis/.test(e))); await p.close(); console.log('飛行 OK');
}
async function google() {
  const G = await mock(), { p, go } = G;
  assert(await p.isChecked('#mapG')); await p.screenshot({ path: '.tmp/g0.png' });
  assert.match(await go(sakae, 'nagoya'), /未設定/); assert.equal(G.roots, 0, 'キーがなければ Google につながない'); await p.screenshot({ path: '.tmp/g1.png' });
  for (const [m, re] of [['bad', /正しくありません/], ['ref', /ウェブサイトの制限/], ['down', /接続できません/]]) {
    G.mode = m; const n = G.roots; await p.tap('#bPlace'); await p.fill('#key', 'k'); assert.match(await go(sakae, 'nagoya'), re); assert.equal(G.roots, n + 1, '失敗しても再試行しない');
  }
  G.mode = 'ok'; G.roots = 0; await p.tap('#bPlace'); await go(shibuya, 'google');
  let s = await state(p); await run(p, [], 1); s = await state(p); assert(Math.abs(s.y - 70) < 1, '地面の上'); await run(p, ['up'], 2); assert((await state(p)).v > 5);
  await p.waitForTimeout(400); assert.match(await p.textContent('#creditG'), /Google Maps.*Test Data Co/); await p.screenshot({ path: '.tmp/g2.png' });
  await p.tap('#bPlace'); await go('35.6605, 139.7015', 'google'); await p.tap('#bPlace'); await go(shibuya, 'google'); assert.equal(G.roots, 1, '場所を変えても1カウントのまま');
  await p.tap('#bPlace'); assert.match(await p.textContent('#used'), /今日 4 \/ 25 回、今月 4/);
  await p.reload(); assert.equal(await p.inputValue('#key'), 'k'); assert.equal(G.roots, 1, 'ページを開いただけでは数えない');
  G.mode = 'quota'; assert.match(await go(shibuya, 'nagoya'), /今日の上限.*ごろに戻ります。\n名古屋駅から/s); assert.equal(G.roots, 2);
  await p.tap('#bPlace'); await go(shibuya, 'nagoya'); assert.equal(G.roots, 2, '上限に達した日は、もう Google につながない');
  await p.evaluate(() => { const u = JSON.parse(localStorage['boxdrive.google']); localStorage['boxdrive.google'] = JSON.stringify({ date: u.date, day: 0, month: 775 }); });
  await p.tap('#bPlace'); assert.match(await go(shibuya, 'nagoya'), /今月の上限/); assert.equal(G.roots, 2);
  errors.splice(0, errors.length, ...errors.filter(e => !/tile\.googleapis|GoogleRoot|fetchData/.test(e))); await p.close(); console.log('Google(模擬) OK');
}
async function places() {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await p.check('#mapN'); assert(!await p.isChecked('#photo'), 'スマホは軽い表示が初期値');
  const names = await p.$$eval('#places button:not([hidden])', v => v.map(b => b.textContent));
  for (const [i, n] of names.entries()) {
    const b0 = p.bytes, t = Date.now(); await p.tap(`#places button:nth-child(${i + 1})`); await p.tap('#go'); await ready(p); await run(p, [], 1);
    const r = await p.evaluate(() => { const d = __t.drive; return { ずれ: Math.round(Math.hypot(d.pos.x, d.pos.z)), 標高差: +(d.pos.y - __t.cast(__t.V(d.pos.x, 2000, d.pos.z), __t.V(0, -1, 0), 4000).point.y).toFixed(2), 建物: __t.tiles.visibleTiles.size }; });
    console.log(n, r, ((Date.now() - t) / 1000).toFixed(1) + '秒', ((p.bytes - b0) / 1e6).toFixed(0) + 'MB');
    assert(Math.abs(r.標高差) < .3 && r.建物 > 0, n + ': 道路の上にいる'); await p.waitForTimeout(300); await p.screenshot({ path: `.tmp/p${i}.png` }); await p.tap('#bPlace');
  }
  await p.close();
}
const all = { car, fly, drive, phone, google, places };
try { for (const k in all) if (!only || only === k) await all[k](); } finally { await b.close(); if (errors.length) console.log(errors.slice(0, 5)); }
assert.equal(errors.length, 0); console.log('OK');
