"""Train the condition checker on graded scans made to look like phone photos.
usage: python train_condition.py <folder of 600x822 scans, card at 20..580 x 20..802> <meta.csv> <backgrounds> <out.pt> <minutes>
Each side gives 5 ordered answers: P(better than damaged), P(better than heavily played), ... P(mint). Front and back are averaged."""
import sys, os, re, csv, time, math, glob, random, hashlib, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F, timm
W, H, CUTS = 448, 640, (1.75, 2.75, 4.75, 6.75, 8.75)         # damaged | heavily | moderately | lightly | near mint | mint
def table(meta, folder):
    have = set(os.listdir(folder)); r = []
    for x in csv.DictReader(open(meta, encoding='utf8')):
        m = re.search(r'(\d+(\.5)?)$', x['grade'].strip()); f = x['filename']
        if m and f.endswith('_front.jpg') and f in have and f.replace('_front', '_back') in have: y = x['year'][:4]; r.append((f, float(m[1]), 0 if y <= '2003' else 1 if y <= '2015' else 2))
    held = lambda f: int(hashlib.md5(f.encode()).hexdigest(), 16) % 100 < 9
    return [x for x in r if not held(x[0])], [x for x in r if held(x[0])]
level = lambda g: sum(g > c for c in CUTS)
def mask():
    m = np.zeros((822, 600), np.uint8); r = 26; cv2.rectangle(m, (20 + r, 20), (579 - r, 801), 255, -1); cv2.rectangle(m, (20, 20 + r), (579, 801 - r), 255, -1)
    for p in ((20 + r, 20 + r), (579 - r, 20 + r), (20 + r, 801 - r), (579 - r, 801 - r)): cv2.circle(m, p, r, 255, -1)
    return m
def look(im, M, bg, u, low):
    """one scan, on another background, seen slightly askew by a camera (light and colour are added on the graphics card)"""
    if (k := random.random()) < .75:
        if k < .3: b = np.full_like(im, 0) + np.random.randint(0, 256, 3).astype(np.uint8)
        else:
            b = cv2.imread(random.choice(bg)); b = cv2.resize(b, (max(600, b.shape[1]), max(822, b.shape[0]))); y, x = random.randint(0, b.shape[0] - 822), random.randint(0, b.shape[1] - 600); b = b[y:y + 822, x:x + 600].copy()
        cv2.copyTo(im, M, b); im = b
    P = np.float32([[20, 20], [580, 20], [580, 802], [20, 802]]); m = W * .022; D = np.float32([[m, m], [W - m, m], [W - m, H - m], [m, H - m]]) + np.random.randn(4, 2).astype(np.float32) * W * u(.001, .012)
    s = min(1, math.exp(u(math.log(.3 if low else .75), math.log(1.6))))                          # how many pixels the camera gave the card
    out = cv2.warpPerspective(im, np.diag([s, s, 1]) @ cv2.getPerspectiveTransform(P, D), (int(W * s), int(H * s)), flags=cv2.INTER_LINEAR if s > .7 else cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)
    if random.random() < .15:
        kr = np.zeros((9, 9), np.float32); t = u(0, math.pi); L = u(1, 3); cv2.line(kr, (int(round(4 - L * math.cos(t))), int(round(4 - L * math.sin(t)))), (int(round(4 + L * math.cos(t))), int(round(4 + L * math.sin(t)))), 1); out = cv2.filter2D(out, -1, kr / kr.sum())
    if random.random() < .6: out = cv2.imdecode(cv2.imencode('.jpg', out, [1, random.randint(45, 95)])[1], 1)
    if random.random() < .5: out = out[::-1, ::-1]
    return cv2.resize(out, (W, H))[:, :, ::-1].copy()
def light(x):
    """sleeve haze, glare, shadows, blur or sharpening, colour cast, exposure and noise. x: n,3,H,W in 0..1"""
    n, _, h, w = x.shape; dv = x.device; R = lambda a, b, *s: torch.rand(n, *s, device=dv) * (b - a) + a; on = lambda p: (torch.rand(n, 1, 1, 1, device=dv) < p).float()
    z = on(.35); x = x * (1 - z * R(.05, .2, 1, 1, 1)) + z * R(.08, .24, 1, 1, 1)
    yy, xx = torch.meshgrid(torch.arange(0, h, 4., device=dv), torch.arange(0, w, 4., device=dv), indexing='ij'); g = 0
    for _ in range(3): t = R(0, math.pi, 1, 1); X, Y = xx - R(0, w, 1, 1), yy - R(0, h, 1, 1); p, q = X * t.cos() + Y * t.sin(), -X * t.sin() + Y * t.cos(); d = R(9, 85, 1, 1); g = g + on(.25)[:, 0] * torch.exp(-(p / (d * R(1, 7, 1, 1))) ** 2 - (q / d) ** 2) * R(.08, .75, 1, 1)
    x = x + F.interpolate(g[:, None], size=(h, w), mode='bilinear'); z = on(.4); x = x * (1 - z + z * F.interpolate(R(.6, 1.15, 1, 3, 3), size=(h, w), mode='bicubic', align_corners=True))
    k = torch.tensor([1., 4, 6, 4, 1], device=dv) / 16; k = (k[:, None] * k)[None, None].expand(3, 1, 5, 5); b = F.conv2d(F.pad(x, (2, 2, 2, 2), mode='replicate'), k, groups=3); z = torch.where(on(.5) > 0, R(0, 1, 1, 1, 1), -on(.3) * R(0, .8, 1, 1, 1)); x = x + (b - x) * z
    x = x.clamp(1e-4, 1) ** torch.exp(R(-.43, .4, 1, 1, 1)) * R(.85, 1.15, 3, 1, 1) * R(.65, 1.2, 1, 1, 1); return (x + torch.randn(n, 1, h, w, device=dv) * R(0, .035, 1, 1, 1)).clamp(0, 1)
class Data(torch.utils.data.Dataset):
    def __init__(s, rows, folder, bg, low, seed=None): s.r, s.f, s.bg, s.low, s.seed, s.M = rows, folder, bg, low, seed, mask()
    def __len__(s): return len(s.r)
    def __getitem__(s, i):
        cv2.setNumThreads(1); 
        if s.seed is not None: random.seed(i); np.random.seed(i)
        else: z = int(torch.randint(2**31, (1,))); random.seed(z); np.random.seed(z)
        f, g, e = s.r[i]; im = [cv2.imread(f'{s.f}/{n}') for n in (f, f.replace('_front', '_back'))]; L = level(g)
        return torch.from_numpy(np.stack([look(x, s.M, s.bg, random.uniform, s.low) for x in im])).permute(0, 3, 1, 2), torch.tensor([float(L > k) for k in range(5)]), L, e
class Cond(nn.Module):
    def __init__(s, pre=True):
        super().__init__(); s.b = timm.create_model('mobilenetv4_conv_small.e2400_r224_in1k', pretrained=pre, features_only=True, out_indices=(3, 4)); a, c = s.b.feature_info.channels(); D = 192
        s.a, s.c = nn.Conv2d(a, D, 1), nn.Conv2d(c, D, 1); s.m = nn.Sequential(nn.BatchNorm2d(D), nn.ReLU(), nn.Conv2d(D, D, 3, padding=1, groups=D, bias=False), nn.Conv2d(D, D, 1, bias=False), nn.BatchNorm2d(D), nn.ReLU())
        s.att = nn.Conv2d(D, 4, 1); s.o = nn.Linear(D * 4, 5); s.w = nn.Parameter(torch.ones(5)); s.z = nn.Parameter(torch.zeros(5)); s.dmg = nn.Conv2d(D, 1, 1)
        s.register_buffer('mu', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); s.register_buffer('sd', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(s, x):
        p, q = s.b((x - s.mu) / s.sd); f = s.m(s.a(p) + F.interpolate(s.c(q), size=p.shape[-2:], mode='nearest'))
        A = s.att(f).flatten(2).softmax(-1); v = (A @ f.flatten(2).transpose(1, 2)).flatten(1); return s.o(F.dropout(v, .2, s.training)), s.dmg(f)[:, 0]
    def both(s, x):
        b = x.shape[0]; o, m = s(x.flatten(0, 1)); o = o.view(b, 2, 5); return o, o.mean(1) * s.w.exp() / math.e + s.z, m
def auc(s, y):
    s, y = np.asarray(s), np.asarray(y).astype(bool)
    if y.all() or not y.any(): return float('nan')
    r = np.empty(len(s)); r[np.argsort(s)] = np.arange(1, len(s) + 1); return (r[y].sum() - y.sum() * (y.sum() + 1) / 2) / (y.sum() * (~y).sum())
def report(O, L, E, tag):
    p = 1 / (1 + np.exp(-O)); lv = (p > .5).sum(1); c = np.minimum(lv, 4); t = np.minimum(L, 4); old = E == 0
    return f'{tag}: worn-vs-nm auc {auc(O[:, 3], L >= 4):.3f} (2003 and older only {auc(O[old, 3], L[old] >= 4):.3f}) mod-or-worse {auc(O[:, 2], L >= 3):.3f} (old {auc(O[old, 2], L[old] >= 3):.3f}) within one step {np.mean(np.abs(c - t) <= 1):.3f} balanced exact {np.mean([np.mean(c[t == k] == k) for k in range(5) if (t == k).any()]):.3f}'
if __name__ == '__main__':
    folder, meta, bgd, out, mins = *sys.argv[1:5], float(sys.argv[5]); tr, va = table(meta, folder); bg = glob.glob(bgd + '/*.jpg'); torch.backends.cudnn.benchmark = True
    lv = np.array([level(x[1]) for x in tr]); er = np.array([x[2] for x in tr]); n = np.zeros((6, 3)); np.add.at(n, (lv, er), 1); print('cards', len(tr), len(va), n.astype(int).tolist(), flush=True)
    w = 1 / (n[lv, er] + 60) ** .75; smp = torch.utils.data.WeightedRandomSampler(torch.tensor(w), 10**8 // 100)
    dl = iter(torch.utils.data.DataLoader(Data(tr, folder, bg, True), batch_size=24, sampler=smp, num_workers=10, pin_memory=True, prefetch_factor=3, persistent_workers=True))
    random.seed(1); random.shuffle(va); keep = [x for x in va if level(x[1]) < 4] + [x for x in va if level(x[1]) >= 4][:700]; torch.manual_seed(1); vl = [((light(x.flatten(0, 1).cuda().float() / 255) * 255).byte().cpu().view_as(x), l, e) for x, _, l, e in torch.utils.data.DataLoader(Data(keep, folder, bg, False, 1), batch_size=16, num_workers=10)]; print('checking on', len(keep), flush=True)
    net = Cond().cuda(); ema = {k: v.clone() for k, v in net.state_dict().items()}; opt = torch.optim.AdamW(net.parameters(), 1e-3, weight_decay=.05); sc = torch.amp.GradScaler()
    def evaluate():
        cur = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(ema); net.eval(); O, L, E, FR, BK = [], [], [], [], []
        with torch.no_grad(), torch.autocast('cuda'):
            for x, l, e in vl: s, o, _ = net.both(x.cuda().float() / 255); O.append(o.float().cpu()); FR.append(s[:, 0].float().cpu()); BK.append(s[:, 1].float().cpu()); L.append(l); E.append(e)
        L, E = torch.cat(L).numpy(), torch.cat(E).numpy(); r = '\n  '.join(report(torch.cat(o).numpy(), L, E, t) for o, t in ((O, 'both'), (FR, 'front'), (BK, 'back'))); net.load_state_dict(cur); net.train(); return r
    t0 = last = time.time(); step = 0; run = 0
    while (p := (time.time() - t0) / 60 / mins) < 1:
        for g in opt.param_groups: g['lr'] = 1e-3 * min(1, (step + 1) / 300) * (.5 + .5 * math.cos(math.pi * p) + .01)
        x, y, l, e = next(dl); y = y.cuda(non_blocking=True); x = light(x.cuda(non_blocking=True).flatten(0, 1).float() / 255).view(-1, 2, 3, H, W)
        if random.random() < .35: x = F.interpolate(x.flatten(0, 1), size=(320, 224), mode='area').view(-1, 2, 3, 320, 224)   # the quick look used while scanning
        with torch.autocast('cuda', torch.float16): s, o, m = net.both(x)
        y = y * .96 + .02; bce = F.binary_cross_entropy_with_logits; d = m.float().flatten(1); d = torch.logsumexp(d, 1) - math.log(d.shape[1])   # somewhere on this side is worn
        loss = bce(o.float(), y) + .5 * bce(s.float(), y[:, None].expand(-1, 2, -1)) + .15 * bce(d, 1 - y[:, 3].repeat_interleave(2))
        opt.zero_grad(set_to_none=True); sc.scale(loss).backward(); sc.unscale_(opt); nn.utils.clip_grad_norm_(net.parameters(), 5); sc.step(opt); sc.update(); step += 1; run = run * .98 + loss.item() * .02
        with torch.no_grad():
            k_ = min(.002, 1) if step > 500 else .02
            for k, v in net.state_dict().items(): ema[k].lerp_(v, k_) if v.is_floating_point() else ema[k].copy_(v)
        if time.time() - last > 240: last = time.time(); print(f'{(last-t0)/60:.0f}min step {step} loss {run:.3f}\n  {evaluate()}', flush=True); torch.save(ema, out)
    print('final', step, '\n ', evaluate(), flush=True); torch.save(ema, out)
