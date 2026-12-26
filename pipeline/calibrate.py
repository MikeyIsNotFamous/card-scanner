"""Pick confidence thresholds. usage: python calibrate.py <work> <models_dir>"""
import sys, json, glob, random, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F
from train_embed import Net, SIZE; from augment import degrade
work, M = sys.argv[1:3]; sd = torch.load(f'{work}/embed.pt'); net = Net(); net.r = nn.Conv2d(sd['r.weight'].shape[1], 64, 1); net.load_state_dict(sd); net.cuda().eval(); torch.manual_seed(5); random.seed(5)
B = torch.from_numpy(np.load(f'{work}/bank.npy')).cuda(); rows = np.load(f'{work}/bank_rows.npy'); X = np.load(f'{work}/cards.npy', mmap_mode='r')
sp = torch.from_numpy(np.fromfile(f'{M}/special.bin', np.uint8)[:len(rows)]).cuda().float()
def T(k): return F.interpolate(torch.from_numpy(X[rows[k]]).permute(0, 3, 1, 2).cuda().float() / 255, (28, 20), mode='area').flatten(1)
N = 6000; q = np.sort(np.random.default_rng(5).choice(len(rows), N, False)); S = {1: [], 3: []}; ok = {1: [], 3: []}; ex = {1: 0, 3: 0}; self_ = []
with torch.no_grad():
    for i in range(0, N, 200):
        j = q[i:i + 200]; im = torch.from_numpy(X[rows[j]]).permute(0, 3, 1, 2).cuda().float() / 255; e = [net(degrade(im, SIZE, .8)) for _ in range(3)]; tj = torch.as_tensor(j, device='cuda')
        for n in (1, 3):
            v = F.normalize(sum(e[:n]), dim=1); s, p = (v @ B.T).max(1); a = F.normalize(T(j) - T(j).mean(1, keepdim=True), dim=1); b = T(p.cpu().numpy()); b = F.normalize(b - b.mean(1, keepdim=True), dim=1)
            good = (p == tj) | ((a * b).sum(1) > .97); S[n] += s.tolist(); ok[n] += good.tolist(); ex[n] += (p == tj).sum().item()
        self_ += (e[0] * B[tj]).sum(1).tolist()
    neg = []
    for f in sorted(glob.glob(f'{work}/coco/val2017/*.jpg'))[:1000]:
        im = cv2.imread(f)[:, :, ::-1]; h, w = im.shape[:2]; k = random.uniform(.25, .6) * h; y, x = random.uniform(0, h - k), random.uniform(0, max(1, w - k / 1.4)); neg.append(cv2.resize(im[int(y):int(y + k), int(x):int(x + k / 1.4)], (160, 224)))
    neg = torch.from_numpy(np.stack(neg)).permute(0, 3, 1, 2).float() / 255; ns = torch.cat([(net(neg[i:i + 250].cuda()) @ B.T).max(1).values for i in range(0, 1000, 250)]).cpu().numpy()
for n in (1, 3):
    s, g = np.array(S[n]), np.array(ok[n]); print(f'{n} look(s): exact {ex[n]/N:.3f} same art {g.mean():.4f}')
    for t in (.3, .35, .4, .45, .5, .55, .6, .65, .7): print(f'  >= {t}: shows {np.mean(s >= t):.3f} of cards, wrong art {np.mean(~g[s >= t]):.4f}, non-cards let through {np.mean(ns >= t):.4f}')
print('same card re-look, 1/5/50 percentile', np.percentile(self_, [1, 5, 50]).round(3), ' non-card 50/99/max', np.percentile(ns, [50, 99, 100]).round(3))
