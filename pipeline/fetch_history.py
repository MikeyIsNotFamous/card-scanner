"""Download past daily price archives: every 2 weeks for 2 years, weekly for the last 10 weeks.
usage: python fetch_history.py <hist_dir>"""
import sys, pathlib, datetime as dt, urllib.request, io, json, tempfile, py7zr, concurrent.futures as cf
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
today = dt.date.today() - dt.timedelta(1); epoch = dt.date(2024, 2, 12)          # fixed Mondays, so re-runs reuse files
weeks = [epoch + dt.timedelta(7 * i) for i in range((today - epoch).days // 7 + 1)]
days = [d for i, d in enumerate(weeks) if (today - d).days < 70 or (i % 2 == 0 and (today - d).days < 735)]
def one(d):
    f = out / f'{d}.json'
    if f.exists(): return
    try:
        b = urllib.request.urlopen(urllib.request.Request(f'https://tcgcsv.com/archive/tcgplayer/prices-{d}.ppmd.7z', headers={'User-Agent': 'CardScanner/1.0'}), timeout=120).read()
        r = {}
        with tempfile.TemporaryDirectory() as t:
            with py7zr.SevenZipFile(io.BytesIO(b)) as z: z.extract(t, targets=[n for n in z.getnames() if len(p := n.split('/')) == 4 and p[1] in ('3', '85') and p[3] == 'prices'])
            for c in ('3', '85'):
                for g in pathlib.Path(t).glob(f'*/{c}/*/prices'):
                    for y in json.loads(g.read_text())['results']:
                        if y['marketPrice']: r.setdefault(y['productId'], {})[y['subTypeName']] = y['marketPrice']
        f.write_text(json.dumps(r)); print(d, len(r), flush=True)
    except Exception as e: print(d, 'failed', repr(e)[:200], flush=True)
if __name__ == '__main__':
    with cf.ProcessPoolExecutor(4) as ex: list(ex.map(one, days))
