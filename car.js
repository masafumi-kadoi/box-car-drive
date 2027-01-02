// 空飛ぶ車「トビウオ」。トビウオのように、横のひれを広げて飛ぶ。形はすべてここで計算して作る(前 = +Z)
import * as THREE from 'three';

const paint = (color, roughness = .4, metalness = .1) => new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
const TEAL = paint(0x12798a), CREAM = paint(0xf6ecd6), CORAL = paint(0xff6f59), GLASS = paint(0x15242e, .12, .3), RUBBER = paint(0x1b1d20, .9);
const LAMP = new THREE.MeshBasicMaterial({ color: 0xfff3c4 }), TAIL = new THREE.MeshBasicMaterial({ color: 0xd92f2a });

// 断面 [z, 半幅, 下端, 上端] をなめらかにつないだ胴体。from〜to は断面の角度の範囲(0 = 真横、90 = 真上)
function loft(sections, from, to, material) {
  const curve = k => new THREE.CatmullRomCurve3(sections.map(s => new THREE.Vector3(s[0], s[k], 0)), false, 'centripetal');
  const [W, B, T] = [1, 2, 3].map(curve), M = 36, N = 24, pos = [], idx = [];
  const pow = v => Math.sign(v) * Math.abs(v) ** .78; // 円より少し角ばった断面
  for (let i = 0; i <= M; i++) {
    const w = W.getPoint(i / M), b = B.getPoint(i / M).y, t = T.getPoint(i / M).y;
    for (let j = 0; j <= N; j++) {
      const a = (from + (to - from) * j / N) * Math.PI / 180;
      pos.push(pow(Math.cos(a)) * w.y, (b + t) / 2 + pow(Math.sin(a)) * (t - b) / 2, w.x);
      if (i < M && j < N) { const n = i * (N + 1) + j; idx.push(n, n + 1, n + N + 1, n + 1, n + N + 2, n + N + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, material);
}

// ひれ。付け根が原点、+X へ伸びる。扇の骨のような筋を入れる
function fin(length, chord, material) {
  const g = new THREE.Group(), s = new THREE.Shape();
  s.moveTo(0, chord * .4); s.quadraticCurveTo(length * .6, chord * .55, length, -chord * .15);
  s.quadraticCurveTo(length * .8, -chord * .35, length * .62, -chord * .42); s.quadraticCurveTo(length * .3, -chord * .75, 0, -chord * .5);
  g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: .03, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -.015).rotateX(Math.PI / 2), material));
  for (const [x, z] of [[.93, -.14], [.74, -.3], [.5, -.46]]) {
    const dx = length * x, dz = chord * z, len = Math.hypot(dx, dz);
    const rib = new THREE.Mesh(new THREE.BoxGeometry(len, .05, .035), CREAM);
    rib.position.set(dx / 2, 0, dz / 2); rib.rotation.y = -Math.atan2(dz, dx); g.add(rib);
  }
  return g;
}

export function makeCar() {
  const car = new THREE.Group(), add = (mesh, x, y, z, to = car) => { mesh.position.set(x, y, z); to.add(mesh); return mesh; };
  const body = [[-2.15, .01, .9, .92], [-2.0, .42, .62, 1.14], [-1.35, .84, .4, 1.24], [-.3, .92, .32, 1.2], [.8, .92, .32, 1.1], [1.5, .84, .36, 1.0], [1.98, .55, .46, .84], [2.14, .01, .64, .66]];
  car.add(loft(body, 8, 172, TEAL), loft(body, 172, 188, CORAL), loft(body, -8, 8, CORAL), loft(body, 188, 352, CREAM));
  const cabin = [[-1.5, .1, .5, 1.1], [-1.1, .6, .2, 1.48], [-.4, .76, 0, 1.76], [.3, .76, 0, 1.7], [.9, .62, .2, 1.34], [1.3, .1, .5, .95]];
  car.add(loft(cabin, 0, 62, GLASS), loft(cabin, 62, 118, TEAL), loft(cabin, 118, 180, GLASS));

  const wheel = new THREE.CylinderGeometry(.42, .42, .28, 24).rotateZ(Math.PI / 2), hub = new THREE.CylinderGeometry(.2, .24, .31, 6).rotateZ(Math.PI / 2);
  const wheels = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, z]) => {
    const pivot = new THREE.Group(), m = new THREE.Group();
    m.add(new THREE.Mesh(wheel, RUBBER), new THREE.Mesh(hub, CREAM)); pivot.add(m); add(pivot, x * .84, .42, z * 1.35);
    const arch = add(new THREE.Mesh(new THREE.TorusGeometry(.5, .09, 10, 24, Math.PI).rotateY(Math.PI / 2), TEAL), x * .84, .46, z * 1.35); arch.scale.x = 2;
    return { pivot, m, x, front: z > 0 };
  });
  for (const s of [-1, 1]) { // 丸い目のような前照灯と、尾灯
    add(new THREE.Mesh(new THREE.SphereGeometry(.17, 20, 14), CREAM), s * .5, .86, 1.72);
    add(new THREE.Mesh(new THREE.SphereGeometry(.14, 20, 14), LAMP), s * .52, .87, 1.8);
    add(new THREE.Mesh(new THREE.SphereGeometry(.09, 16, 10), TAIL), s * .42, .98, -1.97);
  }
  const fins = [[2.7, 1.15, .45, .92], [1.1, .6, -1.5, .9]].flatMap(([length, chord, z, y], k) => [-1, 1].map(s => {
    const side = new THREE.Group(), f = fin(length, chord, k ? CORAL : TEAL);
    side.scale.x = s; side.add(f); add(side, s * .84, y, z); return f;
  }));
  const tail = new THREE.Group(), t = new THREE.Shape(); // 二またの尾びれ
  t.moveTo(.1, -.1); t.quadraticCurveTo(-.3, .2, -.75, .85); t.quadraticCurveTo(-.55, .25, -.45, .02); t.quadraticCurveTo(-.5, -.15, -.62, -.42); t.quadraticCurveTo(-.25, -.3, .1, -.1);
  tail.add(new THREE.Mesh(new THREE.ExtrudeGeometry(t, { depth: .05, bevelEnabled: false, curveSegments: 14 }).translate(0, 0, -.025).rotateY(-Math.PI / 2), CORAL));
  add(tail, 0, .95, -2.02);

  // open: 0 = 走る形、1 = 飛ぶ形
  car.pose = (open, spin, steer, time) => {
    for (const w of wheels) {
      w.m.rotation.x = spin; w.pivot.rotation.y = w.front ? -steer * .45 * (1 - open) : 0;
      w.pivot.position.set(w.x * (.84 - .2 * open), .42 + .2 * open, w.pivot.position.z);
    }
    fins.forEach((f, i) => { // たたむ時は後ろへ倒し、縦にして胴体に沿わせる
      const flap = Math.sin(time * 2.4 - (i >> 1)) * .05 * open;
      f.rotation.set((1 - open) * Math.PI / 2, (1 - open) * 1.5 + open * .12, open * .16 + flap, 'YZX');
      f.scale.setScalar((i < 2 ? .48 : .4) + (i < 2 ? .52 : .6) * open);
    });
    tail.rotation.y = Math.sin(time * 3.2) * .22 * open - steer * .25 * open;
  };
  car.pose(0, 0, 0, 0);
  return car;
}
