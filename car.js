// 走る車。最初は箱の車で、car.bin(make_car.py で作る R35)が届いたら入れ替える。前 = +Z
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// open: 0 = 走る形、1 = 飛ぶ形。飛ぶ時はタイヤを車体の下へ出しながら、進行方向を軸に90度倒して水平にする
export function poseRig(rig, open, spin, steer) {
  const out = THREE.MathUtils.smoothstep(open, 0, .5), fold = THREE.MathUtils.smoothstep(open, .3, 1); // 先に出してから倒し、車体に当てない
  for (const w of rig.wheels) {
    w.at ??= w.pivot.position.clone(); const s = Math.sign(w.at.x);
    w.m.rotation.x = spin;
    w.pivot.rotation.set(0, w.front ? -steer * .45 * (1 - out) : 0, -s * fold * Math.PI / 2, 'ZYX');
    w.pivot.position.set(w.at.x + s * .2 * out, w.at.y - .36 * out, w.at.z);
  }
}

export function boxCar() {
  const body = new THREE.Group();
  const box = (w, h, l, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), new THREE.MeshStandardMaterial({ color, roughness: .55 }));
    m.position.set(x, y, z); body.add(m);
  };
  box(1.9, 1.25, 4.2, 0xd8372a, 0, 1.0, 0);
  box(1.6, .42, .06, 0x1c2a36, 0, 1.3, 2.1);
  for (const s of [-1, 1]) {
    box(.35, .2, .06, 0xfff6cf, s * .7, .8, 2.11);
    box(.35, .2, .06, 0x5c0d08, s * .7, .9, -2.11);
  }
  const wheel = new THREE.CylinderGeometry(.42, .42, .3, 18).rotateZ(Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1b1d20 });
  const wheels = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => {
    const pivot = new THREE.Group(), m = new THREE.Mesh(wheel, mat);
    pivot.position.set(x * .95, .42, z * 1.35); pivot.add(m); body.add(pivot);
    return { pivot, m, front: z > 0 };
  });
  return { body, wheels, radius: .42, halfL: 2.1, halfW: .95, eye: { up: 1.75, fwd: 2.3 } };
}

// 配る形式は、このアプリ専用。中身の並びは make_car.py の書き出しと対になっている
async function unpack(buf) {
  const a = new Uint8Array(buf);
  for (let i = 0, x = 0x5233351D; i < a.length; i += 4) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    for (let k = 0; k < 4 && i + k < a.length; k++) a[i + k] ^= x >>> k * 8;
  }
  const raw = await new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  const n = new DataView(raw).getUint32(0, true);
  return { head: JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n))), raw, base: 4 + n };
}

export async function loadCar(url, renderer) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('car.bin ' + r.status);
  const { head, raw, base } = await unpack(await r.arrayBuffer());
  const maps = {};
  for (const [name, [at, len]] of Object.entries(head.tex)) {
    const t = maps[name] = new THREE.Texture(await createImageBitmap(new Blob([new Uint8Array(raw, base + at, len)], { type: 'image/webp' }), { imageOrientation: 'flipY' }));
    t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true;
  }
  // 塗装と金属への映り込み。車だけに使い、街の見た目は変えない
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), .04).texture; pm.dispose();
  const mats = {};
  for (const [k, m] of Object.entries(head.mats)) {
    mats[k] = new THREE.MeshStandardMaterial({
      color: new THREE.Color(...m.c), metalness: m.m, roughness: m.r, map: maps[m.t] ?? null, envMap: env, envMapIntensity: m.o ? .15 : .6,
      side: THREE.DoubleSide, transparent: !!m.o, opacity: m.o ?? 1, depthWrite: !m.o,
    });
    if (m.e) mats[k].emissive.setRGB(...m.e);
  }
  const parts = {};
  for (const g of head.groups) {
    const geo = new THREE.BufferGeometry(), I = g.nv < 65536 ? Uint16Array : Uint32Array;
    geo.setAttribute('position', new THREE.BufferAttribute(new Int16Array(raw, base + g.p, g.nv * 3), 3, true));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(raw, base + g.n, g.nv * 3), 3, true));
    if (g.u !== undefined) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(raw, base + g.u, g.nv * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(new I(raw, base + g.i, g.ni), 1));
    const m = new THREE.Mesh(geo, mats[g.mat]); m.scale.setScalar(g.half);
    (parts[g.part] ??= new THREE.Group()).add(m);
  }
  const body = new THREE.Group(); body.add(parts.body);
  const wheels = head.wheels.map(w => {
    const pivot = new THREE.Group(), m = parts[w.mesh].clone();
    pivot.position.set(...w.at); pivot.add(m); body.add(pivot);
    return { pivot, m, front: w.front };
  });
  return { body, wheels, radius: .36, halfL: 2.39, halfW: 1.08, eye: { up: 1.2, fwd: .75 } };
}

// 排気口から出る炎。set(0〜1) で強さを変える
export function makeFlames() {
  const group = new THREE.Group(), cones = [];
  for (const x of [-.61, -.52, .52, .61]) for (const [r, l, color, o] of [[.11, 2, 0xff6a1a, .45], [.07, 1.3, 0x7fc8ff, .8]]) {
    const geo = new THREE.ConeGeometry(r, l, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -l / 2);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    m.position.set(x, .44, -2.3); group.add(m); cones.push(m);
  }
  const set = k => { group.visible = k > .02; for (const m of cones) m.scale.set(.6 + .4 * k, .6 + .4 * k, k * (.8 + .35 * Math.random())); };
  set(0); return { group, set };
}
