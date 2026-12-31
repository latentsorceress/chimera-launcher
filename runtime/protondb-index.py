#!/usr/bin/env python3
"""Makes lib/protondb.json.gz: per Steam game, how the Proton versions in ProtonDB's reports did.

  runtime/protondb-index.py reports_nov1_2026.tar.gz    from https://github.com/bdefore/protondb-data/tree/master/reports

ProtonDB publishes its reports under the Open Database License (ODbL) 1.0, which then also covers the result.
Only the version, the verdict and the date of a report are used, from the last two years."""
import collections, gzip, json, os, re, sys, tarfile, time

YEARS, LEAST = 2, 3   # a game needs this many reports


def version(r):
    """'official' (Steam's normal Proton then), 'experimental', '9.0', 'GE-Proton10-34', or None."""
    kind = r.get('variant')
    if kind in ('official', 'experimental'):
        return kind
    if kind == 'ge':
        m = re.search(r'GE-Proton(\d+)[-.](\d+)', r.get('customProtonVersion') or '', re.I)
        return m and f'GE-Proton{m[1]}-{m[2]}'
    if kind == 'older':
        m = re.search(r'(\d+)\.(\d+)', r.get('protonVersion') or '')
        return m and f'{m[1]}.{m[2]}'
    return None


def main(src):
    with tarfile.open(src) as t:
        reports = json.load(t.extractfile(next(x for x in t if x.isfile())))
    end = max(r['timestamp'] for r in reports)
    games = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))
    for r in reports:
        app, a = str(r['app'].get('steam', {}).get('appId') or ''), r['responses']
        v = version(a)
        if app.isdigit() and v and end - YEARS * 365 * 86400 < r['timestamp'] and a.get('verdict') in ('yes', 'no'):
            games[app][v][a['verdict'] == 'no'] += 1
    out = {app: dict(v) for app, v in sorted(games.items(), key=lambda x: int(x[0])) if sum(map(sum, v.values())) >= LEAST}
    text = json.dumps({'until': time.strftime('%Y-%m-%d', time.gmtime(end)), 'years': YEARS, 'games': out}, separators=(',', ':'))
    to = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), 'lib', 'protondb.json.gz')
    with open(to, 'wb') as f, gzip.GzipFile(fileobj=f, mode='wb', filename='', mtime=0, compresslevel=9) as g:
        g.write(text.encode())
    print(f'{len(out)} games, {os.path.getsize(to) // 1024} kB, reports until {time.strftime("%Y-%m-%d", time.gmtime(end))}')


if len(sys.argv) != 2:
    sys.exit(__doc__)
main(sys.argv[1])
