"""Train the card identifier. usage: python train_embed.py <work> <minutes> [continue]"""
import sys, time, math, json, numpy as np, torch, torch.nn as nn, torch.nn.functional as F, timm, threading, queue
from augment import degrade
D = 'cuda'; torch.backends.cudnn.benchmark = True
SIZE = (224, 160); DIM = 128
class Net(nn.Module):
    def __init__(s):
        super().__init__()
        s.b = timm.create_model('mobilenetv4_conv_small.e2400_r224_in1k', pretrained=True, num_classes=0, global_pool='')
        c = s.b.forward_features(torch.zeros(1, 3, *SIZE)).shape[1]
        s.r = nn.Conv2d(c, 64, 1) ; s.f = nn.Linear(64 * 7 * 5, DIM); s.n = nn.BatchNorm1d(DIM)   # keeps layout, unlike average pooling
        s.register_buffer('m', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); s.register_buffer('s_', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
    def forward(s, x):
        with_head = s.b.forward_features((x - s.m) / s.s_)
        return F.normalize(s.n(s.f(F.relu(s.r(with_head)).flatten(1))), dim=1)
if __name__ == '__main__':
    work, mins = sys.argv[1], float(sys.argv[2])
    X = np.load(f'{work}/cards.npy', mmap_mode='r'); ok = np.where(np.load(f'{work}/ok.npy'))[0]; N = len(ok)
    X = np.asarray(X)[ok] if len(ok) < len(X) else np.asarray(X)
    get = lambda i: torch.from_numpy(X[i]).permute(0, 3, 1, 2)
    net = Net()
    with torch.no_grad(): c = net.b.forward_features(torch.zeros(1, 3, *SIZE)).shape
    net.r = nn.Conv2d(c[1], 64, 1); net.load_state_dict(torch.load(f'{work}/embed.pt')) if 'continue' in sys.argv else None; net = net.to(D)
    fr = lambda x: F.interpolate(x.to(D, non_blocking=True).float() / 255, SIZE, mode='bilinear', antialias=True, align_corners=False)
    # same picture under several product ids must not be pushed apart
    T = torch.cat([F.interpolate(get(np.arange(i, min(N, i + 1024))).to(D).float() / 255, (28, 20), mode='area').flatten(1) for i in range(0, N, 1024)])
    T = F.normalize(T - T.mean(1, keepdim=True), dim=1)
    import glob, cv2                                   # photos of things that are not cards
    def crop(f):
        im = cv2.imread(f)[:, :, ::-1]; h, w = im.shape[:2]; k = np.random.uniform(.3, 1) * min(h, w * 1.4); y, x = np.random.uniform(0, h - k + 1e-3), np.random.uniform(0, max(1e-3, w - k / 1.4)); return cv2.resize(im[int(y):int(y + k), int(x):int(x + k / 1.4)], (184, 256))
    from concurrent.futures import ThreadPoolExecutor
    fs = sorted(glob.glob(f'{work}/coco/val2017/*.jpg'))[1000:]    # the first 1000 are kept back for calibrate.py
    with ThreadPoolExecutor() as ex: NEG = torch.from_numpy(np.stack(list(ex.map(crop, fs)))).permute(0, 3, 1, 2).contiguous()
    @torch.no_grad()
    def bank_all():
        net.eval(); r = []
        with torch.autocast(D, torch.float16):
            for i in range(0, N, 512): r.append(net(fr(get(np.arange(i, min(N, i + 512))))).float())
        net.train(); return F.normalize(torch.cat(r), dim=1)
    @torch.no_grad()
    def evaluate(bank, n=4096):
        net.eval(); torch.manual_seed(1); q = torch.randperm(N)[:n].numpy(); a = b = 0
        for i in range(0, n, 256):
            j = q[i:i + 256]; e = net(degrade(get(j).to(D).float() / 255, SIZE)).float(); p = (e @ bank.T).argmax(1)
            jj = torch.as_tensor(j, device=D); a += (p == jj).sum().item(); b += ((p == jj) | ((T[jj] * T[p]).sum(1) > .97)).sum().item()
        torch.seed(); net.train(); return a / n, b / n
    BS = 224
    opt = torch.optim.AdamW([{'params': net.b.parameters(), 'lr': 1e-3}, {'params': [*net.r.parameters(), *net.f.parameters(), *net.n.parameters()], 'lr': 3e-3}], weight_decay=.02)
    base = [g['lr'] for g in opt.param_groups]; sc = torch.amp.GradScaler()
    Q = queue.Queue(12)
    def feed():
        while True:
            j = np.random.randint(0, N, BS).astype(np.int64); Q.put((torch.from_numpy(j), get(j).pin_memory()))
    for _ in range(3): threading.Thread(target=feed, daemon=True).start()
    ema = {k: v.detach().clone() for k, v in net.state_dict().items()}
    bank = bank_all(); t0 = time.time(); step = 0; tl = 0; last = t0
    while (p := (time.time() - t0) / 60 / mins) < 1:
        for g, l in zip(opt.param_groups, base): g['lr'] = l * min(1, (step + 1) / 300) * (.5 + .5 * math.cos(math.pi * p) + .01)
        j, x = Q.get(); j = j.to(D).long(); x = x.to(D, non_blocking=True).float() / 255
        with torch.no_grad(): v = degrade(x, SIZE, min(1., .4 + p * 2) if 'continue' not in sys.argv else 1.); nx = degrade(NEG[torch.randint(0, len(NEG), (40,))].to(D).float() / 255, SIZE); clean = F.interpolate(x, SIZE, mode='bilinear', antialias=True, align_corners=False)
        with torch.autocast(D, torch.float16): e = net(torch.cat([v, clean, nx]))
        e = F.normalize(e.float(), dim=1); q, c, ng = e[:BS], e[BS:2 * BS], e[2 * BS:]
        with torch.no_grad(): bank[j] = c.detach(); dup = (T[j] @ T.T > .97); dup[torch.arange(BS), j] = False
        lg = (q @ bank.T); lg = lg.scatter(1, j[:, None], (q * c).sum(1, keepdim=True) - .1)       # margin on the true card
        loss = F.cross_entropy(lg.masked_fill(dup, -1e4) * 24, j) + .5 * F.cross_entropy(((c @ q.T).masked_fill(dup[:, j], -1e4)) * 24, torch.arange(BS, device=D))
        loss = loss + 3 * F.relu((ng @ bank.T).topk(32).values - .3).mean()
        opt.zero_grad(set_to_none=True); sc.scale(loss).backward(); sc.unscale_(opt); nn.utils.clip_grad_norm_(net.parameters(), 5); sc.step(opt); sc.update()
        with torch.no_grad():
            for k, v_ in net.state_dict().items(): ema[k].lerp_(v_, .002) if v_.is_floating_point() else ema[k].copy_(v_)
        step += 1; tl = loss.item() if step % 50 == 0 else tl
        if time.time() - last > 240:
            last = time.time(); bank = bank_all(); a, b = evaluate(bank); print(f'{(last-t0)/60:.0f}min step {step} loss {tl:.3f} exact {a:.4f} same-art {b:.4f}', flush=True)
    net.load_state_dict(ema); bank = bank_all(); print('final', evaluate(bank), 'steps', step)
    torch.save(net.state_dict(), f'{work}/embed.pt'); np.save(f'{work}/bank.npy', bank.cpu().numpy()); np.save(f'{work}/bank_rows.npy', ok)
