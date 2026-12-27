"""Export trained networks + the card index for the phone. usage: python export.py <work> <models_dir>"""
import sys, json, numpy as np, torch, torch.nn as nn, onnx, onnxruntime as ort, pathlib
from train_embed import Net, SIZE, DIM; from train_detect import Det, H, W
work, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(exist_ok=True)
sd = torch.load(f'{work}/embed.pt', map_location='cpu'); net = Net(); net.r = nn.Conv2d(sd['r.weight'].shape[1], 64, 1); net.load_state_dict(sd); net.eval()
det = Det(False); det.load_state_dict(torch.load(f'{work}/detect.pt', map_location='cpu')); det.eval()
for m, sz, f, names in ((net, SIZE, 'embed', ['vec']), (det, (H, W), 'detect', ['heat', 'corners'])):
    x = torch.rand(1, 3, *sz); torch.onnx.export(m, x, str(out / f'{f}.onnx'), input_names=['image'], output_names=names, opset_version=17, dynamo=False, dynamic_axes={k: {2: 'h', 3: 'w'} for k in ('image', 'heat', 'corners')} if f == 'detect' else None)   # the finder takes tall, wide and larger pictures
    a = m(x); a = a if isinstance(a, tuple) else (a,); b = ort.InferenceSession(str(out / f'{f}.onnx')).run(None, {'image': x.numpy()}); print(f, 'max difference after export', max(np.abs(p.detach().numpy() - q).max() for p, q in zip(a, b)), 'MB', (out / f'{f}.onnx').stat().st_size / 1e6)
bank = np.load(f'{work}/bank.npy'); rows = np.load(f'{work}/bank_rows.npy'); ids = np.load(f'{work}/ids.npy')[rows]
sc = 127 / np.abs(bank).max(); q = np.round(bank * sc).astype(np.int8); q.tofile(out / 'index.bin'); ids.astype(np.int32).tofile(out / 'index_rows.bin')
c = json.loads((out / 'config.json').read_text()) if (out / 'config.json').exists() else dict(detect=.35, sure=.7, maybe=.5, keep=.55, special=.06)
json.dump(dict(c, dim=DIM, scale=1 / float(sc)), open(out / 'config.json', 'w'))
