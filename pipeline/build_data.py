"""Build the files the app loads. usage: python build_data.py <raw_dir> <hist_dir> <out_dir> [--prices-only]
catalog.json  names, sets, numbers   (changes only when cards are added)
prices.json   today's market / low price per finish
history/NN.json  price history, split in 128 small files so the phone loads only what it needs"""
import sys, json, glob, pathlib, datetime as dt, collections, re
from common import load_products
raw, hist, out = sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]); (out / 'history').mkdir(parents=True, exist_ok=True)
FIN = ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', '1st Edition Holofoil', 'Unlimited', 'Unlimited Holofoil']
dump = lambda f, o: f.write_text(json.dumps(o, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
price = collections.defaultdict(dict)
for f in glob.glob(f'{raw}/*_prices.json'):
    for y in json.load(open(f, encoding='utf8')):
        if y['subTypeName'] in FIN and (y['marketPrice'] or y['midPrice'] or y['lowPrice']):
            price[y['productId']][FIN.index(y['subTypeName'])] = [y['marketPrice'], y['lowPrice'], y['midPrice']]
asof = json.load(open(f'{raw}/asof.json'))
if '--prices-only' in sys.argv:
    ids = set(json.loads((out / 'catalog.json').read_text(encoding='utf8'))['id'])
else:
    P = load_products(raw); G = {g['groupId']: g for c in (3, 85) for g in json.load(open(f'{raw}/groups_{c}.json', encoding='utf8'))}
    sets, rar = {}, {}; C = collections.defaultdict(list)
    for i in sorted(P):
        p = P[i]; e = {x['name']: x['value'] for x in p['extendedData']}; g = G[p['groupId']]
        s = sets.setdefault(p['groupId'], len(sets)); n = re.sub(r' - \d+[a-zA-Z]?/\d+.*$', '', p['name'])
        C['id'].append(i); C['n'].append(n); C['s'].append(s); C['no'].append(e.get('Number', '')); r = e.get('Rarity', ''); C['r'].append(rar.setdefault('' if r in ('None', 'Unconfirmed') else r, len(rar))); C['im'].append(1 if p['imageCount'] else 0)
    dump(out / 'catalog.json', dict(C, finishes=FIN, rarities=list(rar), sets=[[G[g]['name'], 'JP' if G[g]['categoryId'] == 85 else 'EN', G[g]['publishedOn'][:10]] for g in sets]))
    ids = set(P)
dump(out / 'prices.json', {'asof': asof, 'p': {i: v for i, v in price.items() if i in ids}})
H = [collections.defaultdict(lambda: collections.defaultdict(list)) for _ in range(128)]; days = sorted(hist.glob('*.json'))
for k, f in enumerate(days):
    for i, v in json.loads(f.read_text()).items():
        if int(i) in ids:
            for s, m in v.items():
                if s in FIN: H[int(i) % 128][i][FIN.index(s)].append([k, m])
# Prices at a few past dates for every card worth following, so the app can chart a whole collection from one small file
import datetime as dt; today = dt.date.fromisoformat(asof); AGO = [360, 330, 300, 270, 240, 210, 180, 150, 120, 90, 60, 30, 14, 7]; stamp = [dt.date.fromisoformat(d.stem) for d in days]; trend = {}
for h in H:
    for i, x in h.items():
        for s, pts in x.items():
            now = price.get(i, price.get(int(i), {})); now = now.get(s) if isinstance(now, dict) else now[s] if s < len(now) else None; now = now[0] if now else None
            if max([now or 0] + [m for _, m in pts]) < 3: continue
            row = []; k = -1
            for a in AGO:
                t = today - dt.timedelta(a)
                while k + 1 < len(pts) and stamp[pts[k + 1][0]] <= t: k += 1
                v = pts[k][1] if k >= 0 and (t - stamp[pts[k][0]]).days < 46 else 0; row.append(round(v) if v >= 200 else round(v, 2))
            if any(row): trend.setdefault(i, {})[s] = row
dump(out / 'trend.json', {'asof': asof, 'ago': AGO, 't': trend}); print('trend cards', len(trend))
def pack(pts):           # drop runs of unchanged prices, keep both ends
    return [x for j, x in enumerate(pts) if j in (0, len(pts) - 1) or not (pts[j - 1][1] == x[1] == pts[j + 1][1])]
for k, h in enumerate(H): dump(out / 'history' / f'{k}.json', {'days': [d.stem for d in days], 'h': {i: {s: pack(v) for s, v in x.items()} for i, x in h.items()}})
print('cards', len(ids), 'priced', sum(i in price for i in ids), 'history days', len(days), 'MB', {f.name: round(f.stat().st_size / 1e6, 1) for f in out.glob('*.json')}, 'history total', round(sum(f.stat().st_size for f in (out / 'history').glob('*')) / 1e6, 1))
