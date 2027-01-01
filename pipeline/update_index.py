"""Add newly released cards to the matcher without retraining, and mark special printings.
usage: python update_index.py <raw_dir> <img_cache> <models_dir>"""
import sys, json, re, glob, pathlib, urllib.request, numpy as np, cv2, onnxruntime as ort, concurrent.futures as cf
import twins; from common import load_products
raw, img, M = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]); img.mkdir(parents=True, exist_ok=True)
cfg = json.loads((M / 'config.json').read_text()); D = cfg['dim']; rows = np.fromfile(M / 'index_rows.bin', np.int32); idx = np.fromfile(M / 'index.bin', np.int8).reshape(-1, D)
P = load_products(raw); G = {g['groupId']: g['name'] for c in (3, 85) for g in json.load(open(f'{raw}/groups_{c}.json', encoding='utf8'))}
have = set(rows.tolist()); new = [i for i, p in P.items() if p['imageCount'] and i not in have]
def upright(i, im):
    """BREAK and LEGEND cards are printed sideways. Turned a quarter they have the shape of any other card."""
    if im is None: return None
    h, w = im.shape[:2]
    if 1.2 < w / h < 1.6 and 'set of' not in P[i]['name'].lower(): return cv2.rotate(im, cv2.ROTATE_90_CLOCKWISE)
    return im if 1.2 < h / w < 1.6 else None
def pic(i):
    f = img / f'{i}.jpg'
    try:
        if not f.exists(): f.write_bytes(urllib.request.urlopen(urllib.request.Request(f'https://tcgplayer-cdn.tcgplayer.com/product/{i}_200w.jpg', headers={'User-Agent': 'CardScanner/1.0'}), timeout=30).read())
        im = upright(i, cv2.imdecode(np.fromfile(f, np.uint8), 1)); return i, cv2.resize(im, (160, 224), interpolation=cv2.INTER_AREA)[:, :, ::-1] if im is not None else None
    except Exception: return i, None
s = ort.InferenceSession(str(M / 'embed.onnx')); add = []
with cf.ThreadPoolExecutor(8) as ex:
    for i, im in ex.map(pic, new):
        if im is not None: add.append((i, s.run(None, {'image': (im.transpose(2, 0, 1)[None] / 255).astype(np.float32)})[0][0]))
if add:
    idx = np.vstack([idx, np.clip(np.round(np.array([v for _, v in add]) / cfg['scale']), -127, 127).astype(np.int8)]); rows = np.concatenate([rows, np.array([i for i, _ in add], np.int32)]); idx.tofile(M / 'index.bin'); rows.tofile(M / 'index_rows.bin')
# Same art, rarer printing: a stamp the camera may miss must not turn a $3 card into a $7,000 one.
NAME = re.compile(r'staff|prerelease|stamp|winner|champion|league|cosmos|exclusive|jumbo|error|misprint|1st place|2nd place|3rd place|top \d|finalist|player|gamestop|toys|burger|e-league|e3|play!|cracked|master ball|poke ball|pokeball|no symbol|shadowless|promo|test|sample|crosshatch|mirror|reverse|holo\)|non-holo|trophy|judge|professor program|worlds', re.I)
SET = re.compile(r'promo|world champ|prize pack|deck exclusive|league|jumbo|miscellaneous|blister|battle academy|shadowless|trick or trade|pop series|my first|first partner|celebrations: classic|classic collection|game classic|tcg classic|trainer kit|mcdonald|burger|best of|kids wb|alternate art|countdown|calendar|starter|deck|half', re.I)
sp = np.array([bool(i in P and (NAME.search(P[i]['name']) or SET.search(G[P[i]['groupId']]))) for i in rows.tolist()], np.uint8)
first = {p['productId'] for f in glob.glob(f'{raw}/3_*_prices.json') for p in json.load(open(f, encoding='utf8')) if p['subTypeName'].startswith('1st')}; (sp | np.array([2 * (i in first) for i in rows.tolist()], np.uint8)).tofile(M / 'special.bin')      # 1: special printing, 2: western card with a 1st Edition, whose mark is big enough to see
joined = twins.add(M, img / 'hi', *(lambda ids, X, names: (X, names, ids))(*twins.index(M, P)), range(len(rows) - len(add), len(rows))) if add else 0
print('added', len(add), 'of', len(new), 'new; index', len(rows), 'special printings', int(sp.sum()), 'joined look-alikes', joined)
