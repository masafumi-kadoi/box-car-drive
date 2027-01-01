"""PLATEAU の壁の写真(最大8192四方)を2048四方に縮め、tex/ に書き出す。

iPhone では元の大きさのまま展開するとメモリが足りないため。結果は gh-pages ブランチに置く。
使い方: python3 make_textures.py 出力フォルダ   (要 Pillow)
"""
import concurrent.futures as cf, io, json, os, re, struct, sys, urllib.request
from PIL import Image

Image.MAX_IMAGE_PIXELS = 8192 * 8192 + 1
LIMIT = 2048

def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(url, timeout=60) as r: return r.read()
        except OSError:
            if i == 3: raise

def key(b):  # main.js の textureKey と同じ計算
    h, step = 2166136261, max(1, len(b) // 1024)
    for i in range(0, len(b), step): h = (h ^ b[i]) * 16777619 & 0xffffffff
    return f'{len(b)}-{h:08x}'

def work(url, out):
    b = get(url)
    if b[:4] != b'b3dm': return 0
    s = 28 + sum(struct.unpack('<4I', b[12:28])); n = struct.unpack('<I', b[s + 12:s + 16])[0]
    g, start, made = json.loads(b[s + 20:s + 20 + n]), s + 28 + n, 0
    for im in g.get('images', []):
        v = g['bufferViews'][im['bufferView']]; o = start + v.get('byteOffset', 0); raw = b[o:o + v['byteLength']]
        img = Image.open(io.BytesIO(raw))
        if max(img.size) <= LIMIT: continue
        path = os.path.join(out, key(raw) + '.webp')
        if not os.path.exists(path): img.convert('RGB').resize([max(1, x * LIMIT // max(img.size)) for x in img.size], Image.BOX).save(path, quality=72)
        made += 1
    return made

def main(out):
    os.makedirs(out, exist_ok=True); urls = []
    for w in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'wards.json'))).values():
        if 'lod2' not in w: continue
        def walk(t):
            c = t.get('content')
            if c: urls.append(re.sub(r'[^/]*$', '', w['lod2']) + (c.get('uri') or c.get('url')))
            for k in t.get('children', []): walk(k)
        walk(json.loads(get(w['lod2']))['root'])
    with cf.ProcessPoolExecutor(4) as ex: made = sum(ex.map(work, urls, [out] * len(urls)))
    print(len(urls), 'タイル /', made, '枚')

if __name__ == '__main__': main(sys.argv[1])
