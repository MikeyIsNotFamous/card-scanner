"""Decode all pictures into one array + find same-picture groups. usage: python pack_images.py <img_dir> <work>"""
import sys, glob, os, numpy as np, cv2, concurrent.futures as cf
src, work = sys.argv[1:3]
H, W = 256, 184
fs = sorted(glob.glob(f'{src}/*.jpg'), key=lambda f: int(os.path.basename(f)[:-4]))
arr = np.lib.format.open_memmap(f'{work}/cards.npy', 'w+', np.uint8, (len(fs), H, W, 3))
ok = np.zeros(len(fs), bool)
def one(k):
    im = cv2.imdecode(np.fromfile(fs[k], np.uint8), 1)
    if im is None: return
    h, w = im.shape[:2]
    if not 1.2 < h / w < 1.6: return      # sideways / jumbo / non-card pictures
    arr[k] = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]; ok[k] = True
with cf.ThreadPoolExecutor() as ex: list(ex.map(one, range(len(fs))))
ids = np.array([int(os.path.basename(f)[:-4]) for f in fs])
np.save(f'{work}/ids.npy', ids); np.save(f'{work}/ok.npy', ok)
print(len(fs), 'pictures,', ok.sum(), 'usable')
