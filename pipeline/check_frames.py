"""Run the exported models on photos and draw crop | match pairs. usage: python check_frames.py <models_dir> <raw> <img_dir> <out.jpg> frames..."""
import sys, json, pathlib, numpy as np, cv2, onnxruntime as ort
from common import load_products
M, raw, img, out, fs = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5:]
c = json.loads((M / 'config.json').read_text()); D = ort.InferenceSession(str(M / 'detect.onnx')); E = ort.InferenceSession(str(M / 'embed.onnx'))
rows = np.fromfile(M / 'index_rows.bin', np.int32); I = np.fromfile(M / 'index.bin', np.int8).reshape(-1, c['dim']).astype(np.float32) * c['scale']; P = load_products(raw); G = {g['groupId']: g['name'] for k in (3, 85) for g in json.load(open(f'{raw}/groups_{k}.json', encoding='utf8'))}
def finder(im):
    h, w = im.shape[:2]; s = min(288 / w, 512 / h); ox, oy = (288 - w * s) / 2, (512 - h * s) / 2; t = np.zeros((512, 288, 3), np.uint8); r = cv2.resize(im, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA); t[int(oy):int(oy) + r.shape[0], int(ox):int(ox) + r.shape[1]] = r
    hm, cr = D.run(None, {'image': (t.transpose(2, 0, 1)[None] / 255).astype(np.float32)}); hm = hm[0, 0]; pk = (cv2.dilate(hm, np.ones((3, 3))) == hm) & (hm > c['detect'])
    return [(hm[y, x], (cr[0, :, y, x].reshape(4, 2) + [x + .5, y + .5]) * 8 / s - [ox / s, oy / s]) for y, x in zip(*np.where(pk))]
if __name__ == '__main__':
    R = []; cells = []
    for f in fs:
        im = cv2.imread(f)[:, :, ::-1]; v = im.copy(); q = sorted(finder(im), key=lambda t: (round(t[1][:, 1].mean() / 260), t[1][:, 0].mean()))
        for n, (s, p) in enumerate(q):
            cv2.polylines(v, [p.astype(np.int32)], 1, (0, 255, 0), 4); cv2.circle(v, tuple(int(a) for a in p[0]), 10, (255, 0, 0), -1)
            if (p < -30).any() or (p[:, 0] > im.shape[1] + 30).any() or (p[:, 1] > im.shape[0] + 30).any(): continue
            wp = cv2.warpPerspective(im, cv2.getPerspectiveTransform(p.astype(np.float32), np.float32([[0, 0], [160, 0], [160, 224], [0, 224]])), (160, 224), flags=cv2.INTER_AREA); e = E.run(None, {'image': (wp.transpose(2, 0, 1)[None] / 255).astype(np.float32)})[0][0]
            z = I @ e; o = np.argsort(-z)[:3]; k = P[int(rows[o[0]])]; m = cv2.imread(f"{img}/{rows[o[0]]}.jpg")[:, :, ::-1]; cell = np.full((262, 326, 3), 255, np.uint8); cell[:224, :160] = wp; cell[:224, 164:324] = cv2.resize(m, (160, 224))
            cv2.putText(cell, f"{z[o[0]]:.2f} {z[o[1]]:.2f} {k['name'][:26].encode('ascii', 'ignore').decode()}", (2, 240), 0, .42, (0, 0, 0), 1); cv2.putText(cell, G[k['groupId']][:40].encode('ascii', 'ignore').decode(), (2, 256), 0, .38, (90, 90, 90), 1); cells.append(cell)
        R.append(cv2.resize(v, (405, 720)))
    while len(cells) % 6: cells.append(np.full((262, 326, 3), 255, np.uint8))
    cv2.imwrite(out, np.vstack([np.hstack(cells[i:i + 6]) for i in range(0, len(cells), 6)])[:, :, ::-1]); cv2.imwrite(out.replace('.jpg', '_found.jpg'), np.hstack(R)[:, :, ::-1])
