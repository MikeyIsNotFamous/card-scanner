"""Train the look-alike check: a small network that turns a card into a grid of cells, so that two cards with the same art
(stamped and plain, reprint and original) can be compared only where their pictures differ. twins.py stores what it says about every look-alike.
usage: python train_detail.py <pictures folder, product id .jpg, 400 wide> <pairs.npy> <index_rows.bin> <out.pt> <minutes> [<scans folder> <scans.json>] [continue]
pairs.npy: rows a, b, similarity, same name. scans.json: {"file": [product id or 0, 1 if kept for testing]}, real cards to learn from"""
import sys, time, math, json, random, threading, queue, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F, timm
from concurrent.futures import ThreadPoolExecutor
from augment import degrade
cv2.setNumThreads(0)
H, W, CD, K = 448, 320, 16, 12                       # cells are 16 px: a grid of 28 x 20
class Detail(nn.Module):
    def __init__(s, pretrained=True):
        super().__init__(); s.b = timm.create_model('mobilenetv4_conv_small.e2400_r224_in1k', pretrained=pretrained, features_only=True, out_indices=(2, 3))
        s.u = nn.Conv2d(64, 64, 2, 2); s.h = nn.Sequential(nn.Conv2d(160, 96, 1), nn.BatchNorm2d(96), nn.ReLU(), nn.Conv2d(96, 96, 3, 1, 1, groups=96), nn.BatchNorm2d(96), nn.ReLU(), nn.Conv2d(96, CD, 1)); s.t = nn.Parameter(torch.tensor(1.))
        s.register_buffer('m', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); s.register_buffer('s_', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(s, x):
        a, b = s.b((x - s.m) / s.s_); return F.normalize(s.h(torch.cat([s.u(a), b], 1)).float(), dim=1)
def near(Q, R):
    """best agreement of each reference cell with the query cells around it, since the outline of a card is never exact"""
    B, C, h, w = Q.shape; return (F.unfold(Q, 3, padding=1).view(B, C, 9, h * w) * R.flatten(2)[:, :, None]).sum(1).max(1).values
def compare(Q, A, B, k=K):
    """> 0: the query looks like A, < 0: like B. Only the k cells where A and B differ most count."""
    d = (A - B).pow(2).sum(1).flatten(1); i = d.topk(k).indices; return (near(Q, A) - near(Q, B)).gather(1, i).sum(1), d.gather(1, i).mean(1)
def read(f):
    im = cv2.imdecode(np.fromfile(f, np.uint8), 1); h, w = im.shape[:2]
    if 1.2 < w / h < 1.6: im = cv2.rotate(im, cv2.ROTATE_90_CLOCKWISE)
    return cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]
def stamp(im, other):
    """print something extra on a card: words, or a round or square cut-out of another picture"""
    im = im.copy(); w = random.randint(22, 110); x, y = random.randint(4, W - w - 4), random.randint(10, H - 60)
    if random.random() < .55:
        t = random.choice(['STAFF', 'PRERELEASE', 'LEAGUE', 'WINNER', 'E3', '1', '25', 'PLAY!', 'WORLDS', 'GameStop', 'CHAMPION', 'TOP 8', 'EB', '%03d/%03d' % (random.randint(1, 200), random.randint(50, 200)), ''.join(random.choices('ABCDEFGHKLMNPRSTUVWXYZ', k=random.randint(2, 9)))])
        f = random.choice([0, 2, 3, 4, 7]); th = random.randint(1, 3); (a, b), _ = cv2.getTextSize(t, f, 1, th); s = w / a; c = tuple(int(v) for v in random.choice([(230, 200, 90), (225, 225, 230), (20, 20, 20), (200, 30, 30), tuple(np.random.randint(0, 256, 3))]))
        m = np.zeros((H, W), np.uint8); cv2.putText(m, t, (x, y + int(b * s)), f, s, 255, th, cv2.LINE_AA); al = (m / 255. * random.uniform(.55, 1))[..., None]; return (im * (1 - al) + np.array(c) * al).astype(np.uint8)
    h = int(w * random.uniform(.5, 1.2)); h = min(h, H - y - 2); sx, sy = random.randint(0, W - w), random.randint(0, H - h); p = other[sy:sy + h, sx:sx + w]; m = np.zeros((h, w), np.uint8)
    cv2.ellipse(m, (w // 2, h // 2), (w // 2 - 1, h // 2 - 1), 0, 0, 360, 255, -1) if random.random() < .5 else cv2.rectangle(m, (1, 1), (w - 2, h - 2), 255, -1); al = (m / 255. * random.uniform(.6, 1))[..., None]; im[y:y + h, x:x + w] = im[y:y + h, x:x + w] * (1 - al) + p * al; return im
def tone(x):
    """two catalog pictures often differ in colour and sharpness alone: that must never count as a difference"""
    B, d = len(x), x.device; r = lambda a, b, c=1: torch.rand(B, c, 1, 1, device=d) * (b - a) + a; x = x.clamp(1e-3, 1) ** r(.75, 1.35) * r(.88, 1.12, 3) * r(.8, 1.15); g = x.mean(1, keepdim=True); x = g + (x - g) * r(.6, 1.25)
    return torch.lerp(x, F.avg_pool2d(F.pad(x, (1,) * 4, mode='replicate'), 3, 1), r(0, 1)).clamp(0, 1)
if __name__ == '__main__':
    pics, pairs, rowf, out, mins = sys.argv[1], np.load(sys.argv[2]), np.fromfile(sys.argv[3], np.int32), sys.argv[4], float(sys.argv[5]); import os
    have = {int(f[:-4]) for f in os.listdir(pics)}; ok = np.array([r in have for r in rowf]); pairs = pairs[ok[pairs[:, 0]] & ok[pairs[:, 1]]]; hot = pairs[pairs[:, 2] > 900]; print('pairs', len(pairs), 'close', len(hot))
    nb = {}; [(nb.setdefault(int(rowf[a]), []).append(int(rowf[b])), nb.setdefault(int(rowf[b]), []).append(int(rowf[a]))) for a, b, *_ in pairs]
    sc = json.load(open(sys.argv[7])) if len(sys.argv) > 7 else {}; sd = sys.argv[6] + '/' if sc else ''; T = [(f, p) for f, (p, h) in sc.items() if p and not h and p in nb and p in have]; print('scans with a known card', len(T))
    pic = lambda i: read(f'{pics}/{i}.jpg'); scan = lambda f: cv2.resize(cv2.imread(sd + f)[20:802, 20:580], (W, H), interpolation=cv2.INTER_AREA)[:, :, ::-1]; BS = 40
    def one(_):
        while True:
            try:
                r = random.random()
                if T and r < .25: f, p = random.choice(T); return scan(f), pic(p), pic(random.choice(nb[p])), 1
                a, b = (int(rowf[v]) for v in random.choice(hot if random.random() < .6 else pairs)[:2]); A = pic(a)
                if r < .6: B = stamp(A, pic(b)); return (A, A, B, 0) if random.random() < .5 else (B, B, A, 0)
                return (A, A, pic(b), 0) if random.random() < .5 else (lambda B: (B, B, A, 0))(pic(b))
            except Exception as e: err.append(str(e))
    err = []; Q_ = queue.Queue(10); ex = ThreadPoolExecutor(11)
    def feed():
        while True:
            l = list(ex.map(one, range(BS))); Q_.put([torch.from_numpy(np.stack([v[k] for v in l])) for k in range(3)])
    for _ in range(2): threading.Thread(target=feed, daemon=True).start()
    D = 'cuda'; torch.backends.cudnn.benchmark = True; net = Detail().to(D); more = 'continue' in sys.argv; net.load_state_dict(torch.load(out)) if more else None; opt = torch.optim.AdamW([{'params': net.b.parameters(), 'lr': 7e-4}, {'params': [p for n, p in net.named_parameters() if not n.startswith('b.')], 'lr': 2e-3}], weight_decay=.02); base = [g['lr'] for g in opt.param_groups]; ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    gs = torch.amp.GradScaler(); up = lambda x: x.to(D, non_blocking=True).permute(0, 3, 1, 2).contiguous().float() / 255; t0 = last = time.time(); step = 0; log = []
    while (p := (time.time() - t0) / 60 / mins) < 1:
        for g, l in zip(opt.param_groups, base): g['lr'] = l * (.5 if more else 1) * min(1, (step + 1) / 200) * (.5 + .5 * math.cos(math.pi * p) + .01)
        q, a, b = (up(x) for x in Q_.get())
        with torch.no_grad(): q = degrade(q, (H, W), random.uniform(.3, .9), 110); a, b = tone(a), tone(b)
        with torch.autocast(D, torch.float16): fq, fa, fb = net(q), net(a), net(b)
        s, d = compare(fq, fa, fb); see = (F.avg_pool2d((a - a.mean((2, 3), keepdim=True)) - (b - b.mean((2, 3), keepdim=True)), 8).abs().mean(1).flatten(1).max(1).values > .05).float()   # the same picture twice teaches nothing
        loss = (F.softplus(-s * net.t.exp()) * see).sum() / see.sum().clamp(1)
        opt.zero_grad(set_to_none=True); gs.scale(loss).backward(); gs.unscale_(opt); nn.utils.clip_grad_norm_(net.parameters(), 5); gs.step(opt); gs.update(); step += 1; log.append((float(loss), float(((s > 0) * see).sum() / see.sum())))
        with torch.no_grad():
            for k, v in net.state_dict().items(): ema[k].lerp_(v, .003) if v.is_floating_point() else ema[k].copy_(v)
        if time.time() - last > 60: last = time.time(); print(f'{(last - t0) / 60:.0f}min step {step} loss/right', np.mean(log, 0).round(3), 'temp', round(float(net.t.exp()), 2), 'bad files', len(err), flush=True); log = []
    torch.save(ema, out); net.load_state_dict(ema); net.cpu().eval(); torch.onnx.export(net, torch.rand(1, 3, H, W), out.replace('.pt', '.onnx'), input_names=['image'], output_names=['cells'], opset_version=17, dynamo=False); print('final', step)
