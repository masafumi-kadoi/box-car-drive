import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { TilesRenderer, WGS84_ELLIPSOID, OBJECT_FRAME } from '3d-tiles-renderer';
import { GLTFExtensionsPlugin, LoadRegionPlugin, BaseRegion } from '3d-tiles-renderer/plugins';
import { FAILED } from '3d-tiles-renderer/core';
import { GoogleCloudAuthPlugin } from '3d-tiles-renderer/core/plugins';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { store } from './store.js';
import { Terrain } from './terrain.js';
import { boxCar, loadCar, poseRig, makeFlames } from './car.js';
import { GoogleRoot, usage } from './google.js';
import WARDS from './wards.json';

const $ = id => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp, ease = (k, dt) => 1 - Math.exp(-k * dt);

// ---------- 描画 ----------
const PHONE = matchMedia('(pointer:coarse)').matches; // スマホ・タブレットはメモリを控えめに使う
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.prepend(renderer.domElement);
const SKY = 0xa9c9e4;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 900, 2600);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 6, -2); scene.add(sun);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 60000);
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  tiles?.setResolutionFromRenderer(camera, renderer);
}

// ---------- 車(形は car.js) ----------
const PUB = 'https://masafumi-kadoi.github.io/box-car-drive/'; // 公開ページ
const car = new THREE.Group(); car.visible = false; scene.add(car);
let rig = boxCar(); car.add(rig.body);
// R35 が届くまで、または読めなかった時は、箱の車のまま走る
loadCar((location.protocol === 'file:' ? PUB : '') + 'car.bin', renderer)
  .then(r => { car.remove(rig.body); rig = r; car.add(rig.body); })
  .catch(e => console.warn('R35 を読み込めないため、箱の車で走ります', e));
const shade = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 5).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .3, depthWrite: false }));
scene.add(shade);

// ---------- 当たり判定(タイルごとに最初に必要になった時だけBVHを作る) ----------
function lazyRaycast(raycaster, hits) {
  if (!this.geometry.boundsTree) this.geometry.boundsTree = new MeshBVH(this.geometry);
  acceleratedRaycast.call(this, raycaster, hits);
}
const prepare = root => root.traverse(o => { if (o.isMesh) o.raycast = lazyRaycast; });
const ray = new THREE.Raycaster(); ray.firstHitOnly = true;
const nrm = new THREE.Matrix3();
const world = []; // 当たり判定の対象(建物と足元の地面)
function cast(origin, dir, far) {
  ray.set(origin, dir); ray.near = 0; ray.far = far;
  const h = ray.intersectObjects(world, true)[0];
  if (!h) return null;
  const normal = h.face.normal.clone().applyMatrix3(nrm.getNormalMatrix(h.object.matrixWorld)).normalize();
  return { point: h.point, distance: h.distance, normal, ground: !!h.object.userData.ground };
}
const DOWN = V(0, -1, 0);
const groundAt = (x, z, fromY, far) => cast(V(x, fromY, z), DOWN, far);

// ---------- 名古屋の街 ----------
// 建物: 国土交通省 PLATEAU の3D都市モデル。全16区を1つにまとめ、車の近くだけ細かく読む
const ROOT = 'https://app.invalid/nagoya.json';
class Nagoya {
  constructor(photo) { this.photo = photo; }
  async fetchData(url, options) {
    if (url !== ROOT) return fetch(url, options);
    const r = Object.values(WARDS).map(w => w.region), pick = (i, f) => f(...r.map(v => v[i]));
    const region = [pick(0, Math.min), pick(1, Math.min), pick(2, Math.max), pick(3, Math.max), pick(4, Math.min), pick(5, Math.max)];
    return { asset: { version: '1.1' }, geometricError: 1e5, root: { boundingVolume: { region }, geometricError: 1e5, refine: 'ADD',
      children: Object.values(WARDS).map(w => ({ boundingVolume: { region: w.region }, geometricError: 1e4, refine: 'REPLACE', content: { uri: this.photo && w.lod2 || w.lod1 } })) } };
  }
}
// 壁の写真は1枚で最大8192四方あり、展開すると約270MBになってスマホが落ちる。
// 2048を超えるものは展開せず、縮小済みの写真(make_textures.py で作成)を代わりに読む
const TEX = PUB + 'tex/';
function textureKey(b) { // make_textures.py の key と同じ計算
  let h = 2166136261; const step = Math.max(1, b.length >> 10);
  for (let i = 0; i < b.length; i += step) h = Math.imul(h ^ b[i], 16777619);
  return `${b.length}-${(h >>> 0).toString(16).padStart(8, '0')}`;
}
function webpSize(b) {
  const v = new DataView(b.buffer, b.byteOffset), kind = v.getUint8(15); // 'VP8 ' / 'VP8L' / 'VP8X' の最後の1文字
  if (kind === 88) return Math.max(v.getUint32(24, true) & 0xffffff, v.getUint32(26, true) >>> 8) + 1;
  if (kind === 76) { const q = v.getUint32(21, true); return Math.max(q & 16383, q >> 14 & 16383) + 1; }
  return Math.max(v.getUint16(26, true) & 16383, v.getUint16(28, true) & 16383);
}
const wallPhoto = parser => ({
  name: 'EXT_texture_webp', // 標準の読み込み処理と置き換える
  async loadTexture(i) {
    const { json } = parser, source = json.textures[i].extensions?.EXT_texture_webp?.source;
    if (source === undefined) return parser.loadTextureImage(i, json.textures[i].source, parser.textureLoader);
    const bytes = new Uint8Array(await parser.getDependency('bufferView', json.images[source].bufferView));
    let blob = new Blob([bytes], { type: 'image/webp' });
    if (webpSize(bytes) > 2048) blob = await fetch(TEX + textureKey(bytes) + '.webp').then(r => r.ok ? r.blob() : null, () => null);
    const opt = { colorSpaceConversion: 'none' }, big = Math.min(webpSize(bytes), 2048);
    if (PHONE && big > 1024) Object.assign(opt, { resizeWidth: 1024, resizeHeight: 1024, resizeQuality: 'medium' }); // 壁の写真は正方形
    const t = new THREE.Texture(blob ? await createImageBitmap(blob, opt) : new ImageData(new Uint8ClampedArray([205, 200, 190, 255]), 1, 1));
    t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
    parser.associations.set(t, { textures: i });
    return t;
  },
});
const isLeaf = t => !t.children.length && !/\.json$/.test(t.content?.uri || '');
class Area extends BaseRegion {
  constructor(radius, full) { super({ mask: true }); this.sphere = new THREE.Sphere(V(), radius); this.full = full; this.on = true; }
  // 末端のタイル(全部の建物が入った重いもの)は、近くの範囲に入った時だけ対象にする
  intersectsTile(volume, tile) { return this.on && (this.full || !isLeaf(tile)) && volume.intersectsSphere(this.sphere); }
  calculateDistance(volume) { return volume.distanceToPoint(this.sphere.center); }
  // 遠くは大きな建物だけの粗いタイルで止め、近くは全部の建物まで読む
  calculateError(tile) { return this.full || !tile.children.length || tile.children.some(c => c.children?.length) || tile.internal.hasUnrenderableContent ? 1e5 : 0; }
}
const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
const nearArea = new Area(350, true), farArea = new Area(PHONE ? 1500 : 2500, false);
const frame4 = new THREE.Matrix4();
const terrain = new Terrain(WGS84_ELLIPSOID, renderer.capabilities.getMaxAnisotropy());
scene.add(terrain.group);
let tiles = null, load = null;

// 壁の色を建物ごとに少し変える
const TONES = [0xe2ded6, 0xcfd3d6, 0xd8cbbb, 0xbcc3c9, 0xe9e6df, 0xc9bfb4].map(c => new THREE.Color(c));
function dress(root) {
  prepare(root);
  root.traverse(o => {
    if (!o.isMesh) return;
    const map = o.material.map, id = o.geometry.attributes._batchid, n = o.geometry.attributes.position.count;
    o.material.dispose();
    if (map) { o.material = new THREE.MeshBasicMaterial({ map }); return; }
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) TONES[id ? id.getX(i) * 7 % TONES.length : 0].toArray(col, i * 3);
    o.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    o.material = new THREE.MeshLambertMaterial({ vertexColors: true });
  });
}
// kind: 'google' | 'photo'(名古屋市データ、写真つき) | 'plain'(名古屋市データ、写真なし)
let kind = null, openedAt = 0;
const SESSION = 2.9 * 3600e3; // Googleの1回分で使える時間(公式は3時間)
// 同じ地図をもう開いていれば使い回す。Googleは root.json の取得1回が課金の1カウントなので、場所を変えるだけでは取り直さない
const reusable = k => tiles && kind === k && (k !== 'google' || Date.now() - openedAt < SESSION);
function openTiles(next, key) {
  if (reusable(next)) return;
  if (tiles) { scene.remove(tiles.group); tiles.dispose(); }
  kind = next; openedAt = Date.now();
  const google = kind === 'google', photo = kind === 'photo';
  nearArea.sphere.radius = photo && !PHONE ? 350 : 200;
  const t = tiles = new TilesRenderer(google ? GoogleRoot.URL : ROOT);
  t.registerPlugin(google ? new GoogleRoot(new GoogleCloudAuthPlugin({ apiToken: key })) : new Nagoya(photo));
  t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco, autoDispose: false, plugins: google ? [] : [wallPhoto] }));
  if (!google) { t.registerPlugin(new LoadRegionPlugin({ regions: [farArea, nearArea] })); t.loadSiblings = false; }
  t.accelerateRaycast = false; // 外接箱が不正確なタイルがあるため、メッシュを直接調べる
  if (google) t.errorTarget = PHONE ? 24 : 14;
  t.lruCache.maxBytesSize = (PHONE ? .35 : photo ? 1.2 : google ? .8 : .6) * 2 ** 30; t.lruCache.minBytesSize = t.lruCache.maxBytesSize * .75;
  t.setCamera(camera); t.setResolutionFromRenderer(camera, renderer);
  t.addEventListener('load-model', e => google ? prepare(e.scene) : dress(e.scene));
  t.addEventListener('dispose-model', e => e.scene.traverse(o => { if (o.geometry) o.geometry.boundsTree = null; }));
  t.addEventListener('load-error', e => {
    if (!google || t !== tiles) return;
    if (!e.tile) fallback(e.error.message); // 自動で再試行はしない(回数を使わないため)
    else if (Date.now() - openedAt > SESSION) note('Googleの地図は1回で3時間までです。「場所を変える」から走り直すと、もう1回分を使います。');
  });
  if (PHONE) { t.downloadQueue.maxJobs = 6; t.parseQueue.maxJobs = google ? 2 : 1; }
  scene.add(t.group); world.length = 0; world.push(t.group);
  if (!google) world.push(terrain.near); else terrain.clear(); // Googleの地図に他の地図を重ねない
  terrain.group.visible = !google;
  scene.fog.near = google ? 1500 : 900; scene.fog.far = google ? 9000 : 2600;
  $('creditG').hidden = !google; $('creditN').hidden = google;
}
// 指定した緯度経度(ラジアン)を、画面の世界の原点にする。上 = +Y、北 = +Z
function setOrigin(lat, lon) {
  const g = tiles.group;
  WGS84_ELLIPSOID.getObjectFrame(lat, lon, 0, 0, 0, 0, frame4, OBJECT_FRAME);
  frame4.invert().decompose(g.position, g.quaternion, g.scale); g.updateMatrixWorld(true);
  terrain.group.matrix.copy(g.matrixWorld); terrain.group.updateMatrixWorld(true);
}
function open(lat, lon, next, play, key) {
  const heading = drive.heading;
  drive = newDrive(); drive.heading = heading; car.visible = false;
  nearArea.on = play; // 最初の画面の背景は、通信量を抑えるため大きな建物だけ
  openTiles(next, key); setOrigin(lat * DEG, lon * DEG);
  load = { lat: lat * DEG, lon: lon * DEG, t: 0, quiet: 0, stage: 0, ground: null, play };
  mode = 'loading';
  camera.up.set(0, 0, 1); camera.position.set(0, kind === 'google' ? 9500 : 800, 0); camera.lookAt(0, 0, 0);
  if (play) say(kind === 'google' ? 'Googleの3D地図を読み込んでいます…' : '名古屋の街を読み込んでいます…');
}
// Googleの地図が使えない時は、理由を出して名古屋市データ版で走る
function fallback(reason) {
  const at = load && [load.lat / DEG, load.lon / DEG], here = at && inCity(at);
  startNagoya(here ? at : PLACES['名古屋駅'], `${reason}\n${here ? '' : '名古屋駅から、'}名古屋市データ版で走ります。`);
}
function startNagoya(at, text) {
  const photo = $('photo').checked;
  store.set('boxdrive.loading', photo ? '1' : null);
  showPanel(false); note(text); open(...at, photo ? 'photo' : 'plain', true);
}
// 車の近くの建物がすべて届いたか
function nearLoaded() {
  const done = t => {
    const volume = t.engineData?.boundingVolume;
    if (!volume) return false;
    if (!nearArea.intersectsTile(volume, t) || t.internal.loadingState === FAILED) return true;
    return isLeaf(t) ? tiles.activeTiles.has(t) : t.children.length > 0 && t.children.every(done);
  };
  return !!tiles.root && done(tiles.root);
}
// Google: 上空から段階的に近づき、地面の高さが分かったら車を置く
const ALT = [1500, 300, 90];
function loadGoogle(dt) {
  const s = tiles.stats, busy = !tiles.root || s.downloading + s.parsing + s.queued > 0;
  load.t += dt; load.quiet = busy ? 0 : load.quiet + dt;
  if (load.t > 40 && load.ground === null) return fallback('Googleの地図データが届きませんでした。');
  if (load.quiet < .5 && !(load.t > 10 && load.ground !== null)) return;
  const g = groundAt(0, 0, 9400, 12000);
  if (!g) return;
  load.ground = g.point.y;
  if (load.stage < ALT.length) { camera.position.set(0, load.ground + ALT[load.stage++], 0); load.t = load.quiet = 0; }
  else if (spawn(0, 0)) faceOpen();
}
function updateLoading(dt) {
  if (kind === 'google') return loadGoogle(dt);
  load.t += dt; load.quiet += dt; // quiet = 前回の確認からの秒数
  terrain.update(load.lat, load.lon, prepare);
  const ready = terrain.ready(load.lat, load.lon);
  if (!ready && load.t > 40) { mode = 'idle'; store.set('boxdrive.loading', null); showPanel(true); return warn('地図データが届きません。通信環境を確認して、もう一度試してください。', $('place')); }
  // 通信が遅い時は、建物が全部そろう前でも25秒で走り始める
  if (!ready || load.quiet < .25) return;
  load.quiet = 0;
  if (load.t > 25 || nearLoaded()) {
    if (!spawn(0, 0)) return;
    faceOpen(); if (load.play) store.set('boxdrive.loading', null);
    if (!load.play) { mode = 'idle'; car.visible = false; }
  }
}
function faceOpen() { // いちばん見通しのよい方を向く
  let best = -1;
  const o = drive.pos.clone().addScaledVector(UP, 1.2);
  for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18, ahead = cast(o, fwdOf(a), 200)?.distance ?? 200, back = cast(o, fwdOf(a + Math.PI), 12)?.distance ?? 12;
    if (ahead + back * 8 > best) { best = ahead + back * 8; drive.heading = a; }
  }
  car.quaternion.setFromAxisAngle(UP, -drive.heading);
}
// 名古屋市データ: 建物の上や中を避けて、空が見える地面のうち近い所。Google: 建物と地面の区別がないので、周囲でいちばん低い面
function spawn(cx, cz) {
  let best = null;
  if (kind === 'google') for (const r of [0, 6, 12]) for (let i = 0; i < (r ? 8 : 1); i++) {
    const a = i * Math.PI / 4, h = groundAt(cx + r * Math.cos(a), cz + r * Math.sin(a), 9400, 12000);
    if (h && h.normal.y > .7 && (!best || h.point.y < best.y - 1.5)) best = h.point;
  } else for (let r = 0; r <= 120 && !best; r += 6) for (let i = 0, n = r ? 12 : 1; i < n && !best; i++) {
    const a = i / n * Math.PI * 2, x = cx + r * Math.cos(a), z = cz + r * Math.sin(a);
    const h = [[0, 0], [4, 4], [4, -4], [-4, 4], [-4, -4]].map(([p, q]) => groundAt(x + p, z + q, 2000, 4000));
    if (h.every(v => v?.ground)) best = h[0].point;
  }
  best ??= cast(V(cx, 9400, cz), DOWN, 12000)?.point;
  if (!best) return false;
  const heading = drive.heading;
  drive = newDrive(); drive.heading = heading; drive.pos.copy(best); drive.pos.y += .5;
  mode = 'drive'; car.visible = true; car.quaternion.setFromAxisAngle(UP, -heading);
  camera.up.copy(UP); snapCam = true; say('');
  if (!$('note').hidden) noteTimer = setTimeout(note, 12000);
  return true;
}

// ---------- 運転 ----------
const newDrive = () => ({ pos: V(), heading: 0, speed: 0, vy: 0, steer: 0, up: V(0, 1, 0), grounded: false,
  fly: null, lift: 0, floor: 0, base: 0, bank: 0, pitch: 0, pull: 0, throttle: 0 }); // fly: null = 走行、'air' = 飛行、'land' = 着陸中
let drive = newDrive(), mode = 'idle';
const input = {};
// 最高速度(km/h)。画面の「速度」で、ターボ(アフターバーナー)中の最高速度 limit を変える。通常の最高速度 normal は同じ割合で変わる
// 高くした時は加速も同じ割合で強くして、届くまでの時間を変えない
const RANGE = { road: { min: 110, max: 490, step: 10, turbo: 340, normal: 180 }, air: { min: 200, max: 3529, step: 1, turbo: 2414, normal: 1835 } }, limit = {};
for (const k in RANGE) { const r = RANGE[k]; limit[k] = clamp(+store.get('boxdrive.max.' + k) || r.turbo, r.min, r.max); }
const normal = k => limit[k] * RANGE[k].normal / RANGE[k].turbo;
const fwdOf = h => V(-Math.sin(h), 0, Math.cos(h));

// 壁に当たったら、正面なら跳ね返り、斜めなら沿って進む。dir は進む向き、sgn は前進か後退か
function hitWalls(d, side, dir, sgn, move, travel, dt) {
  for (const s of [-1, 0, 1]) {
    const o = d.pos.clone().addScaledVector(side, s * rig.halfW).addScaledVector(d.up, 1.2);
    const h = cast(o, dir, rig.halfL + move + .1);
    if (!h || Math.abs(h.normal.y) > .6) continue;
    const n = V(h.normal.x, 0, h.normal.z).normalize(); if (n.dot(dir) > 0) n.negate();
    const into = -n.dot(dir); // 1 = 正面衝突
    if (into > .6) { d.speed *= -.25; travel.set(0, 0, 0); }
    else {
      travel.addScaledVector(n, -Math.min(0, travel.dot(n)) + .03); d.speed *= 1 - into * 2 * dt;
      const t = V(dir.x, 0, dir.z).addScaledVector(n, into).multiplyScalar(sgn);
      d.heading += Math.sin(Math.atan2(-t.x, t.z) - d.heading) * ease(6, dt);
    }
    // 押し込まれていたら壁の外へ戻す
    if (h.distance < rig.halfL) travel.addScaledVector(n, Math.min(.15, rig.halfL - h.distance));
    break;
  }
}

// ---------- 飛行 ----------
// 地図は走行と同じものを使い続ける。Googleの回数(root.json の取得)は飛んでも増えない
// 操作は飛行機ゲーム式: 下で機首を上げ、上で下げる。左右で傾けて曲がる。出力は離しても保つ
function toggleFly() {
  const d = drive; if (mode !== 'drive') return;
  if (d.fly === 'air') { d.fly = 'land'; d.throttle = 0; return; }
  if (!d.fly) { d.lift = 1.6; d.floor = d.base = d.pos.y; d.pitch = d.bank = 0; } // まず真上へ浮く
  d.throttle = clamp(Math.max(112, d.speed * 3.6) / normal('air'), 0, 1); // 街なかで急に飛び出さないよう、ゆっくり始める
  d.fly = 'air';
}
// 着陸中、車体が壁に埋まらない所まで横へよける量
function awayFromWalls(d, k) {
  const push = V(), o = d.pos.clone().addScaledVector(UP, 1.2);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, dir = fwdOf(d.heading + a), h = cast(o, dir, 4);
    const need = Math.min(rig.halfL / Math.max(.01, Math.abs(Math.cos(a))), rig.halfW / Math.max(.01, Math.abs(Math.sin(a)))) + .3;
    if (h && Math.abs(h.normal.y) < .6 && h.distance < need) push.addScaledVector(dir, (h.distance - need) * k);
  }
  return push;
}
const CLIMB = 65 * DEG; // 機首の角度の限界
function flyStep(d, dt) {
  const landing = d.fly === 'land', power = Math.max(1, normal('air') / 320), ceiling = kind === 'google' ? 1500 : 600, burner = input.boost && !landing;
  const pull = landing ? 0 : (input.down ? 1 : 0) - (input.up ? 1 : 0);
  if (!landing) d.throttle = clamp(d.throttle + ((input.more ? 1 : 0) - (input.less ? 1 : 0)) * .6 * dt, 0, 1);
  // 出力に見合う速さへ近づく。上りでは少し遅く、下りでは少し速くなる
  const want = (burner ? limit.air : normal('air') * d.throttle) / 3.6 * (input.brake ? .3 : 1);
  d.speed += clamp((want - d.speed) * 1.5, (landing ? -22 : input.brake ? -45 : -15) * power, (burner ? 48 : 24) * power) * dt;
  if (!landing && d.speed > 5) d.speed -= 9.8 * Math.sin(d.pitch) * .5 * dt;

  // 機首は押している間だけ動き、離すとゆっくり水平に戻る
  d.pull += (pull - d.pull) * ease(6, dt);
  d.pitch = clamp(d.pitch + d.pull * 60 * DEG * dt, -CLIMB, CLIMB);
  if (!pull) d.pitch *= 1 - ease(landing ? 3 : .9, dt);
  d.steer += (((input.right ? 1 : 0) - (input.left ? 1 : 0)) - d.steer) * ease(5, dt);
  const fast = Math.min(1, Math.abs(d.speed) / 50);
  d.bank += (d.steer * (.15 + .85 * fast) - d.bank) * ease(4, dt);
  d.heading += d.steer * Math.max(.3, 1.1 / (1 + Math.abs(d.speed) / 90)) * (1 + .5 * Math.max(0, d.pull)) * dt; // 傾けて機首を上げると、急に曲がる

  // 高さの基準はなめらかに追う。真下の屋上や段差で、機体が上下しないようにする
  d.base += (d.floor - d.base) * ease(.8, dt);
  const height = d.pos.y - d.floor;
  d.lift = landing ? 0 : Math.max(0, d.lift - dt);
  let vy = landing ? -clamp(height * .7, 1.5, 35) * clamp(60 / Math.abs(d.speed), 0, 1) ** 2 : Math.sin(d.pitch) * Math.max(15, Math.abs(d.speed)) + (d.lift ? 11 : 0);
  if (vy > 0) vy *= clamp((ceiling - (d.pos.y - d.base)) / Math.max(60, d.speed * .6), 0, 1);
  else if (!landing) vy = Math.max(vy, -Math.max(0, height - 1.5) * 2.5); // 地面の近くでは、ふわりと止まる
  d.vy += (vy - d.vy) * ease(landing ? 3 : 5, dt);
  d.up.lerp(UP, ease(6, dt)).normalize(); d.grounded = false;

  const fwd = fwdOf(d.heading), side = V(fwd.z, 0, -fwd.x), sgn = Math.sign(d.speed), ground = d.speed * (landing ? 1 : Math.cos(d.pitch)) * dt, travel = fwd.clone().multiplyScalar(ground);
  if (sgn) hitWalls(d, side, fwd.clone().multiplyScalar(sgn), sgn, Math.abs(ground), travel, dt);
  if (landing) travel.add(awayFromWalls(d, ease(6, dt)));
  d.pos.add(travel);
  if (d.vy > 0 && cast(d.pos.clone().addScaledVector(UP, 1.2), UP, 1 + d.vy * dt)) d.vy = 0; // 橋などの下
  const from = d.pos.y + 2; d.pos.y += d.vy * dt;
  // 真下の面。動く前の高さから調べ、急降下でも突き抜けない。地図の読み込みが追いつかない所では、前の高さのままにする
  const below = groundAt(d.pos.x, d.pos.z, Math.max(from, d.pos.y + 2), 3000) ?? groundAt(d.pos.x, d.pos.z, d.pos.y + 300, 300);
  if (below) d.floor = below.point.y;
  else if (landing) { d.pos.y = from - 2; d.vy = 0; return; } // 地面が届くまで、降りずに待つ
  if (landing && d.pos.y - d.floor < .7) { d.fly = null; d.vy = Math.max(d.vy, -2); d.bank = d.pitch = d.pull = 0; }
  else if (d.pos.y < d.floor + .6) { d.pos.y = Math.max(d.floor + .1, d.pos.y + (d.floor + .6 - d.pos.y) * ease(8, dt)); d.vy = Math.max(0, d.vy); d.pitch = Math.max(0, d.pitch); }
}

function step(dt) {
  if (drive.fly) return flyStep(drive, dt);
  const d = drive, top = (input.boost ? limit.road : normal('road')) / 3.6, power = Math.max(1, normal('road') / 144);
  const gas = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  if (d.grounded) {
    if (gas > 0) d.speed += (d.speed < 0 ? 22 : 11 * power * Math.max(0, 1 - d.speed / top)) * dt * (input.boost ? 1.8 : 1);
    if (gas < 0) d.speed = Math.max(-10, d.speed - (d.speed > 0 ? 22 : 6) * dt);
    const drag = (input.brake ? 30 : gas ? 0 : 3) + (d.speed > top ? 8 : 0);
    d.speed -= Math.sign(d.speed) * Math.min(Math.abs(d.speed), drag * dt);
  }
  d.steer += (((input.right ? 1 : 0) - (input.left ? 1 : 0)) - d.steer) * ease(7, dt);
  // 速いほどハンドルを鈍くする
  const grip = .55 / (1 + Math.abs(d.speed) / 14);
  d.heading += d.speed * Math.tan(d.steer * grip) / 2.7 * dt * (d.grounded ? 1 : .3);

  // 進行方向の斜面に沿って壁を調べる
  let fwd = fwdOf(d.heading), side = V(fwd.z, 0, -fwd.x);
  const along = fwd.clone().addScaledVector(d.up, -fwd.dot(d.up)).normalize();
  const sgn = Math.sign(d.speed), move = Math.abs(d.speed) * dt;
  let travel = along.clone().multiplyScalar(d.speed * dt); travel.y = 0;
  if (sgn) hitWalls(d, side, along.clone().multiplyScalar(sgn), sgn, move, travel, dt);
  d.pos.add(travel);

  // 四隅の地面の高さから、車の高さと傾きを決める
  fwd = fwdOf(d.heading); side = V(fwd.z, 0, -fwd.x);
  const hits = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([f, s]) => {
    const x = d.pos.x + fwd.x * f * 1.35 + side.x * s * .8, z = d.pos.z + fwd.z * f * 1.35 + side.z * s * .8;
    return groundAt(x, z, d.pos.y + 2, 400)?.point ?? null;
  });
  const ok = hits.filter(Boolean);
  if (!ok.length) {
    // 地図の精細度が変わって地面の下に入った時は、上の面へ戻す
    const h = groundAt(d.pos.x, d.pos.z, d.pos.y + 300, 700);
    if (h) d.pos.y = h.point.y;
    d.vy = 0; d.grounded = !!h; return;
  }
  const y = ok.reduce((a, p) => a + p.y, 0) / ok.length;
  d.vy -= 9.8 * dt;
  const next = d.pos.y + d.vy * dt;
  if (next <= y + (d.grounded && d.speed < 25 ? .25 : .03)) {
    const before = d.pos.y;
    d.pos.y += (y - d.pos.y) * (y > d.pos.y ? ease(18, dt) : ease(26, dt));
    if (d.pos.y < y - .6) d.pos.y = y - .6;
    d.vy = clamp((d.pos.y - before) / dt, -6, 6); d.grounded = true;
    if (ok.length === 4) {
      const a = hits[0].clone().add(hits[1]).sub(hits[2]).sub(hits[3]), b = hits[0].clone().add(hits[2]).sub(hits[1]).sub(hits[3]);
      const n = a.cross(b).normalize(); if (n.y < 0) n.negate();
      if (n.y > .5) d.up.lerp(n, ease(9, dt)).normalize();
    }
    d.speed -= clamp(along.y, -.5, .5) * 9.8 * dt * .6 * (Math.abs(d.speed) > .5 || gas ? 1 : 0);
  } else { d.pos.y = next; d.grounded = false; d.up.lerp(UP, ease(1, dt)).normalize(); }
}

const mBasis = new THREE.Matrix4(), qTarget = new THREE.Quaternion();
const qTilt = new THREE.Quaternion(), tilt = new THREE.Euler();
const { group: jets, set: flame } = makeFlames(); car.add(jets);
let burn = 0; // アフターバーナー(走行中はターボ)の炎の強さ
let spin = 0, wings = 0; // wings: タイヤの変形の進み具合(1 = 飛ぶ形)
function poseCar(dt) {
  const d = drive, f = fwdOf(d.heading), x = d.up.clone().cross(f).normalize(), z = x.clone().cross(d.up);
  qTarget.setFromRotationMatrix(mBasis.makeBasis(x, d.up, z));
  qTarget.multiply(qTilt.setFromEuler(tilt.set(-d.pitch, 0, d.bank)));
  car.quaternion.slerp(qTarget, ease(25, dt)); car.position.copy(d.pos);
  const height = d.fly ? Math.max(0, d.pos.y - d.floor) : 0;
  const open = d.fly === 'air' || d.fly === 'land' && height > 6 ? 1 : 0;
  wings += clamp(open - wings, -dt / .7, dt / .7);
  if (!d.fly) spin += d.speed * dt / rig.radius;
  poseRig(rig, wings, spin, d.steer);
  burn += ((input.boost && (d.fly === 'air' || !d.fly && input.up) ? 1 : 0) - burn) * ease(10, dt); flame(burn);
  // 影は真下の面に落とす。飛んでいる時の高さの目安になる
  if (d.fly) { shade.position.set(d.pos.x, d.floor + .15, d.pos.z); shade.quaternion.setFromAxisAngle(UP, -d.heading); }
  else { shade.position.copy(d.pos).addScaledVector(d.up, .06); shade.quaternion.copy(car.quaternion); }
  shade.material.opacity = .3 * Math.max(0, 1 - height / 200);
}

// ---------- カメラ ----------
const CAMS = [{ back: 9, up: 3.6 }, { back: 22, up: 11 }, { back: 0, up: 0 }];
const camOff = V(), camUp = V(0, 1, 0); let camPitch = 0; // カメラは車からのずれで覚える。速さやコマ落ちで車との距離が揺れない
let cam = 0, snapCam = true, look = { yaw: 0, pitch: 0, idle: 9 }, camHeading = 0;
function poseCamera(dt) {
  const d = drive, far = 1 + wings * .35, c = { back: CAMS[cam].back * far, up: CAMS[cam].up * (CAMS[cam].back ? far : 1) };
  look.idle += dt;
  if (!dragging && look.idle > 1.5 && Math.abs(d.speed) > 2) { look.yaw *= 1 - ease(3, dt); look.pitch *= 1 - ease(3, dt); }
  const diff = Math.atan2(Math.sin(d.heading - camHeading), Math.cos(d.heading - camHeading));
  camHeading = snapCam || !c.back ? d.heading : camHeading + diff * ease(5, dt);
  camPitch = snapCam ? 0 : camPitch + ((d.fly === 'air' ? d.pitch : 0) - camPitch) * ease(4, dt);
  const f = fwdOf(camHeading + look.yaw);
  camUp.lerp(V(0, 1, 0).applyAxisAngle(fwdOf(d.heading), d.fly ? d.bank * (c.back ? .3 : 1) : 0), snapCam ? 1 : ease(5, dt)).normalize(); camera.up.copy(camUp);
  const fov = 60 + 14 * burn; if (Math.abs(camera.fov - fov) > .05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  if (!c.back) {
    camera.position.copy(d.pos).addScaledVector(d.up, rig.eye.up).addScaledVector(fwdOf(d.heading), rig.eye.fwd);
    const t = f.multiplyScalar(20); t.y = -look.pitch * 20;
    const slope = fwdOf(d.heading); t.y += -slope.dot(d.up) * 20 + Math.tan(camPitch) * 20;
    camera.lookAt(t.add(camera.position));
  } else {
    const head = d.pos.clone().addScaledVector(UP, 1.9);
    const r = Math.hypot(c.back, c.up), p = clamp(Math.atan2(c.up, c.back) + look.pitch - camPitch * .8, d.fly ? -.9 : .03, 1.45);
    const dir = f.multiplyScalar(-Math.cos(p)); dir.y = Math.sin(p);
    // 建物の中にカメラを入れない。すぐ後ろが壁なら、見下ろす角度へ上げる
    let dist = 0, back = null;
    for (const q of [p, p + .45, p + .9]) {
      const e = dir.clone().multiplyScalar(Math.cos(q) / Math.cos(p)); e.y = Math.sin(q);
      const free = Math.min(r, (cast(head, e, r + .6)?.distance ?? 1e9) - .6);
      if (free > dist) { dist = free; back = e; }
      if (dist > r * .6) break;
    }
    const want = head.clone().addScaledVector(back ?? dir, Math.max(1.5, dist));
    want.sub(d.pos); if (snapCam) camOff.copy(want); else camOff.lerp(want, ease(8, dt));
    camera.position.copy(d.pos).add(camOff);
    camera.lookAt(head);
  }
  snapCam = false;
}

// 遠くへ行くと地球の丸みと数値誤差が出るので、車の位置に原点を置き直す
const carto = {};
function locate() {
  const p = drive.pos.clone().applyMatrix4(tiles.group.matrixWorldInverse);
  return tiles.ellipsoid.getPositionToCartographic(p, carto);
}
function rebase() {
  if (Math.hypot(drive.pos.x, drive.pos.z) < 2000) return;
  const { lat, lon, height } = locate();
  setOrigin(lat, lon);
  const shift = V(0, height, 0).sub(drive.pos);
  drive.pos.add(shift); camera.position.add(shift);
}

// ---------- 画面 ----------
const PLACES = { '名古屋駅': [35.17085, 136.88375], '栄': [35.17005, 136.90850], '名古屋城': [35.18180, 136.89990], '大須': [35.15925, 136.90330], '熱田神宮': [35.12550, 136.90610], '名古屋港': [35.09850, 136.88280], 'バンテリンドーム': [35.18450, 136.94640], '東山公園': [35.15780, 136.97270], '東京 渋谷': [35.65952, 139.70056], '大阪 道頓堀': [34.66925, 135.50125] };
for (const [n, p] of Object.entries(PLACES)) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = n;
  b.onclick = () => { $('place').value = p.join(', '); }; $('places').append(b);
}
$('place').value = PLACES['名古屋駅'].join(', ');
$('key').value = store.get('boxdrive.key') || '';
const mapChoice = () => $('mapG').checked ? 'google' : 'nagoya';
function showChoice() {
  const google = mapChoice() === 'google', u = usage.now();
  $('optG').hidden = !google; $('optN').hidden = google;
  $('used').textContent = `この端末で今日 ${u.day} / ${usage.DAY} 回、今月 ${u.month} / ${usage.MONTH} 回`;
  for (const b of $('places').children) b.hidden = !google && !inCity(PLACES[b.textContent]);
}
$(store.get('boxdrive.map') === 'nagoya' ? 'mapN' : 'mapG').checked = true;
$('mapG').onchange = $('mapN').onchange = showChoice;
// 前回、写真つきの読み込み中に落ちていたら、写真なしに戻す
if (store.get('boxdrive.loading')) {
  store.set('boxdrive.loading', null); store.set('boxdrive.photo', '0');
  $('err').textContent = '前回は読み込みの途中で止まったため、建物の写真をオフにしました。'; $('err').hidden = false;
}
const saved = store.get('boxdrive.photo');
$('photo').checked = saved ? saved === '1' : !PHONE;

function parsePlace(s) {
  const n = '(-?\\d+(?:\\.\\d+)?)';
  const m = s.match(new RegExp(`!3d${n}!4d${n}`)) || s.match(new RegExp(`@${n},${n}`)) || s.match(new RegExp(`[?&](?:q|ll|query)=${n}(?:,|%2C)\\s*${n}`)) || s.match(new RegExp(`^\\s*${n}\\s*[,、\\s]\\s*${n}\\s*$`));
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return [lat, lon];
}
const inCity = ([lat, lon]) => Object.values(WARDS).some(({ region: r }) => lon * DEG > r[0] && lat * DEG > r[1] && lon * DEG < r[2] && lat * DEG < r[3]);
function say(t) { $('msg').textContent = t; $('msg').hidden = !t; }
let noteTimer = 0;
function note(t) { clearTimeout(noteTimer); $('noteText').textContent = t || ''; $('note').hidden = !t; }
$('noteClose').onclick = () => note();
function showPanel(on) {
  if (on) { showChoice(); note(); }
  $('panel').hidden = !on;
  for (const id of ['hud', 'keys', 'bar', 'pad']) $(id).hidden = on;
  for (const k in input) input[k] = false;
  if (on) say(''); else document.activeElement?.blur();
}
const warn = (t, el) => { $('err').textContent = t; $('err').hidden = false; el.focus(); };
$('panel').onsubmit = e => {
  e.preventDefault(); $('err').hidden = true;
  const p = parsePlace($('place').value), google = mapChoice() === 'google', key = $('key').value.trim();
  if (!p || Math.abs(p[0]) > 85 || Math.abs(p[1]) > 180) return warn('スタート地点は「35.1709, 136.8838」の形か、座標入りの Google Maps のURLで入力してください。短縮URLは使えません。', $('place'));
  if (!google && !inCity(p)) return warn('名古屋市の外です。市内の地点を入力してください。', $('place'));
  store.set('boxdrive.map', mapChoice()); store.set('boxdrive.photo', $('photo').checked ? '1' : '0');
  if (!google) return startNagoya(p, '');
  store.set('boxdrive.key', $('save').checked && key ? key : null);
  load = { lat: p[0] * DEG, lon: p[1] * DEG };
  if (!key) return fallback('Google Maps の APIキーが未設定です。');
  if (!reusable('google')) {
    const stop = usage.blocked(); if (stop) return fallback(stop);
    usage.add(); // 送る前に数える
  }
  showPanel(false); open(...p, 'google', true, key);
};
$('bPlace').onclick = () => showPanel(true);
const reset = () => { if (mode === 'drive') spawn(drive.pos.x, drive.pos.z); };
const nextCam = () => { cam = (cam + 1) % CAMS.length; snapCam = true; };
const showLimit = k => { $(k + 'Out').textContent = `${Math.round(normal(k))} km/h(ターボ ${limit[k]})`; };
for (const k in RANGE) {
  const r = $(k + 'Top'); r.min = RANGE[k].min; r.max = RANGE[k].max; r.step = RANGE[k].step; r.value = limit[k]; showLimit(k);
  r.oninput = () => { limit[k] = +r.value; showLimit(k); }; r.onchange = () => { store.set('boxdrive.max.' + k, limit[k]); r.blur(); };
}
$('bTop').onclick = e => { const t = $('tune'); t.hidden = !t.hidden; e.target.setAttribute('aria-expanded', !t.hidden); e.target.blur(); };
$('bFly').onclick = e => { toggleFly(); hud(1); e.target.blur(); };
$('bReset').onclick = e => { reset(); e.target.blur(); }; $('bCam').onclick = e => { nextCam(); e.target.blur(); };

const KEYS = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'brake', KeyE: 'more', KeyQ: 'less', ShiftLeft: 'boost', ShiftRight: 'boost' };
addEventListener('keydown', e => {
  if (!$('panel').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEYS[e.code]) { input[KEYS[e.code]] = true; e.preventDefault(); }
  else if (!e.repeat && e.code === 'KeyF') toggleFly(); else if (!e.repeat && e.code === 'KeyR') reset(); else if (!e.repeat && e.code === 'KeyC') nextCam();
});
addEventListener('keyup', e => { if (KEYS[e.code]) input[KEYS[e.code]] = false; });
addEventListener('blur', () => { for (const k in input) input[k] = false; });
for (const b of document.querySelectorAll('#pad button')) {
  b.onpointerdown = e => { b.setPointerCapture(e.pointerId); input[b.dataset.k] = true; };
  b.onpointerup = b.onpointercancel = () => { input[b.dataset.k] = false; };
  b.oncontextmenu = e => e.preventDefault();
}
let dragging = false;
const cv = renderer.domElement;
let px = 0, py = 0;
cv.onpointerdown = e => { dragging = true; px = e.clientX; py = e.clientY; cv.setPointerCapture(e.pointerId); };
cv.onpointermove = e => { if (dragging) { look.yaw += (e.clientX - px) * .005; look.pitch = clamp(look.pitch + (e.clientY - py) * .004, -.5, 1.2); look.idle = 0; px = e.clientX; py = e.clientY; } };
cv.onpointerup = cv.onpointercancel = () => { dragging = false; };

let hudT = 0;
function hud(dt) {
  if ((hudT += dt) < .15) return; hudT = 0;
  $('speed').textContent = Math.round(Math.abs(drive.speed) * 3.6);
  const air = !!drive.fly; document.body.classList.toggle('air', air);
  $('bFly').textContent = drive.fly === 'air' ? '着陸' : '飛ぶ';
  if (air) $('alt').textContent = `高度 ${Math.max(0, Math.round(drive.pos.y - drive.base))} m`;
  if (air) $('power').textContent = drive.fly === 'land' ? '着陸中' : input.boost ? 'アフターバーナー' : `出力 ${Math.round(drive.throttle * 100)}%`;
  if (mode === 'drive') { const { lat, lon } = locate(); $('pos').textContent = `${(lat / DEG).toFixed(5)}, ${(lon / DEG).toFixed(5)}`; }
  if (kind === 'google') $('attr').textContent = tiles.getAttributions([]).filter(a => a.type === 'string').map(a => a.value).join('; ');
}

const STEP = 1 / 60;
let last = performance.now(), orbit = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (mode === 'loading') updateLoading(dt);
  if (mode === 'drive') {
    if ($('panel').hidden) { const n = Math.ceil(dt / STEP - .01); for (let i = 0; i < n; i++) step(dt / n); } // 画面の更新にぴったり合わせ、揺れを防ぐ
    rebase(); poseCar(dt); poseCamera(dt);
    if (kind !== 'google') { const { lat, lon } = locate(); terrain.update(lat, lon, prepare); }
  } else if (mode === 'idle') {
    orbit += dt * .03; camera.up.copy(UP);
    camera.position.set(Math.sin(orbit) * 420, drive.pos.y + 260, Math.cos(orbit) * 420); camera.lookAt(0, drive.pos.y + 40, 0);
  }
  camera.updateMatrixWorld();
  for (const a of [nearArea, farArea]) a.sphere.center.copy(mode === 'drive' ? drive.pos : V(0, 60, 0)).applyMatrix4(tiles.group.matrixWorldInverse);
  tiles.update();
  hud(dt);
  shade.visible = car.visible;
  renderer.render(scene, camera);
}
addEventListener('resize', resize); resize(); showChoice();
open(...PLACES['名古屋駅'], $('photo').checked ? 'photo' : 'plain', false); renderer.setAnimationLoop(frame);
/*TEST*/
