// デモの街と、Google の応答を模した Draco 圧縮タイルの両方で動作を確かめる
import { createRequire } from 'module'; import fs from 'fs'; import assert from 'assert/strict'; import path from 'path';
const require = createRequire(import.meta.url), draco3d = require('draco3d');
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_DIR)); }

// 緯度経度の接平面に、幅広い地面と正面(北40m)の壁を作る。座標は地球中心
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
const tile = await glb(), reqs = [];
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const open = async o => {
  const p = await b.newPage(o); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.route('https://www.gstatic.com/draco/**', r => { const f = r.request().url().split('/').pop(); r.fulfill({ headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join('node_modules/three/examples/jsm/libs/draco', f)) }); });
  await p.route('https://tile.googleapis.com/**', r => {
    const u = new URL(r.request().url()); reqs.push(u); const headers = { 'access-control-allow-origin': '*' };
    if (u.searchParams.get('key') === 'bad') return r.fulfill({ status: 400, headers, json: { error: { message: 'API key not valid. Please pass a valid API key.' } } });
    if (u.pathname.endsWith('root.json')) return r.fulfill({ headers, json: { asset: { version: '1.1' }, geometricError: 1e5, root: { boundingVolume: { sphere: [...C, 9000] }, geometricError: 0, refine: 'REPLACE', content: { uri: '/v1/3dtiles/x/tile.glb?session=SESS' } } } });
    r.fulfill({ headers, contentType: 'model/gltf-binary', body: tile });
  });
  await p.goto('file://' + path.resolve('.tmp/test.html')); return p;
};
const state = p => p.evaluate(() => ({ mode: __t.mode, ...JSON.parse(JSON.stringify({ x: __t.drive.pos.x, y: __t.drive.pos.y, z: __t.drive.pos.z, v: __t.drive.speed, h: __t.drive.heading, g: __t.drive.grounded })) }));
// 描画の遅い環境でも結果が変わらないよう、物理だけを指定秒数進める
const run = (p, keys, sec) => p.evaluate(([keys, sec]) => { for (const k in __t.input) __t.input[k] = false; for (const k of keys) __t.input[k] = true; let max = 0, air = 0; for (let i = 0; i < sec * 60; i++) { __t.step(1 / 60); max = Math.max(max, Math.abs(__t.drive.speed)); air += !__t.drive.grounded; } for (const k of keys) __t.input[k] = false; return { max, air }; }, [keys, sec]);
const shot = (p, n) => p.screenshot({ path: `.tmp/${n}.png` });

const p = await open({ viewport: { width: 1100, height: 680 } });
await p.waitForTimeout(500); await shot(p, 'start');
await p.click('#demo'); await p.waitForTimeout(600);
let s = await state(p); assert.equal(s.mode, 'drive');
await run(p, [], 1); let r = await run(p, ['up'], 5); s = await state(p);
console.log('demo 5s', s, r); assert(s.z > 40 && s.v > 20 && s.g); assert(r.air < 20, 'ほぼ接地');
const h0 = s.h; await run(p, ['right'], 1); s = await state(p); assert(s.h > h0 + .1, '右へ曲がる');
await shot(p, 'demo');
await run(p, ['brake'], 3); assert(Math.abs((await state(p)).v) < .1, '止まる');
await run(p, ['down'], 2); assert((await state(p)).v < -3, 'バック');
await p.keyboard.down('w'); await p.waitForTimeout(700); await p.keyboard.up('w'); assert((await state(p)).v > -5, 'キー入力');
r = await p.evaluate(() => { let worst = 9; __t.input.up = true; for (let i = 0; i < 7200; i++) { __t.input.left = i % 400 < 60; __t.input.right = i % 900 > 820; __t.step(1 / 60); const q = __t.drive.pos; const g = __t.cast(__t.V(q.x, 900, q.z), __t.V(0, -1, 0), 2000); if (g) worst = Math.min(worst, q.y - g.point.y); } return worst; });
console.log('2分走行で地面・建物に潜った最大深さ', r); assert(r > -1.5, '建物や地面に潜らない');

await p.click('#bPlace');
assert.deepEqual(await p.evaluate(() => [__t.parsePlace('35.1, 139.2'), __t.parsePlace('https://www.google.com/maps/@35.6,139.7,17z'), __t.parsePlace('abc'), __t.parsePlace('95, 0')]), [[35.1, 139.2], [35.6, 139.7], null, null]);
await p.fill('#key', 'bad'); await p.click('#go'); await p.waitForSelector('#err:not([hidden])');
assert.match(await p.textContent('#err'), /APIキーが正しくありません/);
const before = errors.length; errors.length = 0; console.log('errors before', before);
reqs.length = 0; await p.fill('#key', 'good'); await p.fill('#place', '35.65952, 139.70056'); await p.click('#go');
await p.waitForFunction(() => __t.mode === 'drive', null, { timeout: 40000 });
assert(reqs.some(u => u.searchParams.get('session') === 'SESS' && u.searchParams.get('key') === 'good'));
assert.equal(reqs.filter(u => u.pathname.endsWith('root.json')).length, 1, '課金対象の呼び出しは1回');
await run(p, [], 1); s = await state(p); console.log('google', s); assert(Math.abs(s.y - 70) < 1);
await p.waitForTimeout(500); await shot(p, 'google'); assert.match(await p.textContent('#attr'), /Test Data Co/);
await p.evaluate(() => { __t.drive.pos.x = 0; __t.drive.pos.z = 0; __t.drive.heading = 0; __t.drive.speed = 0; });
r = await run(p, ['up'], 6); s = await state(p); console.log('wall', s, r); assert(s.z < 38.5 && r.max > 15, '壁で止まる');
// 原点の置き直しで、緯度経度が飛ばない
r = await p.evaluate(() => { const d = __t.drive; d.pos.set(-1500, 70, 1500); const A = { ...__t.locate() }; __t.rebase(); const B = { ...__t.locate() }; return { d: Math.hypot(A.lat - B.lat, A.lon - B.lon) * 6.4e6, x: d.pos.x, east: A.lon * 180 / Math.PI }; });
console.log('rebase', r); assert(r.d < .1 && Math.abs(r.x) < .1 && r.east > 139.70056);
await p.close();
const m = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
await shot(m, 'm1'); await m.tap('#demo'); await m.waitForTimeout(500); await shot(m, 'm2');
await b.close(); console.log('errors', errors); assert.equal(errors.length, 0); console.log('OK');
