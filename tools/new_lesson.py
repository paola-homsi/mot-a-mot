#!/usr/bin/env python3
"""Create or update a lesson for Mot à mot.

    python3 tools/new_lesson.py --id meteo-nice --title "La météo à Nice" \
        --url "https://www.youtube.com/watch?v=XXXXXXXXXXX" --level B1 \
        --transcript transcript.txt [--items items.json]

transcript.txt: a YouTube transcript copied with or without timestamps, or an .srt/.vtt file.
items.json: list of explained words/expressions (see README.md, "Lesson format").
Writes lessons/<id>.json and updates lessons/index.json. Prints any item that is not
found in the transcript so it can be fixed (add a "forms" entry with the exact wording).
"""
import argparse, datetime, json, re, sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parent.parent
TS_ONLY = re.compile(r'^(?:\d{1,2}:)?\d{1,2}:\d{2}$')
TS_PRE = re.compile(r'^((?:\d{1,2}:)?\d{1,2}:\d{2})\s+(.+)$')
UNIT = r'(?:hours?|heures?|minutes?|seconds?|secondes?)'
TS_GLUE = re.compile(r'^((?:\d{1,2}:)?\d{1,2}:\d{2})(\d+\s*' + UNIT + r'(?:,?\s*(?:and|et)?\s*\d+\s*' + UNIT + r')*)\s*(.*)$', re.I)
JUNK = re.compile(r'^(sync to video time|synchroniser avec la vidéo.*|show transcript|afficher la transcription)$', re.I)
TS_SPOKEN = re.compile(r'^\d+\s*(secondes?|seconds?|minutes?|heures?|hours?)(\s*(,|et|and)\s*\d+\s*\w+)*$', re.I)


def to_sec(s):
    p = [float(x) for x in s.strip().replace(',', '.').split(':')]
    return p[0] * 3600 + p[1] * 60 + p[2] if len(p) == 3 else p[0] * 60 + p[1]


def clean(s):
    s = re.sub(r'<[^>]+>', '', s)
    s = re.sub(r'\{\\[^}]*\}', '', s)
    s = re.sub(r'\[[^\]]{1,40}\]', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def parse(raw):
    raw = raw.replace('\r', '').lstrip('\ufeff')
    out = []
    if '-->' in raw:
        for block in re.split(r'\n\s*\n', raw):
            ls = block.split('\n')
            k = next((i for i, l in enumerate(ls) if '-->' in l), None)
            if k is None:
                continue
            a, b = ls[k].split('-->')
            t = clean(' '.join(ls[k + 1:]))
            if not t:
                continue
            s, e = to_sec(a), to_sec(b.strip().split()[0])
            if out and out[-1]['t'] == t:
                out[-1]['e'] = e
                continue
            out.append({'s': round(s, 2), 'e': round(e, 2), 't': t})
        return out
    lines = [l.strip() for l in raw.split('\n') if l.strip()]
    n = sum(1 for l in lines if TS_ONLY.match(l) or TS_PRE.match(l) or TS_GLUE.match(l))
    if n < 2:
        return [{'s': None, 'e': None, 't': clean(l)} for l in lines if clean(l)]
    pend = None
    for l in lines:
        if TS_SPOKEN.match(l) or JUNK.match(l):
            continue
        if TS_ONLY.match(l):
            pend = to_sec(l)
            continue
        g = TS_GLUE.match(l)
        m = None if g else TS_PRE.match(l)
        s, t = (to_sec(g.group(1)), g.group(3)) if g else (to_sec(m.group(1)), m.group(2)) if m else (pend, l)
        pend = None
        t = clean(t)
        if not t:
            continue
        if s is None and out:
            out[-1]['t'] += ' ' + t
            continue
        out.append({'s': s, 'e': None, 't': t})
    for i, c in enumerate(out):
        if c['s'] is not None:
            nxt = out[i + 1]['s'] if i + 1 < len(out) and out[i + 1]['s'] is not None else c['s'] + 5
            c['e'] = nxt
    return out


def yt_id(url):
    u = urlparse(url.strip())
    host = re.sub(r'^(www|m|music)\.', '', u.hostname or '')
    if host == 'youtu.be':
        vid = u.path.strip('/').split('/')[0]
    else:
        vid = parse_qs(u.query).get('v', [None])[0]
        if not vid:
            m = re.match(r'^/(shorts|live|embed)/([\w-]+)', u.path)
            vid = m.group(2) if m else None
    if not vid or not re.fullmatch(r'[\w-]{6,20}', vid):
        sys.exit('Unrecognised YouTube URL: ' + url)
    return vid


def norm(s):
    return re.sub(r'\s+', ' ', s.lower().replace('’', "'")).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--id', required=True)
    ap.add_argument('--title', required=True)
    ap.add_argument('--url', required=True)
    ap.add_argument('--level', default='')
    ap.add_argument('--channel', default='')
    ap.add_argument('--transcript', required=True)
    ap.add_argument('--items')
    a = ap.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{1,60}', a.id):
        sys.exit('id must be lowercase letters, digits and hyphens')
    lines = parse(Path(a.transcript).read_text(encoding='utf-8'))
    if not lines:
        sys.exit('No lines found in transcript')
    items = json.loads(Path(a.items).read_text(encoding='utf-8')) if a.items else []
    text = [norm(l['t']) for l in lines]
    missing = [it['term'] for it in items
               if not any(norm(f) in t for f in [it['term'], *it.get('forms', [])] for t in text)]
    lesson = {'id': a.id, 'title': a.title, 'youtube': yt_id(a.url), 'level': a.level, 'channel': a.channel,
              'added': datetime.date.today().isoformat(), 'lines': lines, 'items': items}
    (ROOT / 'lessons' / f'{a.id}.json').write_text(json.dumps(lesson, ensure_ascii=False, indent=1), encoding='utf-8')
    idx_path = ROOT / 'lessons' / 'index.json'
    idx = [x for x in json.loads(idx_path.read_text(encoding='utf-8')) if x['id'] != a.id]
    idx.append({k: lesson[k] for k in ('id', 'title', 'youtube', 'level', 'channel', 'added')} | {'lines': len(lines), 'items': len(items)})
    idx_path.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'{a.id}: {len(lines)} lines, {len(items)} items, timed={lines[0]["s"] is not None}')
    if missing:
        print('NOT FOUND in transcript (fix term or add "forms"):', *missing, sep='\n  ')


if __name__ == '__main__':
    main()
