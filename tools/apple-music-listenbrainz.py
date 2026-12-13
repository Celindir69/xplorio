#!/usr/bin/env python3
"""Apple-Music-Verlauf zu ListenBrainz hochladen (danach in Xplorio: Verlauf > Statistik > "ListenBrainz-Verlauf einlesen").

Liest aus Apples Datenexport ("Apple Music Activity") nur diese Spalten der "Apple Music Play Activity.csv":
Song Name, Album Name, Container Artist Name, Event Start Timestamp, Event Timestamp, Event Type,
Play Duration Milliseconds, Media Duration In Milliseconds, Media Type. Alle anderen Spalten (Gerät, IP, Ort,
Abo usw.) werden nicht gelesen und nirgendwohin geschickt.

Apple liefert in dieser Datei keinen Künstler je Song. Er kommt, in dieser Reihenfolge, aus
  1. "Apple Music Library Tracks.json" (Titel + Album -> Künstler), wenn die Datei daneben liegt,
  2. "Apple Music - Track Play History.csv" ("Künstler - Titel"), wenn die Datei daneben liegt,
  3. "Container Artist Name" (wenn vom Album oder Künstler aus gespielt),
  4. dem Album: kennen wir von mindestens zwei Songs eines Albums den Künstler und ist es immer derselbe,
     bekommen die übrigen Songs des Albums ihn auch (Sampler mit mehreren Künstlern nicht),
  5. nur mit --suchen: Deezer (Titel + Album, etwa 3 Songs pro Sekunde; mit --suchen --musicbrainz stattdessen
     MusicBrainz, ein Song pro Sekunde und oft überlastet). Die Antworten landen in
     "kuenstler-cache.json" im aktuellen Ordner; ein abgebrochener Lauf macht beim nächsten Mal dort weiter.
Wiedergaben ohne Künstler werden nicht gesendet; sie stehen in "ohne-kuenstler.csv" zum Nachsehen.

Eine Wiedergabe zählt wie in Xplorio: länger als 30 s gehört und mindestens die halbe Länge oder 4 Minuten.

Aufruf (Python 3.8 oder neuer, nur Standardbibliothek):
  python3 apple-music-listenbrainz.py "<Ordner Apple Music Activity>"            # nur Vorschau, sendet nichts
  python3 apple-music-listenbrainz.py "<Ordner Apple Music Activity>" --senden   # fragt nach dem ListenBrainz-Token
  python3 apple-music-listenbrainz.py "<Ordner Apple Music Activity>" --pruefen  # nur Zahlen je Jahr, keine Inhalte
  python3 apple-music-listenbrainz.py "<Ordner Apple Music Activity>" --suchen   # fehlende Künstler bei MusicBrainz suchen
--suchen schickt nur Songtitel und Albumnamen an Deezer (api.deezer.com) bzw. MusicBrainz, sonst nichts.
Die Vorschau schreibt "listenbrainz-vorschau.csv" (genau das, was gesendet würde) in den aktuellen Ordner.
Der Token wird nur abgefragt, nicht gespeichert. Doppelt senden schadet nicht: ListenBrainz nimmt dieselbe
Wiedergabe (Zeit + Titel) nur einmal an.
"""
import csv
import datetime
import getpass
import json
import os
import ssl
import subprocess
import tempfile
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get('LISTENBRAINZ_URL', 'https://api.listenbrainz.org')
UA = 'Xplorio-Apple-Import/1.0 ( https://github.com/Celindir69/xplorio )'
BATCH = 500
MIN_PLAY = 30          # s
MAX_NEEDED = 240       # s
EARLIEST = 1033430400  # 2002-10-01: ListenBrainz refuses older listens

COLS = ['Song Name', 'Album Name', 'Container Artist Name', 'Event Start Timestamp', 'Event Timestamp', 'Event Type',
        'Play Duration Milliseconds', 'Media Duration In Milliseconds', 'Media Type']

csv.field_size_limit(10 * 1024 * 1024)


def norm(s):
    """comparison key: no accents, case, punctuation, "feat." parts"""
    s = unicodedata.normalize('NFKD', str(s or ''))
    s = ''.join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r'[\(\[](feat\.?|ft\.?|featuring|with)\s[^\)\]]*[\)\]]', '', s)
    s = re.sub(r'^the\s+', '', s).replace('&', 'and')
    return re.sub(r'[^a-z0-9]+', '', s)


def ts(s):
    """ISO time ("2021-07-04T10:28:51.418Z") or milliseconds -> Unix seconds, or 0"""
    s = (s or '').strip()
    if not s:
        return 0
    if s.isdigit():
        n = int(s)
        return n // 1000 if n > 10 ** 11 else n
    try:
        d = datetime.datetime.fromisoformat(s.replace('Z', '+00:00'))
    except ValueError:
        return 0
    if d.tzinfo is None:
        d = d.replace(tzinfo=datetime.timezone.utc)
    return int(d.timestamp())


def num(s):
    try:
        return int(float(s or 0))
    except ValueError:
        return 0


def find(folder, name):
    for f in os.listdir(folder):
        if f.lower() == name.lower():
            return os.path.join(folder, f)
    return None


def artists_from_library(path):
    """Library Tracks.json -> {(title, album): artist}, {title: artist or None if ambiguous}"""
    by_ta, by_t = {}, {}
    with open(path, encoding='utf-8-sig') as f:
        data = json.load(f)
    for t in data if isinstance(data, list) else []:
        ti, ar = t.get('Title') or t.get('Name'), t.get('Artist') or t.get('Album Artist')
        if not ti or not ar:
            continue
        by_ta[(norm(ti), norm(t.get('Album')))] = ar
        k = norm(ti)
        by_t[k] = ar if by_t.get(k, ar) == ar else None
    return by_ta, by_t


def artists_from_history(path, titles):
    """Track Play History.csv ("Artist - Title") -> {title: artist or None if ambiguous}; titles: known song keys"""
    out = {}
    with open(path, encoding='utf-8-sig', newline='') as f:
        for row in csv.DictReader(f):
            name = (row.get('Track Name') or row.get('Track Description') or '').strip()
            parts = name.split(' - ')
            for i in range(1, len(parts)):                 # "AC - DC - Song" is ambiguous: take the split whose title is known
                ar, ti = ' - '.join(parts[:i]).strip(), ' - '.join(parts[i:]).strip()
                k = norm(ti)
                if ar and k in titles:
                    out[k] = ar if out.get(k, ar) == ar else None
                    break
    return out


def read_plays(path):
    plays, skipped = [], {'kurz': 0, 'video': 0, 'kein Ende': 0, 'ohne Zeit': 0, 'ohne Titel': 0}
    with open(path, encoding='utf-8-sig', newline='') as f:
        r = csv.reader(f)
        head = next(r)
        idx = {c: head.index(c) for c in COLS if c in head}
        for need in ('Song Name', 'Play Duration Milliseconds'):
            if need not in idx:
                sys.exit('Spalte "%s" fehlt in %s' % (need, os.path.basename(path)))

        def get(row, c):
            i = idx.get(c)
            return row[i] if i is not None and i < len(row) else ''
        for row in r:
            et = get(row, 'Event Type')
            if et and et != 'PLAY_END':
                skipped['kein Ende'] += 1
                continue
            if get(row, 'Media Type').upper() == 'VIDEO':
                skipped['video'] += 1
                continue
            song = get(row, 'Song Name').strip()
            if not song:
                skipped['ohne Titel'] += 1
                continue
            played = num(get(row, 'Play Duration Milliseconds')) / 1000.0
            length = num(get(row, 'Media Duration In Milliseconds')) / 1000.0
            if played <= MIN_PLAY or (length and played < min(length / 2.0, MAX_NEEDED)) or (not length and played < MAX_NEEDED / 2):
                skipped['kurz'] += 1
                continue
            t = ts(get(row, 'Event Start Timestamp')) or (ts(get(row, 'Event Timestamp')) - int(played))
            if t < EARLIEST:
                skipped['ohne Zeit'] += 1
                continue
            plays.append({'t': t, 'ti': song, 'al': get(row, 'Album Name').strip(),
                          'ca': get(row, 'Container Artist Name').strip(), 'd': int(length or played)})
    return plays, skipped


def shape(v):
    """format of a value without its content: digits -> 9, letters -> a"""
    return re.sub(r'[A-Za-z]', 'a', re.sub(r'[0-9]', '9', v))[:40] or '(leer)'


def diagnose(path):
    """per year (from any timestamp column): rows, event types, empty fields; formats of the time columns. No content."""
    from collections import Counter, defaultdict
    tcols = ['Event Start Timestamp', 'Event Timestamp', 'Event End Timestamp', 'Event Received Timestamp', 'Event Post Date Time']
    years, types, shapes = defaultdict(Counter), defaultdict(Counter), defaultdict(Counter)
    with open(path, encoding='utf-8-sig', newline='') as f:
        r = csv.reader(f)
        head = next(r)
        ix = {c: head.index(c) for c in set(COLS + tcols) if c in head}

        def get(row, c):
            i = ix.get(c)
            return row[i] if i is not None and i < len(row) else ''
        for row in r:
            y = '????'
            for c in tcols:
                v = get(row, c)
                if v:
                    shapes[c][shape(v)] += 1
                    m = re.match(r'(\d{4})-', v)
                    if m and y == '????':
                        y = m.group(1)
            c = years[y]
            c['Zeilen'] += 1
            types[y][get(row, 'Event Type') or '(leer)'] += 1
            for col, name in (('Song Name', 'ohne Titel'), ('Event Start Timestamp', 'ohne Startzeit'),
                              ('Play Duration Milliseconds', 'ohne Hördauer'), ('Media Duration In Milliseconds', 'ohne Länge'),
                              ('Album Name', 'ohne Album'), ('Container Artist Name', 'ohne Container-Künstler')):
                if not get(row, col).strip():
                    c[name] += 1
    print('Spalten gefunden: ' + ', '.join(sorted(ix)))
    for y in sorted(years):
        print('\n%s: ' % y + ', '.join('%s %d' % kv for kv in years[y].items()))
        print('   Event Type: ' + ', '.join('%s %d' % kv for kv in types[y].most_common(6)))
    print('\nZeitformate:')
    for c in tcols:
        if shapes[c]:
            print('  %s: ' % c + ', '.join('%s (%d)' % kv for kv in shapes[c].most_common(3)))


class NetError(Exception):
    pass


USE_CURL = os.environ.get('APPLE_IMPORT_CURL') == '1'


def _curl(method, url, headers, body, timeout):
    """the Mac's own curl (system certificates) when Python has none ("Install Certificates.command" never run)"""
    fd, hfile = tempfile.mkstemp()                       # headers in a file: the token is not visible in the process list
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(''.join('%s: %s\n' % kv for kv in headers.items()))
        cmd = ['curl', '-sS', '-i', '-X', method, '--max-time', str(timeout), '-H', '@' + hfile, url]
        if body is not None:
            cmd[1:1] = ['--data-binary', '@-']
        r = subprocess.run(cmd, input=body or b'', stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    finally:
        os.unlink(hfile)
    if r.returncode != 0:
        raise NetError(r.stderr.decode('utf-8', 'replace').strip() or 'curl %d' % r.returncode)
    raw = r.stdout
    while True:                                          # skip "100 Continue" and proxy headers
        head, _, rest = raw.partition(b'\r\n\r\n')
        if not rest and not head.startswith(b'HTTP/'):
            raise NetError('unerwartete Antwort')
        lines = head.decode('latin-1').split('\r\n')
        status = int(lines[0].split()[1])
        if status == 100 or (status == 200 and rest.startswith(b'HTTP/') and 'connection established' in lines[0].lower()):
            raw = rest
            continue
        hdrs = {}
        for ln in lines[1:]:
            k, _, v = ln.partition(':')
            hdrs[k.strip().lower()] = v.strip()
        return status, hdrs, rest


def http(method, url, headers, body=None, timeout=30):
    """-> (status, {header lowercase: value}, bytes); NetError when not reachable"""
    global USE_CURL
    headers = dict(headers, **{'User-Agent': UA})
    if not USE_CURL:
        try:
            req = urllib.request.Request(url, data=body, method=method, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return res.status, {k.lower(): v for k, v in res.headers.items()}, res.read()
        except urllib.error.HTTPError as e:
            return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()
        except urllib.error.URLError as e:
            if not isinstance(e.reason, ssl.SSLError):
                raise NetError(str(e.reason))
            print('\n(Python hat keine Zertifikate, nehme curl.)')
            USE_CURL = True
        except OSError as e:
            raise NetError(str(e))
    return _curl(method, url, headers, body, timeout)


MB = os.environ.get('MUSICBRAINZ_URL', 'https://musicbrainz.org')
CACHE = 'kuenstler-cache.json'
LAST_ERROR = ''


def mb_quote(v):
    return '"' + re.sub(r'([\\"])', r'\\\1', v) + '"'


def clean(v):
    """title or album without Apple's additions: (feat. …), (2007 Remaster), (Deluxe Edition), - Single, - EP"""
    v = re.sub(r'\s*[\(\[](feat\.?|ft\.?|featuring|with)\s[^\)\]]*[\)\]]', '', v, flags=re.I)
    v = re.sub(r'\s*[\(\[][^\)\]]*(remaster|deluxe|edition|bonus|expanded|anniversary)[^\)\]]*[\)\]]', '', v, flags=re.I)
    v = re.sub(r'\s+-\s+[^-]*(remaster|single|ep)\s*$', '', v, flags=re.I)
    return v.strip()


def mb_artist(title, album):
    """MusicBrainz recording search -> artist, '' (no sure hit: same title, score >= 90) or None (not reachable)"""
    q = 'recording:' + mb_quote(clean(title))
    if clean(album):
        q += ' AND release:' + mb_quote(clean(album))
    url = MB + '/ws/2/recording?fmt=json&limit=5&query=' + urllib.parse.quote(q)
    global LAST_ERROR
    for attempt in range(5):
        try:
            st, h, raw = http('GET', url, {'Accept': 'application/json'})
        except NetError as e:
            LAST_ERROR = str(e)
            time.sleep(5 * 2 ** attempt)
            continue
        if st in (429, 503):                             # too fast or busy: wait longer each time (Retry-After if given)
            wait = int(h.get('retry-after') or 0) if str(h.get('retry-after') or '').isdigit() else 0
            wait = max(wait, 5 * 2 ** attempt)
            msg = re.sub(r'<[^>]+>|\s+', ' ', raw.decode('utf-8', 'replace')).strip()[:160]
            LAST_ERROR = 'MusicBrainz ausgelastet (HTTP %d) %s' % (st, msg)
            print('\n  MusicBrainz HTTP %d: %s. Warte %d s …' % (st, msg, wait), end='', flush=True)
            time.sleep(wait)
            continue
        if st != 200:
            return ''
        try:
            data = json.loads(raw.decode('utf-8'))
        except ValueError:
            return ''
        break
    else:
        return None                                     # not reachable: ask again next time
    want = norm(clean(title))
    for r in data.get('recordings') or []:
        if int(r.get('score') or 0) < 90 or norm(clean(r.get('title') or '')) != want:
            continue
        credit = ''.join((c.get('name') or '') + (c.get('joinphrase') or '') for c in r.get('artist-credit') or [])
        if credit:
            return credit.strip()
    return ''


DZ = os.environ.get('DEEZER_URL', 'https://api.deezer.com')


def dz_artist(title, album):
    """Deezer search (no account needed) -> artist, '' (no sure hit: same title, album preferred) or None (not reachable)"""
    global LAST_ERROR
    t, al = clean(title), clean(album)
    queries = ['track:"%s" album:"%s"' % (t, al), 'track:"%s"' % t] if al else ['track:"%s"' % t]
    want, want_al = norm(t), norm(al)
    for q in queries:
        url = DZ + '/search?limit=10&q=' + urllib.parse.quote(q)
        for attempt in range(5):
            try:
                st, h, raw = http('GET', url, {'Accept': 'application/json'})
                data = json.loads(raw.decode('utf-8')) if st == 200 else {}
            except (NetError, ValueError) as e:
                LAST_ERROR = str(e)
                time.sleep(5 * 2 ** attempt)
                continue
            err = data.get('error') if isinstance(data, dict) else None
            if st != 200 or err:                          # code 4: quota (50 requests per 5 s)
                LAST_ERROR = 'Deezer: %s' % ((err or {}).get('message') or 'HTTP %d' % st)
                time.sleep(5 * 2 ** attempt)
                continue
            break
        else:
            return None
        hits = [r for r in data.get('data') or [] if want in (norm(clean(r.get('title') or '')), norm(clean(r.get('title_short') or ''))) and (r.get('artist') or {}).get('name')]
        same_album = [r for r in hits if norm(clean((r.get('album') or {}).get('title') or '')) == want_al]
        if same_album:
            return same_album[0]['artist']['name']
        if hits and len(set(norm(r['artist']['name']) for r in hits)) == 1:
            return hits[0]['artist']['name']               # album differs: only if every hit names the same artist
    return ''


def search_missing(missing, use_mb=False):
    """look up the artist of each distinct (title, album) without one; returns {title key|album key: artist}.
    In the cache '' = not searched successfully yet (asked again), null = searched, nothing sure found."""
    try:
        with open(CACHE, encoding='utf-8') as f:
            cache = json.load(f)
    except (OSError, ValueError):
        cache = {}
    todo, seen = [], set()
    for p in missing:
        key = norm(p['ti']) + '|' + norm(p['al'])
        if key not in seen:
            seen.add(key)
            todo.append((key, p['ti'], p['al']))
    ask = [x for x in todo if key_open(cache, x[0])]
    name, lookup, pause = ('MusicBrainz', mb_artist, 1.2) if use_mb else ('Deezer', dz_artist, 0.12)
    print('\n%s: %d verschiedene Songs ohne Künstler, %d noch nicht gesucht (etwa %d Minuten). Abbrechen mit ctrl-C geht jederzeit.'
          % (name, len(todo), len(ask), int(len(ask) * (pause + 0.25 if not use_mb else pause)) // 60 + 1))
    fails = 0
    try:
        for i, (key, ti, al) in enumerate(ask):
            a = lookup(ti, al)
            if a is not None:
                cache[key] = a or None
                fails = 0
            else:
                fails += 1
                print('\n  %s nicht erreichbar: %s' % (name, LAST_ERROR))
                if fails >= 3:
                    print('  Suche beendet. Später nochmal mit --suchen starten, es geht an derselben Stelle weiter.')
                    break
            if i % 25 == 0 or i == len(ask) - 1:
                print('\r  gesucht %d von %d, gefunden %d   ' % (i + 1, len(ask), sum(1 for v in cache.values() if v)), end='', flush=True)
                with open(CACHE, 'w', encoding='utf-8') as f:
                    json.dump(cache, f)
            time.sleep(pause)
    except KeyboardInterrupt:
        print('\nAbgebrochen, das Gefundene bleibt gespeichert.')
    with open(CACHE, 'w', encoding='utf-8') as f:
        json.dump(cache, f)
    print()
    return cache


def key_open(cache, key):
    return key not in cache or cache[key] == ''


def listen(p):
    md = {'artist_name': p['ar'], 'track_name': p['ti'],
          'additional_info': {'submission_client': 'Xplorio Apple-Import', 'music_service': 'music.apple.com',
                              'duration_ms': p['d'] * 1000}}
    if p['al']:
        md['release_name'] = p['al']
    return {'listened_at': p['t'], 'track_metadata': md}


def post(token, payload):
    body = json.dumps({'listen_type': 'import', 'payload': payload}).encode('utf-8')
    for attempt in range(6):
        try:
            st, h, raw = http('POST', API + '/1/submit-listens', {'Authorization': 'Token ' + token, 'Content-Type': 'application/json'},
                              body, timeout=60)
        except NetError as e:
            print('\n  ListenBrainz nicht erreichbar: %s' % e)
            time.sleep(10)
            continue
        if st == 200:
            rest = h.get('x-ratelimit-remaining')
            if rest is not None and rest.isdigit() and int(rest) < 2:
                time.sleep(int(h.get('x-ratelimit-reset-in') or 5) + 1)
            return
        if st == 429 or st >= 500:
            time.sleep(int(h.get('x-ratelimit-reset-in') or 10) + 1)
            continue
        sys.exit('ListenBrainz lehnt ab (HTTP %d): %s' % (st, raw.decode('utf-8', 'replace')[:300]))
    sys.exit('ListenBrainz antwortet nicht, bitte später nochmal mit --senden starten (doppelt schadet nicht).')


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    send = '--senden' in argv
    if len(args) != 1 or not os.path.isdir(args[0]):
        sys.exit(__doc__)
    folder = args[0]
    pa = find(folder, 'Apple Music Play Activity.csv')
    if not pa:
        sys.exit('"Apple Music Play Activity.csv" nicht gefunden in ' + folder)

    if '--pruefen' in argv:
        return diagnose(pa)
    print('Lese %s …' % os.path.basename(pa))
    plays, skipped = read_plays(pa)
    titles = set(norm(p['ti']) for p in plays)
    by_ta, by_t, hist = {}, {}, {}
    lib = find(folder, 'Apple Music Library Tracks.json')
    if lib:
        by_ta, by_t = artists_from_library(lib)
        print('Bibliothek: %d Songs mit Künstler' % len(by_ta))
    th = find(folder, 'Apple Music - Track Play History.csv')
    if th:
        hist = artists_from_history(th, titles)
        print('Track Play History: %d Titel mit Künstler' % sum(1 for v in hist.values() if v))

    from collections import Counter, defaultdict
    # album -> artist: when at least two different songs of an album have a known artist and it is always the same one
    # (a compilation shows several artists and gets none), the album's other songs get that artist too
    album_songs = defaultdict(dict)
    for p in plays:
        k = norm(p['ti'])
        ar = by_ta.get((k, norm(p['al']))) or by_t.get(k) or hist.get(k) or p['ca']
        if ar and norm(p['al']):
            album_songs[norm(p['al'])][k] = ar
    by_album = {}
    for al, songs in album_songs.items():
        names = set(norm(a) for a in songs.values())
        if len(songs) >= 2 and len(names) == 1:
            by_album[al] = Counter(songs.values()).most_common(1)[0][0]
    found = {}
    if '--suchen' in argv or os.path.exists(CACHE):
        if '--suchen' in argv:
            pre = [p for p in plays if not (by_ta.get((norm(p['ti']), norm(p['al']))) or by_t.get(norm(p['ti'])) or hist.get(norm(p['ti']))
                                           or p['ca'] or by_album.get(norm(p['al'])))]
            found = search_missing(pre, '--musicbrainz' in argv)
        else:
            try:
                with open(CACHE, encoding='utf-8') as f:
                    found = json.load(f)
            except (OSError, ValueError):
                found = {}
    per_year = defaultdict(Counter)
    seen, out, missing = set(), [], []
    for p in plays:
        k = norm(p['ti'])
        y = datetime.datetime.fromtimestamp(p['t'], datetime.timezone.utc).year
        src = 'Bibliothek' if by_ta.get((k, norm(p['al']))) or by_t.get(k) else 'Track Play History' if hist.get(k) else \
              'Container' if p['ca'] else 'Album' if by_album.get(norm(p['al'])) else \
              'Suche' if found.get(k + '|' + norm(p['al'])) else ''
        p['ar'] = by_ta.get((k, norm(p['al']))) or by_t.get(k) or hist.get(k) or p['ca'] or by_album.get(norm(p['al'])) \
            or found.get(k + '|' + norm(p['al']))
        per_year[y]['gezählt'] += 1
        per_year[y][src or 'ohne Künstler'] += 1
        if not p['ar']:
            missing.append(p)
            continue
        key = (p['t'], k)
        if key in seen:
            continue
        seen.add(key)
        out.append(p)
    out.sort(key=lambda p: p['t'])

    with open('listenbrainz-vorschau.csv', 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['Zeit (UTC)', 'Künstler', 'Titel', 'Album', 'Dauer s'])
        for p in out:
            w.writerow([datetime.datetime.fromtimestamp(p['t'], datetime.timezone.utc).strftime('%Y-%m-%d %H:%M'), p['ar'], p['ti'], p['al'], p['d']])
    if missing:
        with open('ohne-kuenstler.csv', 'w', encoding='utf-8', newline='') as f:
            w = csv.writer(f)
            w.writerow(['Zeit (UTC)', 'Titel', 'Album'])
            for p in missing:
                w.writerow([datetime.datetime.fromtimestamp(p['t'], datetime.timezone.utc).strftime('%Y-%m-%d %H:%M'), p['ti'], p['al']])

    print('\nJe Jahr (gezählte Wiedergaben und woher der Künstler kommt):')
    for y in sorted(per_year):
        print('  %d: ' % y + ', '.join('%s %d' % kv for kv in per_year[y].items()))
    print('\nWiedergaben zum Senden: %d' % len(out))
    if out:
        print('Zeitraum: %s bis %s' % (datetime.date.fromtimestamp(out[0]['t']), datetime.date.fromtimestamp(out[-1]['t'])))
    print('Ohne Künstler (nicht gesendet, siehe ohne-kuenstler.csv): %d' % len(missing))
    print('Übersprungen: ' + ', '.join('%s %d' % (k, v) for k, v in skipped.items() if v))
    print('Vorschau: listenbrainz-vorschau.csv')
    for p in out[-5:]:
        print('  %s  %s – %s' % (datetime.datetime.fromtimestamp(p['t']).strftime('%Y-%m-%d %H:%M'), p['ar'], p['ti']))

    if not send:
        print('\nNichts gesendet. Zum Hochladen nochmal mit --senden starten.')
        return
    if not out:
        return
    token = getpass.getpass('\nListenBrainz-Token (listenbrainz.org/settings, wird nicht angezeigt): ').strip()
    if not token:
        sys.exit('Kein Token, nichts gesendet.')
    try:
        st, h, raw = http('GET', API + '/1/validate-token', {'Authorization': 'Token ' + token})
        v = json.loads(raw.decode('utf-8'))
    except (NetError, ValueError) as e:
        sys.exit('Token konnte nicht geprüft werden: %s' % e)
    if not v.get('valid'):
        sys.exit('ListenBrainz kennt diesen Token nicht, nichts gesendet.')
    print('Angemeldet als %s.' % v.get('user_name'))
    for i in range(0, len(out), BATCH):
        post(token, [listen(p) for p in out[i:i + BATCH]])
        print('\rGesendet: %d von %d' % (min(i + BATCH, len(out)), len(out)), end='', flush=True)
    print('\nFertig. ListenBrainz braucht etwas, bis alles sichtbar ist. Danach in Xplorio: Verlauf > Statistik > "ListenBrainz-Verlauf einlesen".')


if __name__ == '__main__':
    main(sys.argv[1:])
