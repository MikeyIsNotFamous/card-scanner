"""twins.bin: for every group of cards with nearly the same picture, the few cells where they differ, and what each card shows there.
The phone compares a card with its look-alikes only in those cells. usage (full build): python twins.py <raw_dir> <pictures 400 wide> <models_dir>
Layout: int32 N, groups, K, D | uint16 group of each index row (65535: no look-alikes) | uint16 cells[groups][K] | for each row in a group, in row order: K x D values, 4 bits each"""
import sys, json, re, pathlib, urllib.request, collections, heapq, numpy as np, cv2, onnxruntime as ort, concurrent.futures as cf
K, D, H, W, NONE = 16, 16, 448, 320, 65535; CLOSE, SAME = .94, .7        # same picture under any name, or the same name and a similar picture
base = lambda n: re.sub(r'[^a-z0-9]', '', re.sub(r'\(.*?\)|\[.*?\]| - .*$', '', n.lower()))
class Cells:
    def __init__(s, M, pics):
        o = ort.SessionOptions(); o.intra_op_num_threads = 1; s.net = ort.InferenceSession(str(pathlib.Path(M) / 'detail.onnx'), o); s.dir = pathlib.Path(pics); s.dir.mkdir(parents=True, exist_ok=True)
    def __call__(s, i):
        """the whole grid of one catalog picture, or None"""
        f = s.dir / f'{i}.jpg'
        try:
            if f.exists(): im = cv2.imdecode(np.fromfile(f, np.uint8), 1)
            else:
                b = urllib.request.urlopen(urllib.request.Request(f'https://tcgplayer-cdn.tcgplayer.com/product/{i}_400w.jpg', headers={'User-Agent': 'CardScanner/1.0'}), timeout=30).read(); im = cv2.imdecode(np.frombuffer(b, np.uint8), 1)
                if im is not None: f.write_bytes(b)       # some products answer with an error page
            h, w = im.shape[:2]
            if 1.2 < w / h < 1.6: im = cv2.rotate(im, cv2.ROTATE_90_CLOCKWISE)
            im = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]; return s.net.run(['cells'], {'image': (im.transpose(2, 0, 1)[None] / 255).astype(np.float32)})[0][0].reshape(D, -1).T.astype(np.float16)
        except Exception: return None
def choose(F):
    """the K cells that best tell every pair in a group apart"""
    F = F.astype(np.float32); x, y = np.triu_indices(len(F), 1); d = ((F[x] - F[y]) ** 2).sum(2); got = np.zeros(len(d)); out = []
    for _ in range(K): g = (d / (.3 + got)[:, None] ** 1.5).sum(0); g[out] = -1; c = int(g.argmax()); out.append(c); got += d[:, c]
    return np.array(out, np.uint16)
pack = lambda f: (lambda q: q[..., ::2] | q[..., 1::2] << 4)((np.clip(np.round(np.asarray(f, np.float32) * 10), -7, 7).astype(np.int8) + 8).astype(np.uint8))      # 0.1 steps, two values to a byte
def save(M, L, cells, feat):
    with open(pathlib.Path(M) / 'twins.bin', 'wb') as f: np.array([len(L), len(cells), K, D], np.int32).tofile(f); np.asarray(L, np.uint16).tofile(f); (np.zeros(1, np.uint16) if len(L) % 2 else np.zeros(0, np.uint16)).tofile(f); np.asarray(cells, np.uint16).tofile(f); np.asarray(feat, np.uint8).tofile(f)
def load(M):
    b = (pathlib.Path(M) / 'twins.bin').read_bytes(); n, g, k, d = np.frombuffer(b, np.int32, 4); o = 16; L = np.frombuffer(b, np.uint16, n, o).copy(); o += 2 * (n + n % 2); c = np.frombuffer(b, np.uint16, g * k, o).reshape(g, k).copy(); o += 2 * g * k
    return L, c, np.frombuffer(b, np.uint8, offset=o).reshape(-1, k, d // 2).copy()
def near(X, names, rows):
    """for each asked row: other rows that could be mistaken for it, most alike first"""
    for a in range(0, len(rows), 1024):
        r = rows[a:a + 1024]; S = X[r] @ X.T
        for i, s in zip(r, S): j = np.where(s > SAME)[0]; j = j[(j != i) & ((s[j] > CLOSE) | (names[j] == names[i]))]; yield i, j[np.argsort(-s[j])], s
def add(M, pics, X, names, ids, new):
    """newly added index rows join the group of the card they look like"""
    L, cells, feat = load(M); L = np.concatenate([L, np.full(len(ids) - len(L), NONE, np.uint16)]); cells = list(cells); F = dict(zip(np.where(L != NONE)[0].tolist(), feat)); net = Cells(M, pics); n = 0
    for i, j, _ in near(X, names, np.array(new, int)):
        if not len(j) or (g := net(ids[i])) is None: continue
        k = next((k for k in j if L[k] != NONE), None)
        if k is None:
            if (h := net(ids[j[0]])) is None or len(cells) >= NONE: continue
            c = choose(np.stack([g, h])); L[j[0]] = len(cells); cells.append(c); k = j[0]; F[int(k)] = pack(h[c])
        L[i] = L[k]; F[int(i)] = pack(g[cells[L[k]]]); n += 1
    save(M, L, cells, np.stack([F[i] for i in sorted(F)])); return n
def index(M, P):
    M = pathlib.Path(M); ids = np.fromfile(M / 'index_rows.bin', np.int32).tolist(); X = np.fromfile(M / 'index.bin', np.int8).reshape(len(ids), -1).astype(np.float32); X /= np.linalg.norm(X, axis=1, keepdims=True); return ids, X, np.array([base(P[i]['name']) if i in P else f'?{i}' for i in ids])
if __name__ == '__main__':
    from common import load_products
    raw, pics, M = sys.argv[1:4]; ids, X, names = index(M, load_products(raw)); A = {i: set(j.tolist()) for i, j, _ in near(X, names, np.arange(len(ids)))}; net = Cells(M, pics); want = [i for i, v in A.items() if v]
    with cf.ThreadPoolExecutor(14) as ex: F = {i: f for i, f in zip(want, ex.map(lambda i: net(ids[i]), want)) if f is not None}
    L = np.full(len(ids), NONE, np.uint16); h = [(-len(v), i) for i, v in A.items() if v]; heapq.heapify(h); cells = []                     # the card with the most look-alikes starts a group, and so on
    while h:
        n, i = heapq.heappop(h)
        if L[i] != NONE or i not in F: continue
        r = [j for j in A[i] if L[j] == NONE and j in F]
        if len(r) != -n:
            if r: heapq.heappush(h, (-len(r), i))
            continue
        g = [i, *r]; L[g] = len(cells); cells.append(choose(np.stack([F[j] for j in g])))
    R = np.where(L != NONE)[0]; save(M, L, cells, np.stack([pack(F[int(i)][cells[L[i]]]) for i in R])); print('look-alike groups', len(cells), 'cards', len(R), 'MB', (pathlib.Path(M) / 'twins.bin').stat().st_size / 1e6)
