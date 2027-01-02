# model/R35 の元データから、アプリ専用の軽い車 dist/car.bin を作る。
# 使い方: blender -b --factory-startup -P make_car.py -- model/R35/GTR+35.blend dist/car.bin
import bpy, sys, json, math, zlib, time
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
T0 = time.time()
log = lambda *a: print('CAR', f'{time.time() - T0:.0f}s', *a, flush=True)

# 仕上がりの材質: 色(リニア), 金属, 粗さ, その他
MATS = {
    'paint':  dict(c=[.012, .012, .014], m=.4, r=.28),
    'grey':   dict(c=[.051, .051, .051], m=.6, r=.4),
    'black':  dict(c=[.008, .008, .009], m=.1, r=.7),
    'carbon': dict(c=[.012, .012, .013], m=.3, r=.38),
    'chrome': dict(c=[.60, .60, .62], m=1, r=.22),
    'gold':   dict(c=[.75, .33, .02], m=.5, r=.35),
    'wheel':  dict(c=[.44, .14, .031], m=.7, r=.35),
    'red':    dict(c=[.6, .003, .002], m=.2, r=.4),
    'white':  dict(c=[.5, .5, .5], m=.1, r=.5),
    'seat':   dict(c=[.03, .03, .032], m=0, r=.8),
    'head':   dict(c=[.8, .8, .8], m=0, r=.4, e=[.9, .9, .85]),
    'tail':   dict(c=[.5, 0, 0], m=0, r=.4, e=[.7, .01, .005]),
    'glass':  dict(c=[.01, .013, .015], m=0, r=.35, o=.8),
    'lens':   dict(c=[.7, .75, .8], m=.1, r=.05, o=.22),
    'redlens': dict(c=[.5, 0, .001], m=.1, r=.1, o=.5),
    'plate':  dict(c=[1, 1, 1], m=0, r=.5, t='plate.jpg'),
    'disc':   dict(c=[1, 1, 1], m=.5, r=.4, t='Nissan-GTR-R35-Nismo-006.png'),
    'tire':   dict(c=[.6, .6, .6], m=0, r=.9, t='Nissan-GTR-R35-Nismo-001.png'),
}
# 元の材質 -> (仕上がりの材質, 車体での残すポリゴン数の目安)
BODY = {
    'CarpaintMetallicBlack': ('paint', 30000), 'CarpaintGlossBlack': ('paint', 6000), 'PianoBlack': ('paint', 200),
    'CarpaintMetallicDarkGrey': ('grey', 3500), 'CarpaintMatteBlack': ('black', 22000), 'blackmatt2b': ('black', 10000),
    'mattblack': ('black', 600), 'gloassygreyishblackmat': ('black', 120), 'CarbonFiberBlack': ('carbon', 10000),
    'CarbonFiberBlackmatte': ('carbon', 800), 'chrome_a': ('chrome', 4000), 'chrome_b': ('chrome', 4500),
    'whitemat': ('chrome', 1500), 'gloassywhitemat': ('white', 1500), 'goldstripe': ('gold', 3000),
    'redg': ('red', 2500), 'redlogo': ('red', 2500), 'redlogob': ('red', 1200), 'Leather_all': ('seat', 4000),
    'headlight': ('head', 700), 'taillight': ('tail', 1500), 'PlasticGlassWhitewindshield': ('glass', 4000),
    'PlasticGlassWhite': ('lens', 2000), 'PlasticGlassRed': ('redlens', 3000), 'plate': ('plate', 36),
}
WHEEL = {'tirerubber': ('tire', 4000), 'CarpaintMetallicGoldenYellow': ('wheel', 2400), 'chrome_a': ('chrome', 700),
         'blackglossmat': ('black', 94), 'disc': ('disc', 400), 'brakedisc': ('grey', 400)}
CLEAR = {'glass', 'lens', 'redlens'}

bpy.ops.wm.open_mainfile(filepath=src)
log('読み込み')

def pieces(obj, table, origin):
    """材質ごとに分け、頂点をまとめてから減らす。返すのは three.js の向き(x, z, -y)の面"""
    me = obj.data
    me.calc_loop_triangles(); tri = me.loop_triangles; n = len(tri)
    mi = np.empty(n, np.int32); tri.foreach_get('material_index', mi)
    vi = np.empty(n * 3, np.int32); tri.foreach_get('vertices', vi); vi = vi.reshape(-1, 3)
    li = np.empty(n * 3, np.int32); tri.foreach_get('loops', li)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    uv = None
    if me.uv_layers:
        uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)[li].reshape(-1, 3, 2)
    W = np.array(obj.matrix_world, np.float32); co = co @ W[:3, :3].T + W[:3, 3] - np.array(origin, np.float32)
    res = []
    for i, mat in enumerate(me.materials):
        name = mat.name
        if name not in table: raise SystemExit(f'知らない材質: {mat.name}')
        kind, goal = table[name]
        f = vi[mi == i]
        if not len(f): continue
        # 5桁(0.01mm)で同じ位置の頂点をまとめる
        used, inv = np.unique(f, return_inverse=True); p = co[used]
        _, first, weld = np.unique(np.round(p * 1e5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        f2 = weld.reshape(-1)[inv.reshape(-1)].reshape(-1, 3)
        ok = (f2[:, 0] != f2[:, 1]) & (f2[:, 1] != f2[:, 2]) & (f2[:, 0] != f2[:, 2])
        m = bpy.data.meshes.new('p'); m.from_pydata(p[first].tolist(), [], f2[ok].tolist())
        if uv is not None and 't' in MATS[kind]:
            m.uv_layers.new(name='u').data.foreach_set('uv', uv[mi == i][ok].reshape(-1))
        o = bpy.data.objects.new('p', m); bpy.context.scene.collection.objects.link(o)
        if len(m.polygons) > goal:
            d = o.modifiers.new('d', 'DECIMATE'); d.ratio = goal / len(m.polygons); d.use_collapse_triangulate = True
        m2 = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(o)
        m2.shade_smooth(); m2.set_sharp_from_angle(angle=math.radians(38)); m2.calc_loop_triangles()
        k = len(m2.polygons)
        F = np.empty(k * 3, np.int32); m2.loops.foreach_get('vertex_index', F)
        C = np.empty(len(m2.vertices) * 3, np.float32); m2.vertices.foreach_get('co', C); C = C.reshape(-1, 3)
        N = np.empty(k * 9, np.float32); m2.corner_normals.foreach_get('vector', N)
        U = None
        if m2.uv_layers: U = np.empty(k * 6, np.float32); m2.uv_layers[0].data.foreach_get('uv', U); U = U.reshape(-1, 3, 2)
        rot = lambda v: np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)
        res.append(dict(mat=kind, src=name, was=len(f), p=rot(C[F].reshape(-1, 3, 3)), n=rot(N.reshape(-1, 3, 3)), u=U))
    return res

O = bpy.data.objects
bpy.context.view_layer.update()
body = pieces(O['Body'], BODY, (0, 0, 0)); log('車体を軽量化')
for k in ('Ft.L', 'Ft.R', 'Bk.L', 'Bk.R'): body += pieces(O['WheelBrake.' + k], WHEEL, (0, 0, 0))

# 元のモデルは後ろ窓が鏡の材質で、白く光ってしまう。その範囲だけ窓ガラスにする
for q in [q for q in body if q['mat'] == 'chrome']:
    c = q['p'].mean(1); win = (np.abs(c[:, 0]) < .75) & (c[:, 1] > 1.0) & (c[:, 2] < -.7) & (c[:, 2] > -1.75)
    if win.any():
        log('後ろ窓', q['src'], int(win.sum()))
        body.append(dict(q, mat='glass', p=q['p'][win], n=q['n'][win])); q['p'], q['n'] = q['p'][~win], q['n'][~win]

# 外のどの方向からも見えない面を捨てる。ガラスは透けるので、遮るものに数えない
solid = np.concatenate([q['p'] for q in body if q['mat'] not in CLEAR])
bvh = BVHTree.FromPolygons(solid.reshape(-1, 3).tolist(), np.arange(len(solid) * 3).reshape(-1, 3).tolist(), all_triangles=True)
dirs = []
for el, num in ((-8, 8), (6, 12), (25, 10), (50, 7), (85, 1)):
    for i in range(num):
        a = (i + .5 * (num % 2)) / num * 2 * math.pi; e = math.radians(el)
        dirs.append(Vector((math.cos(e) * math.sin(a), math.sin(e), math.cos(e) * math.cos(a))))
def seen(t):
    c = t.mean(0)
    for s in (c, t[0] * .8 + c * .2, t[1] * .8 + c * .2, t[2] * .8 + c * .2):
        s = Vector(s.tolist())
        for i, d in enumerate(dirs):
            if bvh.ray_cast(s + d * .0015, d)[0] is None:
                dirs.insert(0, dirs.pop(i)) # 隣の面も同じ方向から見えることが多い
                return True
    return False
for q in body:
    keep = np.fromiter((seen(t) for t in q['p']), bool, len(q['p']))
    log(q['src'], q['was'], '->', len(keep), '->', int(keep.sum()))
    q['p'], q['n'] = q['p'][keep], q['n'][keep]
    if q['u'] is not None: q['u'] = q['u'][keep]

parts = [('body', [0, 0, 0], body)]; wheels = []
CHILD = {'Ft.L': '012.001', 'Ft.R': '012', 'Bk.L': '007.001', 'Bk.R': '007'}
for side in 'LR':
    w = O['Wheel.Ft.' + side]; at = w.matrix_world.translation
    parts.append(('wheel' + side, None, pieces(w, WHEEL, at) + pieces(O['Nissan GTR R35 Nismo-' + CHILD['Ft.' + side]], WHEEL, at)))
for k in CHILD:
    t = O['Wheel.' + k].matrix_world.translation
    wheels.append(dict(mesh='wheel' + k[-1], front=k[0] == 'F', at=[round(t.x, 4), round(t.z, 4), round(-t.y, 4)]))

# ---- 書き出し: 位置は int16、向きは int8、模様の座標は float32。材質ごとに1つにまとめる
blob = bytearray(); groups = []; total = 0
def put(a):
    while len(blob) % 4: blob.append(0)
    at = len(blob); blob.extend(a.tobytes()); return at
for name, _, ps in parts:
    for kind in MATS:
        qs = [q for q in ps if q['mat'] == kind and len(q['p'])]
        if not qs: continue
        p = np.concatenate([q['p'] for q in qs]).reshape(-1, 3); nn = np.concatenate([q['n'] for q in qs]).reshape(-1, 3)
        tex = 't' in MATS[kind]
        u = np.concatenate([q['u'] for q in qs]).reshape(-1, 2) if tex else np.zeros((len(p), 2), np.float32)
        half = float(np.abs(p).max()) + 1e-4
        P = np.round(p / half * 32767).astype(np.int16); N = np.round(nn * 127).astype(np.int8)
        key = np.concatenate([P.astype(np.int32), N.astype(np.int32), np.round(u * 8192).astype(np.int32)], 1)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        # 使う順に並べ直すと圧縮が効く
        inv = inv.reshape(-1)
        _, seen_at = np.unique(inv, return_index=True); rank = np.argsort(np.argsort(seen_at))
        idx = rank[inv]; pick = first[np.argsort(seen_at)]
        I = idx.astype(np.uint16 if len(pick) < 65536 else np.uint32)
        g = dict(part=name, mat=kind, half=half, nv=len(pick), ni=len(I), p=put(P[pick]), n=put(N[pick]), i=put(I))
        if kind == 'plate': u = u * [1, 2.77]
        if tex: g['u'] = put(u[pick].astype(np.float32))
        groups.append(g); total += len(I) // 3
tex = {}
for t in {m['t'] for m in MATS.values() if 't' in m}:
    im = next(i for i in bpy.data.images if i.name == t); w, h = im.size
    s = bpy.context.scene.render.image_settings; s.file_format = 'WEBP'; s.quality = 82; s.color_mode = 'RGB'
    bpy.context.scene.view_settings.view_transform = 'Standard'
    f = bpy.app.tempdir + 'car.webp'
    if t != 'plate.jpg': im.scale(256, 256)
    im.save_render(f); data = np.frombuffer(open(f, 'rb').read(), np.uint8); tex[t] = [put(data), len(data)]
head = json.dumps(dict(v=1, mats=MATS, groups=groups, wheels=wheels, tex=tex), separators=(',', ':')).encode()
head += b' ' * (-(len(head) + 4) % 4)
raw = len(head).to_bytes(4, 'little') + head + bytes(blob)
z = zlib.compressobj(9, zlib.DEFLATED, -15); packed = z.compress(raw) + z.flush()
# そのままでは開けないよう、鍵つきの乱数列(xorshift32)を重ねる。読む側は car.js
n = -(-len(packed) // 4); ks = np.empty(n, np.uint32); x = 0x5233351D
for i in range(n):
    x ^= (x << 13) & 0xffffffff; x ^= x >> 17; x ^= (x << 5) & 0xffffffff; ks[i] = x
data = np.frombuffer(packed, np.uint8) ^ np.frombuffer(ks.astype('<u4').tobytes(), np.uint8)[:len(packed)]
open(out, 'wb').write(data.tobytes())
log('完成', total, 'ポリゴン', len(groups), 'グループ', round(len(data) / 1e6, 2), 'MB', json.dumps(wheels))
