"""Score the condition checker on cards it never trained on, choose cut-offs that lean near mint, and export it for the phone.
usage: python check_condition.py <scans> <meta.csv> <backgrounds> <in.pt> <models_dir> [real photo crops prefix]"""
import sys, json, glob, random, pathlib, numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from train_condition import table, Data, Cond, light, level, auc, H, W
def main():
    folder, meta, bgd, pt, out = sys.argv[1:6]; tr, va = table(meta, folder); random.seed(1); random.shuffle(va)
    keep = [x for x in va if level(x[1]) < 4] + [x for x in va if level(x[1]) >= 4 and x[2] == 0][:400] + [x for x in va if level(x[1]) >= 4 and x[2] > 0][:300]
    net = Cond(False); net.load_state_dict(torch.load(pt, map_location='cpu')); net.eval().cuda(); torch.manual_seed(2); Fr, Bk, Qk, L, E = [], [], [], [], []
    with torch.no_grad(), torch.autocast('cuda'):
        for x, _, l, e in torch.utils.data.DataLoader(Data(keep, folder, glob.glob(bgd + '/*.jpg'), False, 1), batch_size=16, num_workers=4):
            x = light(x.cuda().flatten(0, 1).float() / 255); o = net(x)[0].float().cpu().view(-1, 2, 5); Fr.append(o[:, 0]); Bk.append(o[:, 1]); q = F.interpolate(F.interpolate(x.view(-1, 2, 3, H, W)[:, 0], size=(240, 168), mode='area'), size=(320, 224), mode='bilinear'); Qk.append(net(q)[0].float().cpu()); L.append(l); E.append(e)
    Fr, Bk, Qk, L, E = [torch.cat(a).numpy() for a in (Fr, Bk, Qk, L, E)]; w, z = net.w.exp().detach().cpu().numpy() / np.e, net.z.detach().cpu().numpy(); Bo = (Fr + Bk) / 2 * w + z; sig = lambda a: 1 / (1 + np.exp(-a)); T = np.minimum(L, 4)
    names = ['damaged', 'heavily', 'moderately', 'lightly', 'near mint']
    def cut(P, alarm, need):
        """near mint unless surer than `alarm` false calls on true near mint cards; then the deeper steps, each also strict"""
        t = [.5] * 5; nm = P[T == 4]; t[3] = float(np.quantile(nm[:, 3], alarm)); t[2] = float(min(.5, np.quantile(P[T == 3][:, 2], need))); t[1] = float(min(.5, np.quantile(P[T == 2][:, 1], need))); t[0] = float(min(.5, np.quantile(P[T == 1][:, 0], .3))); return t
    def pick(P, t): return np.where(P[:, 3] >= t[3], 4, np.where(P[:, 2] >= t[2], 3, np.where(P[:, 1] >= t[1], 2, np.where(P[:, 0] >= t[0], 1, 0))))
    def show(n, P, t):
        c = pick(P, t); print(f'{n}: auc worn {auc(P[:,3], T==4):.3f} old cards {auc(P[E==0,3], T[E==0]==4):.3f}; clearly worn (4 and under) vs near mint, old cards {auc(P[(E==0)&(T!=3),3], T[(E==0)&(T!=3)]==4):.3f}; cut-offs {[round(v,3) for v in t]}'); print('   truth -> called ' + ' | '.join(names))
        for k in range(4, -1, -1): m = T == k; print(f'   {names[k]:>10} {m.sum():4d}: ' + ' '.join(f'{np.mean(c[m]==j)*100:5.0f}%' for j in range(5)))
        print(f'   within one step {np.mean(np.abs(c-T)<=1):.3f}')
    R = {'w': (w).round(4).tolist(), 'z': z.round(4).tolist()}
    for n, O, a, d in (('both', Bo, .12, .3), ('back', Bk, .12, .3), ('front', Fr, .08, .3), ('scan', Qk, .004, .2)): P = sig(O); R[n] = [round(v, 4) for v in cut(P, a, d)]; show(n, P, R[n])
    if len(sys.argv) > 6:
        p = sys.argv[6]; M = json.load(open(p + '.json')); A = np.memmap(p + '.bin', np.uint8).reshape(-1, H, W, 4)[..., :3]; O, Q = [], []
        with torch.no_grad(), torch.autocast('cuda'):
            for i in range(0, len(A), 32): x = torch.from_numpy(A[i:i + 32].copy()).cuda().permute(0, 3, 1, 2).float() / 255; O.append(net(x)[0].float().cpu()); Q.append(net(F.interpolate(x, size=(320, 224), mode='area'))[0].float().cpu())
        g = np.array([m['g'] for m in M])
        for n, o, a in (('front', O, .03), ('scan', Q, .004)): R[n][3] = round(min(R[n][3], float(np.quantile(sig(torch.cat(o).numpy())[g >= 7, 3], a))), 4)   # real photos may only make it stricter
        print('after real photos: front', R['front'], 'scan', R['scan'])
        for n, o in (('front', O), ('scan', Q)):
            P = sig(torch.cat(o).numpy()); c = pick(P, R[n]); print(f'real photos, front, {n}: auc 4-and-under vs 7-and-over {auc(P[(g<=4)|(g>=7),3], g[(g<=4)|(g>=7)]>=7):.3f}, worn vs near mint {auc(P[:,3], g>=6.9):.3f}'); 
            for lo, hi in ((9, 10), (7, 8.5), (5, 6.5), (3, 4.5), (1, 2.5)): m = (g >= lo) & (g <= hi); print(f'   PSA {lo}-{hi} {m.sum():4d}: ' + ' '.join(f'{np.mean(c[m]==j)*100:5.0f}%' for j in range(5)), ' (damaged..near mint)  mean', round(float(P[m, 3].mean()), 3))
    class Out(nn.Module):
        def __init__(s): super().__init__(); s.n = net; s.eval()   # exporting puts the mode back afterwards, so it has to be eval from the start
        def forward(s, x): a, m = s.n(x); return a[0], m
    net.cpu(); x = torch.rand(1, 3, H, W); f = pathlib.Path(out) / 'condition.onnx'; torch.onnx.export(Out(), x, str(f), input_names=['image'], output_names=['score', 'map'], opset_version=17, dynamo=False, dynamic_axes={'image': {2: 'h', 3: 'w'}, 'map': {1: 'h', 2: 'w'}})
    import onnxruntime as ort; s = ort.InferenceSession(str(f))
    for h, w_ in ((H, W), (320, 224)): x = torch.rand(1, 3, h, w_); a = Out()(x); b = s.run(None, {'image': x.numpy()}); print('export', h, w_, b[1].shape, 'max difference', max(float(np.abs(p.detach().numpy() - q).max()) for p, q in zip(a, b)), 'MB', round(f.stat().st_size / 1e6, 1))
    with torch.no_grad(): R['spot'] = .5
    c = pathlib.Path(out) / 'config.json'; j = json.loads(c.read_text()); j['wear'] = R; c.write_text(json.dumps(j, separators=(',', ':')))

if __name__ == '__main__': main()
