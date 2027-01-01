"""Train the 1st Edition mark detector for English (and other western) cards of 1999-2002. It only ever sees the three places the mark is printed.
usage: python train_first.py <scans folder> <labels.json> <out.onnx> <minutes>     labels.json: {"train": [[file, 1 or 0], ...], "test": [...]}"""
import sys, json, time, math, random, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F
from concurrent.futures import ThreadPoolExecutor
from augment import degrade
H, W, P = 448, 320, 48; SPOTS = ((.102, .55), (.205, .898), (.865, .1))     # under the art, bottom of a trainer, top of an energy
class First(nn.Module):
    def __init__(s):
        super().__init__(); c = lambda a, b, t: [nn.Conv2d(a, b, 3, t, 1), nn.BatchNorm2d(b), nn.ReLU()]
        s.f = nn.Sequential(*c(3, 24, 2), *c(24, 32, 1), *c(32, 48, 2), *c(48, 48, 1), *c(48, 64, 2), *c(64, 64, 1)); s.o = nn.Conv2d(64, 1, 1)
    def forward(s, x): x = (x - x.mean((2, 3), keepdim=True)) / (x.std((1, 2, 3), keepdim=True) + .05); return s.o(s.f(x)).flatten(1).max(1).values
crops = lambda x: torch.cat([x[:, :, (y := round(b * H) - P // 2):y + P, (q := max(0, round(a * W) - P // 2)):q + P] for a, b in SPOTS])
if __name__ == '__main__':
    d, lab, out, mins = sys.argv[1], json.load(open(sys.argv[2])), sys.argv[3], float(sys.argv[4]); ex = ThreadPoolExecutor(12); rd = lambda f: cv2.resize(cv2.imread(f'{d}/{f}')[20:802, 20:580], (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]
    X = {k: (torch.from_numpy(np.stack(list(ex.map(lambda v: rd(v[0]), lab[k])))), torch.tensor([v[1] for v in lab[k]]).float()) for k in lab}; x, y = X['train']; pos, neg = torch.where(y == 1)[0], torch.where(y == 0)[0]; up = lambda v: v.cuda().permute(0, 3, 1, 2).contiguous().float() / 255; print('train', len(pos), len(neg))
    net = First().cuda(); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=.03); t0 = time.time(); n = 0
    while (p := (time.time() - t0) / 60 / mins) < 1:
        opt.param_groups[0]['lr'] = 2e-3 * (.5 + .5 * math.cos(math.pi * p)) + 1e-5; i = torch.cat([pos[torch.randint(len(pos), (24,))], neg[torch.randint(len(neg), (40,))]]); q = degrade(up(x[i]), (H, W), random.uniform(.2, .8), 130); s = net(crops(q)).view(3, -1)
        loss = F.binary_cross_entropy_with_logits(s.max(0).values, y[i].cuda()); opt.zero_grad(); loss.backward(); opt.step(); n += 1
    net.eval(); torch.manual_seed(1); x, y = X['test']
    with torch.no_grad():
        for low in (130, 220): s = torch.cat([sum(net(crops(degrade(up(x[i:i + 64]), (H, W), .5, low))).view(3, -1).max(0).values for _ in range(2)) / 2 for i in range(0, len(x), 64)]).cpu(); print('card at least', low, 'px wide: found / false', {t: (round((s[y == 1] > t).float().mean().item(), 3), round((s[y == 0] > t).float().mean().item(), 4)) for t in (0, 1, 2, 3, 4)}, 'of', int(y.sum()), int((1 - y).sum()))
        print('worst', [lab['test'][i][0] for i in (s * (y == 0) - 99 * (y == 1)).argsort(descending=True)[:8]], [lab['test'][i][0] for i in (s + 99 * (y == 0)).argsort()[:8]])
    net.cpu(); torch.onnx.export(net, torch.rand(3, 3, P, P), out, input_names=['image'], output_names=['first'], opset_version=17, dynamo=False); print('final', n)
