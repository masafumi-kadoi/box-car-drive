import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TilesRenderer } from '3d-tiles-renderer';
import { GLTFExtensionsPlugin, ReorientationPlugin } from '3d-tiles-renderer/plugins';
import { GoogleCloudAuthPlugin } from '3d-tiles-renderer/core/plugins';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';

const $ = id => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp, ease = (k, dt) => 1 - Math.exp(-k * dt);

// ---------- 描画 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.prepend(renderer.domElement);
const SKY = 0xa9c9e4;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 1500, 9000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 6, -2); scene.add(sun);
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 60000);
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  tiles?.setResolutionFromRenderer(camera, renderer);
}

// ---------- 箱の車(前 = +Z) ----------
const HALF_L = 2.1, HALF_W = 0.95;
const car = new THREE.Group();
{
  const box = (w, h, l, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), new THREE.MeshStandardMaterial({ color, roughness: .55 }));
    m.position.set(x, y, z); car.add(m); return m;
  };
  box(1.9, 1.25, 4.2, 0xd8372a, 0, 1.0, 0);
  box(1.6, .42, .06, 0x1c2a36, 0, 1.3, 2.1);
  for (const s of [-1, 1]) {
    box(.35, .2, .06, 0xfff6cf, s * .7, .8, 2.11);
    box(.35, .2, .06, 0x5c0d08, s * .7, .9, -2.11);
  }
  const wheel = new THREE.CylinderGeometry(.42, .42, .3, 18).rotateZ(Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1b1d20 });
  car.wheels = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => {
    const pivot = new THREE.Group(), m = new THREE.Mesh(wheel, mat);
    pivot.position.set(x * .95, .42, z * 1.35); pivot.add(m); car.add(pivot);
    return { pivot, m, front: z > 0 };
  });
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.9).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .3, depthWrite: false }));
  shade.position.y = .06; car.add(shade);
  car.visible = false; scene.add(car);
}

// ---------- 当たり判定(タイルごとに最初に必要になった時だけBVHを作る) ----------
function lazyRaycast(raycaster, hits) {
  if (!this.geometry.boundsTree) this.geometry.boundsTree = new MeshBVH(this.geometry);
  acceleratedRaycast.call(this, raycaster, hits);
}
const prepare = root => root.traverse(o => { if (o.isMesh) o.raycast = lazyRaycast; });
const ray = new THREE.Raycaster(); ray.firstHitOnly = true;
const nrm = new THREE.Matrix3();
let world = null; // 今走っている地形
function cast(origin, dir, far) {
  if (!world) return null;
  ray.set(origin, dir); ray.near = 0; ray.far = far;
  const h = ray.intersectObject(world, true)[0];
  if (!h) return null;
  const normal = h.face.normal.clone().applyMatrix3(nrm.getNormalMatrix(h.object.matrixWorld)).normalize();
  return { point: h.point, distance: h.distance, normal };
}
const DOWN = V(0, -1, 0);
const groundAt = (x, z, fromY, far) => cast(V(x, fromY, z), DOWN, far);

// ---------- デモの街 ----------
function buildTown() {
  const g = new THREE.Group(), N = 14, P = 60;
  const hill = (x, z) => 9 * Math.sin(x / 190) * Math.sin(z / 230);
  const ground = new THREE.PlaneGeometry(2400, 2400, 240, 240).rotateX(-Math.PI / 2);
  const pos = ground.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) pos.setY(i, hill(pos.getX(i), pos.getZ(i)));
  const flat = ground.toNonIndexed(), fp = flat.attributes.position, fc = new Float32Array(fp.count * 3);
  for (let i = 0; i < fp.count; i += 3) {
    const x = (fp.getX(i) + fp.getX(i + 1) + fp.getX(i + 2)) / 3, z = (fp.getZ(i) + fp.getZ(i + 1) + fp.getZ(i + 2)) / 3;
    const near = v => Math.abs(v - Math.round(v / P) * P) < 10;
    const inCity = Math.abs(x) < N / 2 * P + 10 && Math.abs(z) < N / 2 * P + 10;
    c.set(inCity ? (near(x) || near(z) ? 0x5d646b : 0xb9bcb6) : 0x86a870);
    for (let k = 0; k < 3; k++) c.toArray(fc, (i + k) * 3);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(fc, 3)); flat.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  g.add(new THREE.Mesh(flat, mat));
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const list = [], tones = [0xd9d3c7, 0xa9b4bd, 0xc7a58d, 0x8796a3, 0xe6e4de];
  for (let i = -N / 2; i < N / 2; i++) for (let j = -N / 2; j < N / 2; j++) {
    if (rnd() < .12) continue;
    const x = (i + .5) * P, z = (j + .5) * P, h = 10 + rnd() ** 3 * 90;
    const b = new THREE.BoxGeometry(22 + rnd() * 12, h + 12, 22 + rnd() * 12);
    b.translate(x, hill(x, z) + h / 2 - 6, z);
    c.set(tones[rnd() * tones.length | 0]);
    b.setAttribute('color', new THREE.BufferAttribute(new Float32Array(b.attributes.position.count * 3).map((_, k) => [c.r, c.g, c.b][k % 3]), 3));
    list.push(b);
  }
  g.add(new THREE.Mesh(mergeGeometries(list), mat));
  prepare(g); return g;
}

// ---------- Google 3D地図 ----------
const ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';
class GoogleAuth extends GoogleCloudAuthPlugin {
  // 最初の1回だけ自前で取得し、Googleのエラー文をそのまま受け取る
  async fetchData(url, options) {
    if (this.auth.sessionToken) return super.fetchData(url, options);
    const res = await fetch(`${ROOT}?key=${encodeURIComponent(this.apiToken)}`, options);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error?.message || `HTTP ${res.status}`);
    this.auth.sessionToken = JSON.stringify(json).match(/[?&]session=([^"&]+)/)?.[1] ?? null;
    return json;
  }
}
const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
let tiles = null, orient = null, town = null, startedAt = 0;

function clearWorld() {
  if (tiles) { scene.remove(tiles.group); tiles.dispose(); tiles = orient = null; }
  if (town) scene.remove(town);
  world = null; mode = 'idle'; car.visible = false; drive = newDrive();
}
function openTown() {
  clearWorld();
  town ??= buildTown(); scene.add(town); town.updateMatrixWorld(true); world = town;
  $('credit').hidden = true;
}
function openGoogle(key, lat, lon) {
  clearWorld();
  const t = tiles = new TilesRenderer(ROOT);
  t.registerPlugin(new GoogleAuth({ apiToken: key }));
  t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco, autoDispose: false }));
  t.registerPlugin(orient = new ReorientationPlugin({ lat: lat * DEG, lon: lon * DEG }));
  t.accelerateRaycast = false; // Googleのタイルは外接箱が不正確なため、メッシュを直接調べる
  t.errorTarget = 14;
  t.setCamera(camera); t.setResolutionFromRenderer(camera, renderer);
  t.addEventListener('load-model', e => prepare(e.scene));
  t.addEventListener('dispose-model', e => e.scene.traverse(o => { if (o.geometry) o.geometry.boundsTree = null; }));
  t.addEventListener('load-error', e => {
    if (t !== tiles) return;
    if (!e.tile) return fail(e.error);
    if (performance.now() - startedAt > 2.9 * 3600e3) say('地図の接続が3時間で切れました。「場所を変える」から開き直してください。');
  });
  scene.add(t.group); world = t.group; startedAt = performance.now();
  mode = 'loading'; load = { stage: 0, t: 0, quiet: 0, ground: null };
  camera.position.set(0, 9500, 0); camera.up.set(0, 0, 1); camera.lookAt(0, 0, 0);
  $('credit').hidden = false; say('3D地図を読み込んでいます…');
}
function fail(error) {
  clearWorld(); openTown(); showPanel(true);
  const m = String(error?.message || error);
  const hint = /not valid/i.test(m) ? 'APIキーが正しくありません。貼り付けた文字を確認してください。'
    : /billing/i.test(m) ? 'Google Cloud の請求先設定が必要です。'
    : /disabled|has not been used|blocked|denied|referer/i.test(m) ? 'このキーでは Map Tiles API を使えません。APIの有効化と、キーの制限を確認してください。'
    : /quota|exceeded/i.test(m) ? '利用上限に達しました。時間をおいて試してください。'
    : '3D地図を開けませんでした。';
  $('err').textContent = `${hint}\n(${m})`; $('err').hidden = false;
}

// 上空から段階的に近づき、地面の位置が決まったら車を置く
let load = null;
const ALT = [1500, 300, 90];
function updateLoading(dt) {
  const s = tiles.stats, busy = s.downloading + s.parsing + (s.queued || 0) > 0;
  load.t += dt; load.quiet = busy ? 0 : load.quiet + dt;
  if (load.t > 30 && !load.ground) return fail(new Error('地図データが届きません。通信環境かスタート地点を確認してください。'));
  if (!(load.quiet > .5 || (load.t > 10 && load.ground))) return;
  const g = groundAt(0, 0, 9400, 12000);
  if (!g) return;
  load.ground = g.point.y;
  if (load.stage < ALT.length) {
    camera.position.set(0, load.ground + ALT[load.stage], 0); load.stage++; load.t = load.quiet = 0;
  } else spawn(0, 0);
}
// 屋根ではなく道路に置くため、周囲でいちばん低い面を選ぶ
function spawn(cx, cz) {
  let best = null;
  for (const r of [0, 6, 12]) for (let i = 0; i < (r ? 8 : 1); i++) {
    const a = i * Math.PI / 4, h = groundAt(cx + r * Math.cos(a), cz + r * Math.sin(a), 9400, 12000);
    if (h && h.normal.y > .7 && (!best || h.point.y < best.y - 1.5)) best = h.point;
  }
  if (!best) return false;
  const heading = drive.heading;
  drive = newDrive(); drive.heading = heading; drive.pos.copy(best); drive.pos.y += 1;
  mode = 'drive'; car.visible = true; car.quaternion.setFromAxisAngle(UP, -heading);
  camera.up.copy(UP); snapCam = true; say(''); return true;
}

// ---------- 運転 ----------
const newDrive = () => ({ pos: V(), heading: 0, speed: 0, vy: 0, steer: 0, up: V(0, 1, 0), grounded: false });
let drive = newDrive(), mode = 'idle';
const input = {};
const fwdOf = h => V(-Math.sin(h), 0, Math.cos(h));

function step(dt) {
  const d = drive, top = input.boost ? 75 : 40;
  const gas = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  if (d.grounded) {
    if (gas > 0) d.speed += (d.speed < 0 ? 22 : 11 * Math.max(0, 1 - d.speed / top)) * dt * (input.boost ? 1.8 : 1);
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
  if (sgn) {
    const dir = along.clone().multiplyScalar(sgn);
    for (const s of [-1, 0, 1]) {
      const o = d.pos.clone().addScaledVector(side, s * HALF_W).addScaledVector(d.up, 1.2);
      const h = cast(o, dir, HALF_L + move + .1);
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
      if (h.distance < HALF_L) travel.addScaledVector(n, Math.min(.15, HALF_L - h.distance));
      break;
    }
  }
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
let spin = 0;
function poseCar(dt) {
  const d = drive, f = fwdOf(d.heading), x = d.up.clone().cross(f).normalize(), z = x.clone().cross(d.up);
  qTarget.setFromRotationMatrix(mBasis.makeBasis(x, d.up, z));
  car.quaternion.slerp(qTarget, ease(25, dt)); car.position.copy(d.pos);
  spin += d.speed * dt / .42;
  for (const w of car.wheels) { w.m.rotation.x = spin; if (w.front) w.pivot.rotation.y = -d.steer * .45; }
}

// ---------- カメラ ----------
const CAMS = [{ back: 9, up: 3.6 }, { back: 22, up: 11 }, { back: 0, up: 1.75 }];
let cam = 0, snapCam = true, look = { yaw: 0, pitch: 0, idle: 9 }, camHeading = 0;
function poseCamera(dt) {
  const d = drive, c = CAMS[cam];
  look.idle += dt;
  if (!dragging && look.idle > 1.5 && Math.abs(d.speed) > 2) { look.yaw *= 1 - ease(3, dt); look.pitch *= 1 - ease(3, dt); }
  const diff = Math.atan2(Math.sin(d.heading - camHeading), Math.cos(d.heading - camHeading));
  camHeading = snapCam || !c.back ? d.heading : camHeading + diff * ease(5, dt);
  const f = fwdOf(camHeading + look.yaw);
  if (!c.back) {
    camera.position.copy(d.pos).addScaledVector(d.up, c.up).addScaledVector(fwdOf(d.heading), 2.3);
    const t = f.multiplyScalar(20); t.y = -look.pitch * 20;
    const slope = fwdOf(d.heading); t.y += -slope.dot(d.up) * 20;
    camera.lookAt(t.add(camera.position));
  } else {
    const head = d.pos.clone().addScaledVector(UP, 1.9);
    const r = Math.hypot(c.back, c.up), p = clamp(Math.atan2(c.up, c.back) + look.pitch, .03, 1.45);
    const dir = f.multiplyScalar(-Math.cos(p)); dir.y = Math.sin(p);
    const h = cast(head, dir, r + .6); // 建物の中にカメラを入れない
    const want = head.clone().addScaledVector(dir, h ? Math.max(1.5, h.distance - .6) : r);
    if (snapCam) camera.position.copy(want); else camera.position.lerp(want, ease(14, dt));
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
  if (!tiles || Math.hypot(drive.pos.x, drive.pos.z) < 2000) return;
  const { lat, lon, height } = locate();
  orient.transformLatLonHeightToOrigin(lat, lon, 0); tiles.group.updateMatrixWorld(true);
  const shift = V(0, height, 0).sub(drive.pos);
  drive.pos.add(shift); camera.position.add(shift);
}

// ---------- 画面 ----------
const PLACES = { '渋谷': [35.65952, 139.70056], '東京タワー': [35.65762, 139.74555], '大阪 道頓堀': [34.66925, 135.50125], 'ニューヨーク': [40.758, -73.9855], 'パリ': [48.87285, 2.29830], 'サンフランシスコ': [37.80205, -122.41880] };
for (const [n, p] of Object.entries(PLACES)) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = n;
  b.onclick = () => { $('place').value = p.join(', '); }; $('places').append(b);
}
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
$('key').value = store.get('boxdrive.key') || '';
$('place').value = store.get('boxdrive.place') || PLACES['渋谷'].join(', ');

function parsePlace(s) {
  const n = '(-?\\d+(?:\\.\\d+)?)';
  const m = s.match(new RegExp(`!3d${n}!4d${n}`)) || s.match(new RegExp(`@${n},${n}`)) || s.match(new RegExp(`[?&](?:q|ll|query)=${n}(?:,|%2C)\\s*${n}`)) || s.match(new RegExp(`^\\s*${n}\\s*[,、\\s]\\s*${n}\\s*$`));
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}
function say(t) { $('msg').textContent = t; $('msg').hidden = !t; }
function showPanel(on) {
  $('panel').hidden = !on;
  for (const id of ['hud', 'keys', 'bar', 'pad']) $(id).hidden = on;
  for (const k in input) input[k] = false;
  if (on) say(''); else document.activeElement?.blur();
}
const warn = (t, el) => { $('err').textContent = t; $('err').hidden = false; el.focus(); };
$('panel').onsubmit = e => {
  e.preventDefault(); $('err').hidden = true;
  const key = $('key').value.trim(), p = parsePlace($('place').value);
  if (!key) return warn('APIキーを入力してください。キーがなければデモの街を走れます。', $('key'));
  if (!p) return warn('スタート地点は「35.6595, 139.7005」の形か、座標入りの Google Maps のURLで入力してください。短縮URLは使えません。', $('place'));
  store.set('boxdrive.key', $('save').checked ? key : null); store.set('boxdrive.place', $('place').value);
  showPanel(false); openGoogle(key, ...p);
};
$('demo').onclick = () => { $('err').hidden = true; showPanel(false); openTown(); spawn(0, 0); };
$('bPlace').onclick = () => showPanel(true);
const reset = () => { if (mode === 'drive') spawn(drive.pos.x, drive.pos.z); };
const nextCam = () => { cam = (cam + 1) % CAMS.length; snapCam = true; };
$('bReset').onclick = e => { reset(); e.target.blur(); }; $('bCam').onclick = e => { nextCam(); e.target.blur(); };

const KEYS = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'brake', ShiftLeft: 'boost', ShiftRight: 'boost' };
addEventListener('keydown', e => {
  if (!$('panel').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEYS[e.code]) { input[KEYS[e.code]] = true; e.preventDefault(); }
  else if (!e.repeat && e.code === 'KeyR') reset(); else if (!e.repeat && e.code === 'KeyC') nextCam();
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
  if (tiles) {
    if (mode === 'drive') { const { lat, lon } = locate(); $('pos').textContent = `${(lat / DEG).toFixed(5)}, ${(lon / DEG).toFixed(5)}`; }
    $('attr').textContent = tiles.getAttributions([]).filter(a => a.type === 'string').map(a => a.value).join('; ');
  } else $('pos').textContent = 'デモの街';
}

const STEP = 1 / 60;
let last = performance.now(), acc = 0, orbit = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (mode === 'loading') updateLoading(dt);
  if (mode === 'drive') {
    if ($('panel').hidden) { acc += dt; while (acc >= STEP) { step(STEP); acc -= STEP; } }
    rebase(); poseCar(dt); poseCamera(dt);
  } else if (mode === 'idle') {
    orbit += dt * .03; camera.up.copy(UP);
    camera.position.set(Math.sin(orbit) * 420, 190, Math.cos(orbit) * 420); camera.lookAt(0, 10, 0);
  }
  camera.updateMatrixWorld();
  tiles?.update();
  hud(dt);
  renderer.render(scene, camera);
}
addEventListener('resize', resize); resize();
openTown(); renderer.setAnimationLoop(frame);
/*TEST*/
