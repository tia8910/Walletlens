#!/usr/bin/env python3
"""Downloads Binance's public monthly candles and writes one JSON per asset and
candle size into ./data: [[t, o, h, l, c, v], ...]. Needs curl. See README.md."""
import collections, glob, json, os, re, subprocess, zipfile

BASE = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/spot/monthly/klines'
ALL = 'BTC ETH SOL BNB XRP ADA DOGE LINK AVAX LTC DOT TRX ATOM UNI NEAR PAXG'
SETS = [('1d', ALL, 2018), ('4h', ALL, 2018), ('1h', 'BTC ETH SOL XRP DOGE LINK LTC PAXG', 2021), ('15m', 'BTC ETH SOL XRP LTC PAXG', 2021)]
UNTIL = 2026

os.chdir(os.path.dirname(os.path.abspath(__file__)))
os.makedirs('data/zip', exist_ok=True)
with open('data/list', 'w') as f:
    for iv, syms, start in SETS:
        for s in syms.split():
            for y in range(start, UNTIL + 1):
                for m in range(1, 13):
                    n = f'{s}USDT-{iv}-{y}-{m:02d}.zip'
                    f.write(f'url = "{BASE}/{s}USDT/{iv}/{n}"\noutput = "data/zip/{n}"\n')
# Months before a coin was listed, or not over yet, answer 404 and are skipped.
subprocess.run(['curl', '-s', '-f', '-Z', '--parallel-max', '30', '-K', 'data/list'])

rows = collections.defaultdict(list)
for path in sorted(glob.glob('data/zip/*.zip')):
    s, iv = re.match(r'(\w+?)USDT-(\w+)-', os.path.basename(path)).groups()
    z = zipfile.ZipFile(path)
    for line in z.read(z.namelist()[0]).decode().splitlines():
        p = line.split(',')
        if p[0].isdigit():
            t = int(p[0])
            rows[s, iv].append([t // 1000 if t > 1e14 else t] + [float(x) for x in p[1:6]])
for (s, iv), r in rows.items():
    r.sort()
    json.dump(r, open(f'data/{s}-{iv}.json', 'w'))
print(len(rows), 'series')
