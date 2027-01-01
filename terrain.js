// 国土地理院の標高タイルと航空写真から、車の周りの地面を作る。座標は地球中心(タイルと同じ)
import * as THREE from 'three';
const GSI = 'https://cyberjapandata.gsi.go.jp/xyz/', DEG = Math.PI / 180;
export const toTile = (lat, lon, z) => { const n = 2 ** z; return [(lon / DEG + 180) / 360 * n, (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * n]; };
const toLatLon = (x, y, z) => { const n = 2 ** z; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))), (x / n * 360 - 180) * DEG]; };
// 標高を、建物データと同じ楕円体からの高さへ直す(国土地理院のジオイド計算値に名古屋周辺で合わせた平面)
export const geoid = (lat, lon) => 38.361 + 4.885 * (lon / DEG - 136.925) + .83 * (lat / DEG - 35.15);

const cv = document.createElement('canvas'); cv.width = cv.height = 256;
const cx = cv.getContext('2d', { willReadFrequently: true });
async function bitmap(url) {
  const r = await fetch(GSI + url);
  if (!r.ok) { if (r.status === 404) return null; throw new Error('HTTP ' + r.status); }
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
async function rawDem(kind, z, x, y) {
  const b = await bitmap(`${kind}/${z}/${x}/${y}.png`); if (!b) return null;
  cx.drawImage(b, 0, 0); b.close();
  const p = cx.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) { const v = p[i * 4] * 65536 + p[i * 4 + 1] * 256 + p[i * 4 + 2]; out[i] = v === 8388608 ? NaN : (v > 8388608 ? v - 16777216 : v) * .01; }
  return out;
}
const dems = new Map();
function dem(x, y) { // z15。水面などの欠けは10mメッシュで補う
  const key = x + '/' + y;
  if (!dems.has(key)) {
    const p = (async () => {
      const a = await rawDem('dem5a_png', 15, x, y) ?? new Float32Array(65536).fill(NaN);
      if (a.some(Number.isNaN)) {
        const b = await rawDem('dem_png', 14, x >> 1, y >> 1);
        for (let i = 0; i < 65536; i++) if (Number.isNaN(a[i])) {
          const v = b?.[((y & 1) * 128 + (i >> 9)) * 256 + (x & 1) * 128 + ((i & 255) >> 1)];
          a[i] = Number.isFinite(v) ? v : 0;
        }
      }
      return a;
    })();
    p.catch(() => dems.delete(key)); dems.set(key, p);
  }
  return dems.get(key);
}

export class Terrain {
  constructor(ellipsoid, anisotropy) {
    Object.assign(this, { ellipsoid, anisotropy, group: new THREE.Group(), near: new THREE.Group(), chunks: new Map(), failed: 0 });
    this.far = new THREE.Group(); this.group.add(this.near, this.far); this.group.matrixAutoUpdate = false;
  }
  // z のタイル1枚分。写真は1段細かい4枚を貼る
  async build(z, x, y, drop) {
    const S = 32, k = 256 * 2 ** (15 - z), px = (u, o) => (o + u / S) * k - .5;
    const x0 = Math.floor(px(0, x)), y0 = Math.floor(px(0, y)), x1 = Math.floor(px(S, x)) + 1, y1 = Math.floor(px(S, y)) + 1;
    const grid = new Map(), jobs = [];
    for (let i = x0 >> 8; i <= x1 >> 8; i++) for (let j = y0 >> 8; j <= y1 >> 8; j++) jobs.push(dem(i, j).then(a => grid.set(i + '/' + j, a)));
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 512;
    const c = canvas.getContext('2d'); c.fillStyle = '#8b8f8a'; c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4; i++) jobs.push(bitmap(`seamlessphoto/${z + 1}/${x * 2 + (i & 1)}/${y * 2 + (i >> 1)}.jpg`).then(b => { if (b) { c.drawImage(b, (i & 1) * 256, (i >> 1) * 256); b.close(); } }, () => {}));
    await Promise.all(jobs);
    const at = (i, j) => grid.get((i >> 8) + '/' + (j >> 8))[(j & 255) * 256 + (i & 255)];
    const pos = new Float32Array((S + 1) ** 2 * 3), uv = new Float32Array((S + 1) ** 2 * 2), idx = [], v = new THREE.Vector3(), origin = new THREE.Vector3();
    for (let j = 0, n = 0; j <= S; j++) for (let i = 0; i <= S; i++, n++) {
      const X = px(i, x), Y = px(j, y), a = Math.floor(X), b = Math.floor(Y), fx = X - a, fy = Y - b;
      const h = (at(a, b) * (1 - fx) + at(a + 1, b) * fx) * (1 - fy) + (at(a, b + 1) * (1 - fx) + at(a + 1, b + 1) * fx) * fy;
      const [lat, lon] = toLatLon(x + i / S, y + j / S, z);
      this.ellipsoid.getCartographicToPosition(lat, lon, h + geoid(lat, lon) - drop, v);
      if (!n) origin.copy(v);
      v.sub(origin).toArray(pos, n * 3); uv[n * 2] = i / S; uv[n * 2 + 1] = 1 - j / S;
      if (i < S && j < S) idx.push(n, n + S + 1, n + 1, n + 1, n + S + 1, n + S + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = this.anisotropy;
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map })); mesh.position.copy(origin); mesh.userData.ground = true; mesh.updateMatrix();
    return mesh;
  }
  // 車の緯度経度(ラジアン)に合わせて、足りない地面を読み、離れた地面を捨てる
  update(lat, lon, prepare) {
    for (const [z, r, drop, group] of [[17, 2, 0, this.near], [15, 2, 3, this.far]]) {
      const [cx, cy] = toTile(lat, lon, z).map(Math.floor), want = [];
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) want.push([i * i + j * j, cx + i, cy + j]);
      for (const [, x, y] of want.sort((a, b) => a[0] - b[0])) {
        const key = `${z}/${x}/${y}`; if (this.chunks.has(key)) continue;
        const e = { z, x, y, mesh: null }; this.chunks.set(key, e);
        this.build(z, x, y, drop).then(m => {
          if (this.chunks.get(key) !== e) return drop1(m);
          if (!drop) prepare(m); e.mesh = m; group.add(m); m.updateMatrixWorld(true);
        }, () => { this.failed++; setTimeout(() => this.chunks.get(key) === e && this.chunks.delete(key), 3000); });
      }
      for (const [key, e] of this.chunks) if (e.z === z && Math.max(Math.abs(e.x - cx), Math.abs(e.y - cy)) > r + 1) {
        this.chunks.delete(key); if (e.mesh) { group.remove(e.mesh); drop1(e.mesh); }
      }
    }
  }
  ready(lat, lon) { // 足元と周囲8枚がそろったか
    const [cx, cy] = toTile(lat, lon, 17).map(Math.floor);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (!this.chunks.get(`17/${cx + i}/${cy + j}`)?.mesh) return false;
    return true;
  }
  clear() { for (const e of this.chunks.values()) if (e.mesh) { e.mesh.removeFromParent(); drop1(e.mesh); } this.chunks.clear(); this.failed = 0; }
}
function drop1(m) { m.geometry.boundsTree = null; m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); }
