"""Download the 200px picture of every card. usage: python fetch_images.py <raw_dir> <img_dir>"""
import sys, json, glob, pathlib, threading, time, http.client, concurrent.futures as cf
raw, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
CARD = {'Number', 'HP'}
ids = []
for f in glob.glob(f'{raw}/*_products.json'):
    for p in json.load(open(f, encoding='utf8')):
        e = {x['name'] for x in p['extendedData']}
        if p['imageCount'] and (e & CARD or {'Rarity', 'Card Type'} <= e or {'Rarity', 'CardType'} <= e):
            ids.append(p['productId'])
todo = [i for i in dict.fromkeys(ids) if not (out / f'{i}.jpg').exists()]
print(len(ids), 'cards,', len(todo), 'to download', flush=True)
loc = threading.local(); bad = []
def one(i):
    for t in range(4):
        try:
            if not getattr(loc, 'c', None): loc.c = http.client.HTTPSConnection('tcgplayer-cdn.tcgplayer.com', timeout=30)
            loc.c.request('GET', f'/product/{i}_200w.jpg', headers={'User-Agent': 'CardScanner/1.0'})
            r = loc.c.getresponse(); b = r.read()
            if r.status == 200 and len(b) > 500: (out / f'{i}.jpg').write_bytes(b); return
            if r.status in (403, 404): break
            time.sleep(1 + t)
        except Exception:
            loc.c = None; time.sleep(1 + t)
    bad.append(i)
t0 = time.time()
with cf.ThreadPoolExecutor(24) as ex:
    for n, _ in enumerate(ex.map(one, todo)):
        if n % 5000 == 0: print(n, round(time.time() - t0), 's', flush=True)
print('done; missing', len(bad), round(time.time() - t0), 's')
