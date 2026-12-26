import json, glob, re
def is_card(p):
    e = {x['name'] for x in p['extendedData']}
    return bool(e & {'Number', 'HP'}) or {'Rarity', 'Card Type'} <= e or {'Rarity', 'CardType'} <= e
def load_products(raw):
    out = {}
    for c in (3, 85):
        for f in sorted(glob.glob(f'{raw}/{c}_*_products.json')):
            for p in json.load(open(f, encoding='utf8')):
                if is_card(p): out[p['productId']] = p
    return out
