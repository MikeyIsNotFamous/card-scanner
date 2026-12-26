"""Download card products + today's prices from tcgcsv.com (a daily TCGplayer mirror).
usage: python fetch_catalog.py <raw_dir> [--prices-only]"""
import sys, json, time, pathlib, urllib.request, concurrent.futures as cf
raw = pathlib.Path(sys.argv[1]); raw.mkdir(parents=True, exist_ok=True)
only = '--prices-only' in sys.argv
def get(u):
    for i in range(5):
        try:
            r = urllib.request.Request(u, headers={'User-Agent': 'CardScanner/1.0'})
            return json.loads(urllib.request.urlopen(r, timeout=60).read())['results']
        except Exception as e:
            err = e; time.sleep(2 * (i + 1))
    raise RuntimeError(f'{u}: {err}')
def one(job):
    c, g, k = job
    f = raw / f'{c}_{g}_{k}.json'
    if k == 'products' and f.exists(): return
    f.write_text(json.dumps(get(f'https://tcgcsv.com/tcgplayer/{c}/{g}/{k}')), encoding='utf8')
    time.sleep(.1)
jobs = []
for c in (3, 85):
    gs = get(f'https://tcgcsv.com/tcgplayer/{c}/groups')
    (raw / f'groups_{c}.json').write_text(json.dumps(gs), encoding='utf8')
    for g in gs:
        jobs += [(c, g['groupId'], k) for k in (['prices'] if only else ['products', 'prices'])]
with cf.ThreadPoolExecutor(4) as ex: list(ex.map(one, jobs))
(raw / 'asof.json').write_text(json.dumps(urllib.request.urlopen(urllib.request.Request('https://tcgcsv.com/last-updated.txt', headers={'User-Agent': 'CardScanner/1.0'}), timeout=60).read().decode()[:10]))
print('fetched', len(jobs), 'files')
