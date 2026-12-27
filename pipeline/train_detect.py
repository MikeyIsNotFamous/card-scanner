"""Train the card finder on generated binder pages. usage: python train_detect.py <work> <minutes> [continue]
Output at stride 8: centre heatmap + offsets to the card's 4 corners (in the card's own upright order)."""
import sys, time, math, glob, random, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F, timm
H, W, ST = 512, 288, 8
class Synth(torch.utils.data.IterableDataset):
    def __init__(s, work): s.w = work
    def __iter__(s):
        cv2.setNumThreads(1); wi = torch.utils.data.get_worker_info(); sd = (wi.seed if wi else 0) % 2**31; random.seed(sd); np.random.seed(sd)
        s.X = np.load(f'{s.w}/cards.npy', mmap_mode='r'); s.ok = np.where(np.load(f'{s.w}/ok.npy'))[0]; s.bg = glob.glob(f'{s.w}/coco/val2017/*.jpg'); s.side = np.load(f'{s.w}/sideways.npy')      # BREAK and LEGEND cards, stored a quarter turned
        while True: yield s.make()
    def back(s, h, w):
        if random.random() < .12: im = np.full((h, w, 3), np.random.randint(0, 256, 3), np.uint8)
        else:
            im = cv2.imread(random.choice(s.bg))[:, :, ::-1]; k = max(h / im.shape[0], w / im.shape[1]) * random.uniform(1, 1.8)
            im = cv2.resize(im, None, fx=k + 1e-3, fy=k + 1e-3); y, x = random.randint(0, im.shape[0] - h), random.randint(0, im.shape[1] - w); im = im[y:y + h, x:x + w]
        return im.astype(np.float32)
    def card(s, w, h):
        p = np.asarray(s.X[random.choice(s.ok)]) if random.random() > .1 else s.side[random.randrange(len(s.side))][::(d := random.choice((1, -1))), ::d]   # their art can lie either way in a pocket
        c = cv2.resize(np.ascontiguousarray(p), (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
        m = np.zeros((h, w), np.uint8); r = max(1, int(w * .045)); cv2.rectangle(m, (r, 0), (w - r - 1, h - 1), 255, -1); cv2.rectangle(m, (0, r), (w - 1, h - r - 1), 255, -1)
        for p in ((r, r), (w - r - 1, r), (r, h - r - 1), (w - r - 1, h - r - 1)): cv2.circle(m, p, r, 255, -1)
        return c, m.astype(np.float32)[..., None] / 255
    def make(s):
        out = s.back(H, W); quads = []; R = random.random(); u = random.uniform
        def place(img, mask, qs, C, scale, rot, tilt):
            """project flat image (with card quads in flat px) onto the frame"""
            nonlocal out
            h, w = img.shape[:2]; a = math.radians(rot); ca, sa = math.cos(a), math.sin(a)
            P = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32); Z = (P - [w / 2, h / 2]) * scale
            Z = Z @ np.array([[ca, sa], [-sa, ca]]); d = max(w, h) * scale; tx, ty = tilt
            Z = Z / (1 + (Z[:, :1] * tx + Z[:, 1:] * ty) / d); Z = Z + np.random.randn(4, 2) * d * .006 + C
            M = cv2.getPerspectiveTransform(P, Z.astype(np.float32))
            wi = cv2.warpPerspective(img, M, (W, H), flags=cv2.INTER_AREA if scale < .6 else cv2.INTER_LINEAR); wm = cv2.warpPerspective(mask, M, (W, H))[..., None]
            out = out * (1 - wm) + wi * wm
            for q in qs: quads.append(cv2.perspectiveTransform(q[None].astype(np.float32), M)[0])
        rot = random.gauss(0, 10) if random.random() < .8 else u(-60, 60)
        if random.random() < .06: rot += random.choice((90, -90, 180))
        tilt = (u(-.35, .35), u(-.35, .35))
        if R < .62:                                             # binder page(s)
            rows, cols = random.choice(((3, 3),) * 5 + ((2, 2), (4, 3), (4, 4), (3, 6), (3, 6), (2, 4), (1, 3))); cw, ch = 80, 112
            gx, gy, mg = int(u(2, 16)), int(u(2, 16)), int(u(2, 22)); mid = int(u(10, 40)) if cols == 6 else 0
            pw, ph = cols * cw + (cols + 1) * gx + 2 * mg + mid, rows * ch + (rows + 1) * gy + 2 * mg
            col = np.full(3, u(5, 60)) if random.random() < .6 else (np.full(3, u(150, 250)) if random.random() < .6 else np.random.rand(3) * 255)
            fl = np.ones((ph, pw, 3), np.float32) * col.astype(np.float32) + np.random.randn(ph, pw, 1).astype(np.float32) * 4; ms = np.ones((ph, pw), np.float32); qs = []
            if random.random() < .15: ms[:] = u(.2, .8)         # see-through page
            for r in range(rows):
                for c in range(cols):
                    x = mg + gx + c * (cw + gx) + (mid if cols == 6 and c > 2 else 0); y = mg + gy + r * (ch + gy)
                    if random.random() < .6: cv2.rectangle(fl, (x - gx // 2, y - gy // 2), (x + cw + gx // 2, y + ch + gy // 2), (col + u(-50, 70)).tolist(), 1)
                    if random.random() < .08:
                        if random.random() < .4: fl[y:y + ch, x:x + cw] = np.random.rand(3) * 255
                        continue
                    dx, dy = int(u(-gx / 3, gx / 3)), int(u(-gy / 3, gy / 3)); im, m = s.card(cw, ch); sl = fl[y + dy:y + dy + ch, x + dx:x + dx + cw]; sl[:] = sl * (1 - m) + im * m; ms[y + dy:y + dy + ch, x + dx:x + dx + cw] = np.maximum(ms[y + dy:y + dy + ch, x + dx:x + dx + cw], m[..., 0])
                    qs.append(np.array([[0, 0], [cw, 0], [cw, ch], [0, ch]]) + [x + dx, y + dy])
            f = np.exp(u(math.log(.55), math.log(1.7))) * W / pw; place(fl, ms, qs, (W * u(.15, .85), H * u(.2, .8)), f, rot, tilt)
        elif R < .92:                                           # loose cards / one card / slabs
            n = 1 if random.random() < .35 else random.randint(2, 9); cw = u(110, 240) if n == 1 else u(48, 110); C = []
            for _ in range(n * 6):
                p = np.array([u(.05, .95) * W, u(.05, .95) * H])
                if len(C) < n and all(np.linalg.norm(p - q) > cw * u(1.15, 1.6) for q in C): C.append(p)
            for p in C:
                w, h = 120, 168; im, m = s.card(w, h); q = np.array([[0, 0], [w, 0], [w, h], [0, h]]); k = random.random()
                if k < .45:                                     # sleeve, toploader or graded slab with a label
                    t = 45 if k < .15 else 0; b = int(u(3, 9)) if not t else 14; g = np.ones((h + 2 * b + t, w + 2 * b, 3), np.float32) * (np.full(3, u(150, 250)) if random.random() < .7 else np.random.rand(3) * 255).astype(np.float32); gm = np.full(g.shape[:2], u(.2, .8) if not t else u(.6, 1), np.float32)
                    if t: g[8:t, 8:-8] = np.random.rand(3) * 255; gm[8:t, 8:-8] = 1; [cv2.line(g, (14, yy), (int(u(40, w)), yy), (20, 20, 20), 2) for yy in (16, 24, 34)]
                    g[b + t:b + t + h, b:b + w] = g[b + t:b + t + h, b:b + w] * (1 - m) + im * m; gm[b + t:b + t + h, b:b + w] = np.maximum(gm[b + t:b + t + h, b:b + w], m[..., 0]); im, m, q = g, gm[..., None], q + [b, b + t]
                place(im, m[..., 0], [q], p, cw / w, rot + random.gauss(0, 12), tilt)
        else:                                                   # look-alikes that are not cards
            for _ in range(random.randint(0, 7)):
                b = s.back(168, 120); 
                if random.random() < .5: b[:] = np.random.rand(3) * 255
                k = len(quads); place(b, np.ones((168, 120), np.float32), [], (u(0, W), u(0, H)), u(.3, 1.2), u(-90, 90), tilt)
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        def blob(a, b): 
            t = u(0, math.pi); X, Y = xx - u(0, W), yy - u(0, H); p, q = X * math.cos(t) + Y * math.sin(t), -X * math.sin(t) + Y * math.cos(t); z = u(a, b); return (p / (z * u(1, 5))) ** 2 + (q / z) ** 2
        for _ in range(random.randint(0, 3)):                   # fingers
            if random.random() < .35: m = (blob(10, 24) < 1)[..., None]; out = np.where(m, np.array([205, 150, 122]) * u(.4, 1.2), out)
        for _ in range(random.randint(0, 4)):                   # glare
            if random.random() < .6: out = out + np.exp(-blob(6, 50))[..., None] * u(30, 230)
        out = np.clip(out, 0, 255) / 255; out = out ** u(.6, 1.6) * (1 + (np.random.rand(3) - .5) * .3) * u(.55, 1.25)
        if random.random() < .5: out = cv2.GaussianBlur(out, (0, 0), u(.3, 1.6))
        if random.random() < .25:
            k = np.zeros((9, 9), np.float32); t = u(0, math.pi); L = u(1, 4); cv2.line(k, (int(round(4 - L * math.cos(t))), int(round(4 - L * math.sin(t)))), (int(round(4 + L * math.cos(t))), int(round(4 + L * math.sin(t)))), 1); out = cv2.filter2D(out, -1, k / k.sum())
        out = (np.clip(out + np.random.randn(H, W, 1) * u(0, .04), 0, 1) * 255).astype(np.uint8)
        hh, ww = H // ST, W // ST; hm = np.zeros((hh, ww), np.float32); cr = np.zeros((8, hh, ww), np.float32); wt = np.zeros((hh, ww), np.float32); gy, gx = np.mgrid[0:hh, 0:ww]
        for q in quads:
            c = q.mean(0); full = abs(cv2.contourArea(q)); 
            if full < 300 or not (0 <= c[0] < W and 0 <= c[1] < H): continue
            vis = cv2.intersectConvexConvex(q, np.array([[0, 0], [W, 0], [W, H], [0, H]], np.float32))[0] / full
            if vis < .5: continue
            sz = math.sqrt(full); sg = max(.7, sz / ST / 9); cx, cy = c / ST; g = np.exp(-((gx + .5 - cx) ** 2 + (gy + .5 - cy) ** 2) / (2 * sg * sg)); ix, iy = int(cx), int(cy); g[iy, ix] = 1
            up = g > hm; hm = np.maximum(hm, g); near = up & (np.abs(gx - ix) <= 1) & (np.abs(gy - iy) <= 1); wt[near] = 1 / sz * ST * 4
            for i in range(4): cr[2 * i][near] = (q[i, 0] / ST - gx - .5)[near]; cr[2 * i + 1][near] = (q[i, 1] / ST - gy - .5)[near]
        return torch.from_numpy(out).permute(2, 0, 1), torch.from_numpy(hm), torch.from_numpy(cr), torch.from_numpy(wt)
class Det(nn.Module):
    def __init__(s, pre=True):
        super().__init__(); s.b = timm.create_model('mobilenetv4_conv_small.e2400_r224_in1k', pretrained=pre, features_only=True, out_indices=(2, 3, 4)); c = s.b.feature_info.channels(); D = 64
        s.l = nn.ModuleList(nn.Conv2d(k, D, 1) for k in c); cv = lambda: nn.Sequential(nn.Conv2d(D, D, 5, padding=2, groups=D, bias=False), nn.BatchNorm2d(D), nn.Conv2d(D, D, 1, bias=False), nn.BatchNorm2d(D), nn.ReLU())
        s.o = nn.ModuleList((cv(), cv())); s.h = nn.Sequential(cv(), cv()); s.hm = nn.Conv2d(D, 1, 1); s.cr = nn.Conv2d(D, 8, 1); nn.init.constant_(s.hm.bias, -4)
        s.register_buffer('m', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); s.register_buffer('s_', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(s, x):
        a, b, c = [l(f) for l, f in zip(s.l, s.b((x - s.m) / s.s_))]
        b = s.o[0](b + F.interpolate(c, scale_factor=2., mode='nearest')); a = s.h(s.o[1](a + F.interpolate(b, scale_factor=2., mode='nearest')))
        return s.hm(a).sigmoid(), s.cr(a) * 4
def decode(hm, cr, th=.35):
    """-> list of (score, 4x2 quad px)"""
    pk = (F.max_pool2d(hm[None], 3, 1, 1)[0] == hm) & (hm > th); r = []
    for y, x in pk[0].nonzero().tolist(): r.append((hm[0, y, x].item(), ((cr[:, y, x].view(4, 2) + torch.tensor([x + .5, y + .5], device=cr.device)) * ST).cpu().numpy()))
    return sorted(r, key=lambda t: -t[0])
if __name__ == '__main__':
    work, mins = sys.argv[1], float(sys.argv[2]); more = 'continue' in sys.argv; net = Det(not more); more and net.load_state_dict(torch.load(f'{work}/detect.pt')); net = net.cuda(); LR = 6e-4 if more else 2e-3; torch.backends.cudnn.benchmark = True
    dl = iter(torch.utils.data.DataLoader(Synth(work), batch_size=32, num_workers=9, pin_memory=True, prefetch_factor=4, persistent_workers=True))
    val = [next(dl) for _ in range(8)]
    opt = torch.optim.AdamW(net.parameters(), LR, weight_decay=.01); sc = torch.amp.GradScaler(); ema = {k: v.clone() for k, v in net.state_dict().items()}
    def evaluate():
        net.eval(); tp = fp = fn = 0; er = []
        with torch.no_grad():
            for x, h, c, w in val:
                H_, C_ = net(x.cuda().float() / 255)
                for i in range(len(x)):
                    P = decode(H_[i], C_[i]); G = [q for _, q in decode(h[i:i + 1], c[i], .999)]; used = set()
                    for _, q in P:
                        k = [(np.abs(q - g).mean() / math.sqrt(abs(cv2.contourArea(g.astype(np.float32)))), j) for j, g in enumerate(G) if j not in used]
                        if k and min(k)[0] < .12: e, j = min(k); used.add(j); er.append(e); tp += 1
                        else: fp += 1
                    fn += len(G) - len(used)
        net.train(); return f'precision {tp/max(1,tp+fp):.3f} recall {tp/max(1,tp+fn):.3f} corner error {np.mean(er) if er else 9:.4f} of card size'
    t0 = last = time.time(); step = 0
    while (p := (time.time() - t0) / 60 / mins) < 1:
        for g in opt.param_groups: g['lr'] = LR * min(1, (step + 1) / 200) * (.5 + .5 * math.cos(math.pi * p) + .01)
        x, h, c, w = [t.cuda(non_blocking=True) for t in next(dl)]
        with torch.autocast('cuda', torch.float16): P, C = net((x.float() / 255))
        P = P.float()[:, 0].clamp(1e-5, 1 - 1e-5); pos = h.eq(1); n = pos.sum().clamp(1)
        lh = -(((1 - P) ** 2 * P.log())[pos].sum() + ((1 - h) ** 4 * P ** 2 * (1 - P).log())[~pos].sum()) / n
        lc = (F.smooth_l1_loss(C.float(), c, reduction='none', beta=.2).sum(1) * w).sum() / (w > 0).sum().clamp(1); loss = lh + lc
        opt.zero_grad(set_to_none=True); sc.scale(loss).backward(); sc.unscale_(opt); nn.utils.clip_grad_norm_(net.parameters(), 10); sc.step(opt); sc.update(); step += 1
        with torch.no_grad():
            for k, v in net.state_dict().items(): ema[k].lerp_(v, min(.002, 1)) if v.is_floating_point() else ema[k].copy_(v)
        if time.time() - last > 120: last = time.time(); print(f'{(last-t0)/60:.0f}min step {step} heat {lh.item():.3f} corner {lc.item():.3f}', evaluate(), flush=True)
    net.load_state_dict(ema); print('final', step, evaluate()); torch.save(net.state_dict(), f'{work}/detect.pt')
