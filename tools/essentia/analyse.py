#!/usr/bin/env python3
"""Audio analysis of the music collection with Essentia (on the Mac, not on the player).

Listens to every track and writes one line per track to essentia.jsonl: BPM, key, moods
(happy, sad, relaxed, aggressive, party), danceability, vocals, valence/arousal (DEAM),
Discogs styles, instruments and themes (MTG-Jamendo), voice gender, acoustic/electronic, bright/dark timbre,
engagement and approachability. The tag service on the player matches the lines by artist and title, so the
folder structure does not matter. Files already analysed and unchanged are skipped; you can
abort (Ctrl-C) and continue later at any time. With --upload or --player the progress so far is
uploaded on abort, with --player also every 2 hours (--upload-every). If a password for the services is
set on the player (Xplorio settings), the script asks for it once at the start (or takes XPLORIO_PASSWORD).

    python3 analyse.py /Volumes/Data/Musik /Volumes/Data/AllFlac
    python3 analyse.py --upload http://<player>:8766 /Volumes/Data/Musik
    python3 analyse.py --player http://<player> /Volumes/<SMB share of the player>/Musik

Requires: macOS 15+ with Python 3.14 (pip install essentia-tensorflow mutagen);
Intel Mac with macOS 14: Python 3.13 and pip install "essentia-tensorflow==2.1b6.dev1389" mutagen
The script downloads the pretrained models (about 100 MB) itself on the first run.
Optional ffmpeg (brew install ffmpeg): reads files on which Essentia fails or crashes. Once it is set up,
"python3 analyse.py --retry-errors …" catches up on the files that failed so far.
Also checks lossless files for their real quality ("hr" in each line, for the library check on the player):
bit depth only padded (24 bit holding 16), hi-res upsampled from CD, or made from an MP3/AAC (estimates from the
spectrum, except the padding, which is exact). For MP3, AAC and Ogg files only where the music stops: a 320 kbps
file that stops at 16 kHz was probably re-encoded from a weaker one (estimate). Reads the encoder from the header
("en": LAME version, settings and its lowpass, iTunes, libFLAC …); music that stops well below LAME's own lowpass
was re-encoded from a weaker file. Reads three 10 s excerpts at the file's own rate, with ffmpeg if present.
Also measures how each track begins and ends ("ed": silence before and after the music, length of fade-in and
fade-out), for the crossfade "Automatic" on the player: the overlap per transition follows the two tracks.
Files already analysed get only these two checks on the next run (fast, no models).
Models: CC BY-NC-SA 4.0 (non-commercial only), https://essentia.upf.edu/models
"""
import argparse
import concurrent.futures as cf
import fnmatch
import getpass
import json
import multiprocessing as mp
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

VERSION = 2
AUDIO_EXT = {'.flac', '.m4a', '.mp4', '.mp3', '.wav', '.aif', '.aiff', '.dsf', '.dff', '.ogg', '.oga', '.opus',
             '.wv', '.ape', '.wma', '.alac'}
MODEL_URL = 'https://essentia.upf.edu/models/'
EFFNET = 'feature-extractors/discogs-effnet/discogs-effnet-bs64-1'
MUSICNN = 'feature-extractors/musicnn/msd-musicnn-1'
HEADS = {                                    # name in the output -> model, wanted class
    'happy': ('mood_happy', 'happy'),
    'sad': ('mood_sad', 'sad'),
    'relaxed': ('mood_relaxed', 'relaxed'),
    'aggressive': ('mood_aggressive', 'aggressive'),
    'party': ('mood_party', 'party'),
    'dance': ('danceability', 'danceable'),
    'voice': ('voice_instrumental', 'voice'),
}
GENRE = 'classification-heads/genre_discogs400/genre_discogs400-discogs-effnet-1'
# More heads on the same Discogs-Effnet embedding (small, hardly any time): instruments, themes, voice, sound.
# 'xv' in a line says they are there; lines without them get only these on the next run (no full analysis).
XF_VERSION = 1
XHEADS = {                                   # name in the output -> model, wanted class (softmax)
    'fem': ('gender', 'female'),             # female voice (means something only with vocals)
    'acou': ('mood_acoustic', 'acoustic'),
    'elec': ('mood_electronic', 'electronic'),
    'brig': ('timbre', 'bright'),
}
XREG = {                                     # regression: lean back (low) or lean forward; niche (low) or mainstream
    'eng': 'classification-heads/engagement/engagement_regression-discogs-effnet-1',
    'appr': 'classification-heads/approachability/approachability_regression-discogs-effnet-1',
}
XMULTI = {                                   # multi-label (sigmoid): the strongest classes are kept
    'inst': 'classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1',
    'theme': 'classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1',
}
XMULTI_MIN, XMULTI_TOP = 0.05, 6
DEAM = 'classification-heads/deam/deam-msd-musicnn-2'
SR = 44100
SR_MODEL = 16000
# The Discogs-Effnet build always computes 64 patches at once (about 131 s of music without overlap); up to that,
# listening longer costs nothing extra. MusiCNN (only for valence/arousal) is the most expensive step on the Mac
# and so gets only the middle 45 s, as long as the DEAM excerpts the model was trained on.
EFFNET_HOP = 128
MUSICNN_SECONDS = 45
MUSICNN_HOP = 187
CRASH = 'analysis crashed (file damaged or too large?)'
CRASH_OLD = 'Analyse abgest\u00fcrzt (Datei besch\u00e4digt oder zu gro\u00df?)'   # written by earlier versions
FFMPEG_PATHS = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/local/bin/ffmpeg']   # Homebrew, MacPorts   # in case it is not in PATH (e.g. from cron)


def find_ffmpeg(arg):
    """ffmpeg for files Essentia cannot read: --ffmpeg PATH, 'off' (or 'aus') = never, else search for it"""
    if arg is not None:
        return '' if arg in ('', 'aus', 'off', 'no') else arg
    return shutil.which('ffmpeg') or next((p for p in FFMPEG_PATHS if os.access(p, os.X_OK)), '')


def ffmpeg_load(ffmpeg, path):
    """whole file as mono, 44.1 kHz, float32 (like MonoLoader)"""
    import numpy as np
    r = subprocess.run([ffmpeg, '-v', 'error', '-nostdin', '-i', path, '-vn', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)
    audio = np.frombuffer(r.stdout, dtype=np.float32)
    if r.returncode != 0 and len(audio) < SR * 5:
        raise RuntimeError('ffmpeg: ' + (r.stderr.decode('utf-8', 'replace').strip().splitlines() or ['error'])[-1][:150])
    return audio


# ---------- Real quality of lossless files ("hr") ----------

HR_VERSION = 1
LOSSLESS_EXT = {'.flac', '.wav', '.aif', '.aiff', '.m4a', '.alac', '.wv', '.ape'}
LOSSY_EXT = {'.mp3', '.mp4', '.aac', '.ogg', '.oga', '.opus'}     # (and m4a with AAC): only the cut-off, against the bitrate
HR_EXCERPT = 10                  # seconds per excerpt, three of them (at 25, 50 and 75 % of the track)
HR_WHOLE_MAX = 30_000_000        # without ffmpeg Essentia reads the whole file: at most this many samples per channel
HR_CLIFF_DB = 25                 # a drop this deep within half a kHz, with nothing louder above, is a filter


def needs_hr(path):
    e = os.path.splitext(path)[1].lower()
    return e in LOSSLESS_EXT or e in LOSSY_EXT


def setup_err(rec):
    """the check failed because of this computer, not the file (a module missing, e.g. mutagen): try again next run"""
    return bool(rec.get('setup')) or 'No module named' in str(rec.get('err') or '')


def hr_stale(path, hr):
    """the quality check of this file is missing or from an older version (lossy m4a were left out before: 'na'),
    or it failed for want of a module (mutagen not installed then)"""
    hr = hr or {}
    return needs_hr(path) and (hr.get('v') != HR_VERSION or bool(hr.get('na')) or setup_err(hr))


def file_format(path):
    """-> (sample rate, bits, channels, seconds, lossless?, kbps) from the file's header (mutagen)"""
    import mutagen
    f = mutagen.File(path)
    if f is None or not f.info:
        return 0, 0, 0, 0.0, False, 0
    i = f.info
    codec = str(getattr(i, 'codec', '') or '').lower()
    lossless = not codec or codec == 'alac' or path.lower().endswith(('.flac', '.wav', '.aif', '.aiff', '.wv', '.ape', '.alac'))
    if path.lower().endswith(('.m4a', '.mp4')) and codec != 'alac':
        lossless = False
    if os.path.splitext(path)[1].lower() in LOSSY_EXT and not path.lower().endswith('.mp4'):
        lossless = False
    return (int(getattr(i, 'sample_rate', 0) or 0), int(getattr(i, 'bits_per_sample', 0) or 0),
            int(getattr(i, 'channels', 0) or 0), float(getattr(i, 'length', 0) or 0), lossless,
            int(round((getattr(i, 'bitrate', 0) or 0) / 1000.0)))


def hr_excerpts_ffmpeg(ffmpeg, path, rate, chans, seconds):
    """three excerpts as 32-bit integers at the file's own rate, [frames x channels] each"""
    import numpy as np
    out = []
    starts = [seconds * q for q in (0.25, 0.5, 0.75)] if seconds > HR_EXCERPT * 4 else [0]
    for st in starts:
        r = subprocess.run([ffmpeg, '-v', 'error', '-nostdin', '-ss', '%.2f' % st, '-t', str(HR_EXCERPT), '-i', path, '-vn',
                            '-f', 's32le', '-acodec', 'pcm_s32le', '-'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        a = np.frombuffer(r.stdout, dtype='<i4')
        if chans > 1:
            a = a[:len(a) // chans * chans].reshape(-1, chans)
        else:
            a = a.reshape(-1, 1)
        if len(a):
            out.append(a)
    return out


def hr_excerpts_essentia(path, rate, chans, seconds):
    """without ffmpeg: Essentia's AudioLoader (whole file, own rate, float exact for up to 24 bit) -> same shape"""
    import numpy as np
    if seconds * rate > HR_WHOLE_MAX:
        return None
    import essentia.standard as es
    audio = es.AudioLoader(filename=path)()[0]
    a = np.round(np.asarray(audio, dtype=np.float64) * 2147483648.0).astype(np.int64)
    n = len(a)
    if n > HR_EXCERPT * rate * 4:
        return [a[int(n * q):int(n * q) + HR_EXCERPT * rate] for q in (0.25, 0.5, 0.75)]
    return [a]


def used_bits(parts):
    """bits really in use, from 32-bit samples: 32 minus the lowest bits that are zero in every sample; 0 = silence"""
    import numpy as np
    acc = 0
    for a in parts:
        acc |= int(np.bitwise_or.reduce(np.abs(a.astype(np.int64)).ravel())) if a.size else 0
    if not acc:
        return 0
    tz = (acc & -acc).bit_length() - 1
    return 32 - tz


def cutoff(parts, rate):
    """frequency (Hz) at which the music stops behind a steep filter, 0 = none (natural roll-off)"""
    import numpy as np
    n = 4096
    while n * 44100 < 8192 * rate:
        n *= 2
    win = np.hanning(n)
    acc, frames = None, 0
    for a in parts:
        m = a.astype(np.float64).mean(axis=1) / 2147483648.0
        if len(m) <= n:
            continue
        idx = np.arange(0, len(m) - n, n // 2)
        fr = np.lib.stride_tricks.sliding_window_view(m, n)[idx]          # all frames at once
        fr = fr[np.max(np.abs(fr), axis=1) >= 1e-4]                       # silence says nothing about the spectrum
        if not len(fr):
            continue
        p = (np.abs(np.fft.rfft(fr * win, axis=1)) ** 2).sum(axis=0)
        acc = p if acc is None else acc + p
        frames += len(fr)
    if acc is None or frames < 8:
        return 0
    band = 250.0
    bins = n / float(rate)                                                # bins per Hz
    edges = np.arange(0, rate / 2, band)
    starts = np.minimum((edges * bins).astype(int), len(acc) - 1)
    sums = np.add.reduceat(acc, starts)
    counts = np.diff(np.append(starts, len(acc)))
    lvl = 10 * np.log10(sums / np.maximum(counts, 1) / frames + 1e-30)
    top = rate / 2 - 1000
    for k, f in enumerate(edges):
        if f < 12000 or f > top:
            continue
        below = lvl[(edges >= f - 1500) & (edges < f)]
        above = lvl[(edges >= f + 500) & (edges <= top)]
        if not len(below) or not len(above):
            continue
        if np.median(below) - np.max(above) >= HR_CLIFF_DB:
            return int(f)
    return 0


def hires_check(path, ffmpeg=''):
    """-> {'v', 'sr', 'b', 'eb' (bits in use), 'cut' (Hz, 0 = none)}; lossy files (MP3, AAC, Ogg):
    {'v', 'lossy': 1, 'sr', 'kbps' (average), 'cut'}, the player compares the cut-off with the bitrate; {'v', 'err'}"""
    rec = {'v': HR_VERSION}
    try:
        rate, bits, chans, seconds, lossless, kbps = file_format(path)
        if not rate or not chans:
            rec['err'] = 'format unknown'
            return rec
        if not lossless:
            rec.update({'lossy': 1, 'sr': rate, 'kbps': kbps})
            parts = hr_excerpts_ffmpeg(ffmpeg, path, rate, chans, seconds) if ffmpeg else hr_excerpts_essentia(path, rate, chans, seconds)
            if not parts:
                rec['err'] = 'too long without ffmpeg' if parts is None else 'not readable'
                return rec
            rec['cut'] = cutoff(parts, rate)
            return rec
        rec.update({'sr': rate, 'b': bits})
        parts = hr_excerpts_ffmpeg(ffmpeg, path, rate, chans, seconds) if ffmpeg else hr_excerpts_essentia(path, rate, chans, seconds)
        if not parts:
            rec['err'] = 'too long without ffmpeg' if parts is None else 'not readable'
            return rec
        rec['eb'] = used_bits(parts)
        rec['cut'] = cutoff(parts, rate)
    except ImportError as e:                       # mutagen or numpy missing: retried once it is installed
        rec.update({'err': (str(e) or 'ImportError')[:120], 'setup': 1})
    except Exception as e:
        rec['err'] = (str(e) or e.__class__.__name__)[:120]
    return rec


# ---------- Which encoder made the file ("en") ----------

EN_VERSION = 1
EN_MAX = 60                      # characters kept of a name or settings


def lame_tag(path):
    """MP3: (encoder string, lowpass in Hz) from the Xing/Info frame's LAME tag; lowpass only from LAME itself, 0 = none"""
    import struct
    with open(path, 'rb') as fh:
        head = fh.read(10)
        skip = 0
        if head[:3] == b'ID3' and len(head) == 10:          # ID3v2 in front: its size is synchsafe
            skip = 10 + ((head[6] & 127) << 21 | (head[7] & 127) << 14 | (head[8] & 127) << 7 | (head[9] & 127))
        fh.seek(skip)
        d = fh.read(4096)
    k = d.find(b'\xff')
    while k >= 0 and (k + 1 >= len(d) or d[k + 1] & 0xe0 != 0xe0):  # the first frame
        k = d.find(b'\xff', k + 1)
    if k < 0:
        return '', 0
    i = -1
    for tag in (b'Xing', b'Info'):
        i = d.find(tag, k, k + 200)
        if i >= 0:
            break
    if i < 0 or i + 8 > len(d):
        return '', 0
    flags = struct.unpack('>I', d[i + 4:i + 8])[0]
    p = i + 8
    for bit, size in ((1, 4), (2, 4), (4, 100), (8, 4)):
        if flags & bit:
            p += size
    if p + 11 > len(d):
        return '', 0
    raw = d[p:p + 9]
    name = raw.decode('latin-1') if all(32 <= c < 127 for c in raw) else ''
    lp = d[p + 10] * 100 if name.startswith('LAME') or name.startswith('L3.') else 0
    return name.strip(), lp


def encoder_check(path):
    """-> {'v', 'n': encoder name, 's': settings (MP3 from LAME), 'lp': lowpass Hz the encoder was set to (MP3 from LAME)};
    from the file's header only (mutagen): MP3 LAME tag or ID3 TSSE, m4a ©too, FLAC/Ogg/Opus vendor string"""
    rec = {'v': EN_VERSION}
    try:
        import mutagen
        f = mutagen.File(path)
        if f is None:
            return rec
        ext = os.path.splitext(path)[1].lower()
        name, sett, lp = '', '', 0
        if ext in ('.mp3', '.mp2'):
            i = f.info
            name = str(getattr(i, 'encoder_info', '') or '')
            sett = str(getattr(i, 'encoder_settings', '') or '')
            raw, lp = lame_tag(path)
            if not name and f.tags is not None and 'TSSE' in f.tags:
                name = str(f.tags['TSSE'])
            if not name:
                name = raw
        elif ext in ('.m4a', '.mp4', '.m4b', '.alac'):
            t = f.tags or {}
            if '\xa9too' in t and t['\xa9too']:
                name = str(t['\xa9too'][0])
        else:
            name = str(getattr(f.tags, 'vendor', '') or '') if f.tags is not None else ''
            if not name and f.tags is not None and hasattr(f.tags, 'get'):
                e = f.tags.get('encoder') or f.tags.get('ENCODER')
                name = str(e[0]) if e else ''
        if name:
            rec['n'] = name.strip()[:EN_MAX]
        if sett:
            rec['s'] = sett.strip()[:EN_MAX]
        if lp:
            rec['lp'] = lp
    except ImportError as e:
        rec.update({'err': (str(e) or 'ImportError')[:120], 'setup': 1})
    except Exception as e:
        rec['err'] = (str(e) or e.__class__.__name__)[:120]
    return rec


def en_stale(path, en):
    return needs_hr(path) and ((en or {}).get('v') != EN_VERSION or setup_err(en or {}))


# ---------- How a track begins and ends ("ed") ----------

ED_VERSION = 1
ED_EDGE = 30                     # seconds at each end that are looked at
ED_SILENT_DB = -60.0             # quieter than this (dBFS, 50 ms RMS) counts as silence
ED_FADE_DB = 8.0                 # a fade: the level lies this far below the track's usual level
ED_MAX = 20.0                    # longer silences and fades are capped


def edge_levels(audio, sr):
    """mono float audio -> loudness per 50 ms (dBFS RMS)"""
    import numpy as np
    hop = int(sr * 0.05)
    n = len(audio) // hop
    if n < 4:
        return np.zeros(0)
    fr = np.asarray(audio[:n * hop], dtype=np.float64).reshape(n, hop)
    return 10 * np.log10(np.mean(fr * fr, axis=1) + 1e-12)


def edges_of(head, tail, sr, ref=None):
    """the first and last seconds of a track (mono float) -> {'v', 'li', 'lo', 'fi', 'fo'} in seconds:
    silence before (li) and after (lo) the music, fade-in (fi) and fade-out (fo) length.
    ref: the track's usual level (dBFS); else from the two edges themselves"""
    import numpy as np
    step = 0.05
    a, b = edge_levels(head, sr), edge_levels(tail, sr)
    rec = {'v': ED_VERSION}
    loud_a, loud_b = np.where(a > ED_SILENT_DB)[0], np.where(b > ED_SILENT_DB)[0]
    if not len(loud_a) or not len(loud_b):
        rec['err'] = 'silent'
        return rec
    if ref is None:
        both = np.concatenate([a[a > ED_SILENT_DB], b[b > ED_SILENT_DB]])
        ref = float(np.percentile(both, 75))
    level = ref - ED_FADE_DB

    def smooth(x):
        k = 20                                   # one second
        return np.convolve(x, np.ones(k) / k, mode='same') if len(x) >= k else x
    sa, sb = smooth(a), smooth(b)
    start, end = loud_a[0], loud_b[-1]           # first and last frame with music
    up = np.where(sa[start:] >= level)[0]
    down = np.where(sb[:end + 1] >= level)[0]
    rec['li'] = round(float(min(start * step, ED_MAX)), 2)
    rec['lo'] = round(float(min((len(b) - 1 - end) * step, ED_MAX)), 2)
    rec['fi'] = round(float(min((up[0] if len(up) else len(sa) - start) * step, ED_MAX)), 2)
    rec['fo'] = round(float(min((end - down[-1] if len(down) else end) * step, ED_MAX)), 2)
    return rec


def edges_whole(audio, sr):
    """from the whole track (the analysis has it loaded anyway)"""
    import numpy as np
    n = int(ED_EDGE * sr)
    lv = edge_levels(audio, sr)
    music = lv[lv > ED_SILENT_DB]
    ref = float(np.percentile(music, 75)) if len(music) else None
    return edges_of(audio[:n], audio[-n:] if len(audio) > n else audio, sr, ref)


def edges_check(path, ffmpeg=''):
    """only the two ends of a file: with ffmpeg just those seconds, else the whole file through Essentia"""
    import numpy as np
    try:
        if ffmpeg:
            def part(args):
                r = subprocess.run([ffmpeg, '-v', 'error', '-nostdin'] + args + ['-i', path, '-vn', '-ac', '1', '-ar', str(SR),
                                    '-f', 'f32le', '-'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
                return np.frombuffer(r.stdout, dtype=np.float32)
            head = part(['-t', str(ED_EDGE)])
            tail = part(['-sseof', '-%d' % ED_EDGE])
            if len(head) < SR or len(tail) < SR:
                return {'v': ED_VERSION, 'err': 'not readable'}
            return edges_of(head, tail, SR)
        import essentia.standard as es
        audio = es.MonoLoader(filename=path, sampleRate=SR)()
        if len(audio) < SR * 5:
            return {'v': ED_VERSION, 'err': 'too short or not readable'}
        return edges_whole(audio, SR)
    except Exception as e:
        return {'v': ED_VERSION, 'err': (str(e) or e.__class__.__name__)[:120]}


def needs_extra(path, o):
    """an analysed line without the checks of this version (quality and encoder, the ends for all)"""
    return (hr_stale(path, o.get('hr')) or en_stale(path, o.get('en')) or (o.get('ed') or {}).get('v') != ED_VERSION
            or xf_stale(o) or 'lg' not in o)


RETRY_XF = False     # --retry-errors: also the newer heads that crashed before (xerr)


def xf_stale(o):
    """analysed before the instruments, themes and sound heads existed (or they failed, with --retry-errors)"""
    return o.get('xv') != XF_VERSION or bool(RETRY_XF and o.get('xerr'))


def extras_only(job):
    """an analysed file without the newer checks: only those, the rest of its line stays"""
    rec = dict(job[4])
    ff = W.get('ffmpeg', '')
    if hr_stale(job[0], rec.get('hr')):
        rec['hr'] = hires_check(job[0], ff)
    if en_stale(job[0], rec.get('en')):
        rec['en'] = encoder_check(job[0])                   # the header only: fast
    if (rec.get('ed') or {}).get('v') != ED_VERSION:
        rec['ed'] = edges_check(job[0], ff)
    if 'lg' not in rec:
        rec['lg'] = sung_language(job[0])                   # the tags only: fast
    if xf_stale(rec):
        try:
            rec.update(xf_only(job[0], bool(job[3])))
        except Exception as e:
            rec['xv'] = XF_VERSION                    # not again on every run; the rest of the line stays good
            rec['xerr'] = (str(e) or e.__class__.__name__)[:120]
    return rec


def crashed_extras(path, o):
    """the newer checks of an analysed line crashed: mark only the stale ones, the rest of the line stays"""
    rec = dict(o)
    if hr_stale(path, rec.get('hr')):
        rec['hr'] = {'v': HR_VERSION, 'err': CRASH}
    if (rec.get('ed') or {}).get('v') != ED_VERSION:
        rec['ed'] = {'v': ED_VERSION, 'err': CRASH}
    if xf_stale(rec):
        rec['xv'], rec['xerr'] = XF_VERSION, CRASH
    return rec


def xf_only(path, use_ffmpeg=False):
    """the newer heads for a line analysed before them: load, the same middle part, Effnet, the heads"""
    load_models()
    audio = load_audio({}, path, use_ffmpeg)
    n, sec = len(audio), W['seconds']
    if sec and n > sec * SR:
        start = (n - sec * SR) // 2
        audio = audio[start:start + sec * SR]
    return features(W['effnet'](W['resample'](audio)))


def features(emb):
    """instruments, themes, voice gender, acoustic/electronic, bright timbre, engagement, approachability"""
    out = {'xv': XF_VERSION}
    for name, (model, idx) in W['xheads'].items():
        out[name] = round(float(mean_rows(model(emb))[idx]), 3)
    for name, model in W['xreg'].items():
        out[name] = round(float(mean_rows(model(emb))[0]), 3)
    for name, (model, cls) in W['xmulti'].items():
        p = mean_rows(model(emb))
        top = sorted(range(len(p)), key=lambda i: -p[i])[:XMULTI_TOP]
        out[name] = [[cls[i], round(float(p[i]), 3)] for i in top if p[i] >= XMULTI_MIN]
    return out


def head_path(model):
    return 'classification-heads/%s/%s-discogs-effnet-1' % (model, model)


def all_models():
    out = [EFFNET, MUSICNN, GENRE, DEAM] + [head_path(m) for m, _ in HEADS.values()]
    out += [head_path(m) for m, _ in XHEADS.values()] + list(XREG.values()) + list(XMULTI.values())
    return out


def fetch_models(folder):
    """Download the models (.pb) and descriptions (.json) once."""
    os.makedirs(folder, exist_ok=True)
    for m in all_models():
        exts = ['.pb'] if m.startswith('feature-extractors/') else ['.pb', '.json']
        for ext in exts:
            dst = os.path.join(folder, os.path.basename(m) + ext)
            if os.path.exists(dst) and os.path.getsize(dst) > 0:
                continue
            url = MODEL_URL + m + ext
            print('Loading model ' + os.path.basename(dst) + ' …', flush=True)
            try:
                got = 0
                with urllib.request.urlopen(url, timeout=120) as r, open(dst + '.neu', 'wb') as f:
                    want = int(r.headers.get('Content-Length') or 0)
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        f.write(b)
                        got += len(b)
                if want and got != want:            # a slow line can end early without an error: never keep half a model
                    os.remove(dst + '.neu')
                    raise IOError('download incomplete (%d of %d bytes), please start again' % (got, want))
                os.replace(dst + '.neu', dst)
            except Exception as e:
                sys.exit('Cannot load model: %s (%s)' % (url, e))


def model_file(folder, m, ext='.pb'):
    return os.path.join(folder, os.path.basename(m) + ext)


def classes_of(folder, m):
    with open(model_file(folder, m, '.json'), encoding='utf-8') as f:
        return json.load(f)['classes']


# ---------- Tags ----------

def first(v):
    if v is None:
        return ''
    if hasattr(v, 'text'):                     # ID3-Frame
        v = v.text
    if isinstance(v, (list, tuple)):
        v = v[0] if v else ''
    return str(v).strip()


def read_tags(path):
    """-> (artist, title, album); mutagen first (handles DSF too), else Essentia's own reader"""
    try:
        import mutagen
        f = mutagen.File(path, easy=True)
        if f is not None and f.tags is not None:
            t = f.tags
            ar, ti, al = first(t.get('artist')), first(t.get('title')), first(t.get('album'))
            if ar and ti:
                return ar, ti, al
        f = mutagen.File(path)
        if f is not None and f.tags is not None:
            t = f.tags
            for a, b, c in (('TPE1', 'TIT2', 'TALB'), ('\xa9ART', '\xa9nam', '\xa9alb'), ('ARTIST', 'TITLE', 'ALBUM')):
                ar, ti, al = first(t.get(a)), first(t.get(b)), first(t.get(c))
                if ar and ti:
                    return ar, ti, al
    except Exception:
        pass
    try:
        import essentia.standard as es
        md = es.MetadataReader(filename=path, failOnError=False)()
        return md[1].strip(), md[0].strip(), md[2].strip()
    except Exception:
        return '', '', ''


def has_nomix(path):
    """NoMix anywhere in the comment tag (any case): the player never puts the track into a mix.
    Vorbis COMMENT/DESCRIPTION, MP4 \xa9cmt, ID3 COMM (also in DSF)."""
    try:
        import mutagen
        f = mutagen.File(path)
        if f is None or f.tags is None:
            return False
        t = f.tags
        texts = []
        if hasattr(t, 'getall'):                       # ID3
            for fr in t.getall('COMM') + [x for x in t.getall('TXXX') if str(x.desc).lower() == 'comment']:
                texts.extend(str(x) for x in fr.text)
        else:
            for k, v in t.items():
                if k.lower() in ('comment', 'description', '\xa9cmt'):
                    texts.extend(str(x) for x in (v if isinstance(v, list) else [v]))
        return any('nomix' in x.lower() for x in texts)
    except Exception:
        return False


LANG_CODES = {'deu': 'de', 'ger': 'de', 'de': 'de', 'german': 'de', 'deutsch': 'de',
              'fra': 'fr', 'fre': 'fr', 'fr': 'fr', 'french': 'fr', 'franzoesisch': 'fr', 'franz\u00f6sisch': 'fr',
              'ita': 'it', 'it': 'it', 'italian': 'it', 'italienisch': 'it',
              'spa': 'es', 'es': 'es', 'spanish': 'es', 'spanisch': 'es',
              'nld': 'nl', 'dut': 'nl', 'nl': 'nl', 'dutch': 'nl', 'niederlaendisch': 'nl', 'niederl\u00e4ndisch': 'nl',
              'por': 'pt', 'pt': 'pt', 'portuguese': 'pt', 'portugiesisch': 'pt'}
LANG_WORDS = ('deutsch', 'german', 'franz\u00f6sisch', 'french', 'italienisch', 'italian', 'spanisch', 'spanish',
              'niederl\u00e4ndisch', 'dutch', 'portugiesisch', 'portuguese')


def tag_texts(t, names):
    """all texts of these tags (any case; ID3 frames, MP4 atoms, Vorbis comments)"""
    out = []
    if hasattr(t, 'getall'):                                   # ID3
        for n in names:
            if n.upper() in ('COMM', 'TLAN'):
                for fr in t.getall(n.upper()):
                    out.extend(str(x) for x in fr.text)
        for fr in t.getall('TXXX'):
            if str(fr.desc).lower() in names:
                out.extend(str(x) for x in fr.text)
    else:
        for k, v in t.items():
            kl = k.lower()
            if kl in names or kl.split(':')[-1] in names:      # '----:com.apple.iTunes:LANGUAGE'
                for x in (v if isinstance(v, list) else [v]):
                    out.append(x.decode('utf-8', 'replace') if isinstance(x, bytes) else str(x))
    return out


def sung_language(path):
    """language of the vocals from the tags: LANGUAGE (MusicBrainz Picard: ISO 639 'deu', 'fra' …) or a word in the
    comment ("deutsch", "German", "französisch" …) -> 'de', 'fr', 'it', 'es', 'nl', 'pt' or '' (English and unknown)"""
    try:
        import mutagen
        f = mutagen.File(path)
        if f is None or f.tags is None:
            return ''
        for x in tag_texts(f.tags, ('language', 'tlan', '\xa9lan')):
            for part in re.split(r'[;,/ ]+', x.strip().lower()):
                if part in LANG_CODES:
                    return LANG_CODES[part]
        for x in tag_texts(f.tags, ('comment', 'description', '\xa9cmt', 'comm')):
            low = x.lower()
            for w in LANG_WORDS:
                if re.search(r'(^|[^a-z\u00e4\u00f6\u00fc])' + w + r'($|[^a-z\u00e4\u00f6\u00fc])', low):
                    return LANG_CODES[w]
    except Exception:
        pass
    return ''


# ---------- Analysis (per worker process) ----------

W = {}


def worker_init(folder, seconds, profile=False, max_minutes=0, marks='', ffmpeg=''):
    W['max_minutes'] = max_minutes
    W['ffmpeg'] = ffmpeg
    W['marks'] = marks
    os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')
    import essentia
    import essentia.standard as es
    essentia.log.infoActive = False
    essentia.log.warningActive = False
    W['es'] = es
    W['seconds'] = seconds
    W['profile'] = profile
    W['folder'] = folder


def load_models():
    """the models, only once a file needs the full analysis (the quick checks of older files need none)"""
    if W.get('rhythm'):
        return
    es, folder = W['es'], W['folder']
    W['rhythm'] = es.RhythmExtractor2013(method='degara')
    W['key'] = es.KeyExtractor(profileType='edma')
    W['resample'] = es.Resample(inputSampleRate=SR, outputSampleRate=SR_MODEL, quality=4)
    W['effnet'] = es.TensorflowPredictEffnetDiscogs(graphFilename=model_file(folder, EFFNET), output='PartitionedCall:1',
                                                    patchHopSize=EFFNET_HOP)
    W['musicnn'] = es.TensorflowPredictMusiCNN(graphFilename=model_file(folder, MUSICNN), output='model/dense/BiasAdd',
                                               patchHopSize=MUSICNN_HOP)
    W['heads'] = {}
    for name, (m, want) in HEADS.items():
        cls = classes_of(folder, head_path(m))
        W['heads'][name] = (es.TensorflowPredict2D(graphFilename=model_file(folder, head_path(m)), output='model/Softmax'),
                            cls.index(want))
    W['genre'] = es.TensorflowPredict2D(graphFilename=model_file(folder, GENRE),
                                        input='serving_default_model_Placeholder', output='PartitionedCall:0')
    W['genre_cls'] = classes_of(folder, GENRE)
    W['deam'] = es.TensorflowPredict2D(graphFilename=model_file(folder, DEAM), output='model/Identity')
    W['deam_cls'] = classes_of(folder, DEAM)
    W['xheads'] = {}
    for name, (m, want) in XHEADS.items():
        cls = classes_of(folder, head_path(m))
        W['xheads'][name] = (es.TensorflowPredict2D(graphFilename=model_file(folder, head_path(m)), output='model/Softmax'),
                             cls.index(want))
    W['xreg'] = dict((name, es.TensorflowPredict2D(graphFilename=model_file(folder, m), output='model/Identity'))
                     for name, m in XREG.items())
    W['xmulti'] = dict((name, (es.TensorflowPredict2D(graphFilename=model_file(folder, m), output='model/Sigmoid'),
                               classes_of(folder, m))) for name, m in XMULTI.items())


def mean_rows(a):
    import numpy as np
    a = np.asarray(a)
    return a.mean(axis=0) if a.ndim == 2 else a


def analyse(job):
    path, size, mtime, use_ffmpeg = job[:4]
    rec = {'v': VERSION, 'p': path, 'sz': size, 'mt': mtime}
    # marker per process: if the process crashes on this file (Essentia/TensorFlow), the main process knows which one
    mark = os.path.join(W['marks'], str(os.getpid())) if W.get('marks') else ''
    if mark:
        with open(mark, 'w', encoding='utf-8') as m:
            m.write(path)
    try:
        if len(job) > 4 and job[4]:
            return extras_only(job)
        return analyse_file(rec, path, use_ffmpeg)
    finally:
        if mark:
            try:
                os.remove(mark)
            except OSError:
                pass


def length_of(path):
    try:
        import mutagen
        f = mutagen.File(path)
        return float(f.info.length) if f is not None and f.info else 0.0
    except Exception:
        return 0.0


def load_audio(rec, path, use_ffmpeg):
    """Essentia reads; if it fails (error or hardly anything read), ffmpeg reads. use_ffmpeg: use ffmpeg right away
    (the file crashed Essentia before). rec['dec'] = 'ffmpeg' if ffmpeg did the reading."""
    ff = W.get('ffmpeg')
    if use_ffmpeg and ff:
        rec['dec'] = 'ffmpeg'
        return ffmpeg_load(ff, path)
    try:
        audio = W['es'].MonoLoader(filename=path, sampleRate=SR)()
        if len(audio) >= SR * 5 or not ff:
            return audio
    except Exception:
        if not ff:
            raise
    rec['dec'] = 'ffmpeg'
    return ffmpeg_load(ff, path)


def analyse_file(rec, path, use_ffmpeg=False):
    ar, ti, al = read_tags(path)
    if not ar or not ti:
        rec['err'] = 'no artist/title tags'
        return rec
    rec.update({'ar': ar, 'ti': ti, 'al': al})
    if has_nomix(path):
        rec['nomix'] = 1
    rec['lg'] = sung_language(path)
    if needs_hr(path):
        rec['hr'] = hires_check(path, W.get('ffmpeg', ''))
        rec['en'] = encoder_check(path)
    lim = W.get('max_minutes') or 0
    if lim:
        ln = length_of(path)                           # the whole file is loaded: very long recordings blow the memory
        if ln > lim * 60:
            rec['d'] = round(ln)
            rec['err'] = 'longer than %d min (--max-minutes)' % lim
            rec['skip'] = 1                            # counts as skipped, not as an error
            return rec
    try:
        es = W['es']
        load_models()
        tt, t0 = {}, [time.time()]
        def lap(name):
            if W['profile']:
                now = time.time()
                tt[name] = round(now - t0[0], 2)
                t0[0] = now
        audio = load_audio(rec, path, use_ffmpeg)
        lap('load')
        n = len(audio)
        if n < SR * 5:
            rec['err'] = 'too short or not readable'
            return rec
        rec['d'] = round(n / SR)
        try:
            rec['ed'] = edges_whole(audio, SR)         # before the middle is cut out
        except Exception as e:
            rec['ed'] = {'v': ED_VERSION, 'err': (str(e) or e.__class__.__name__)[:120]}
        sec = W['seconds']
        if sec and n > sec * SR:                       # the middle part is enough and saves time
            start = (n - sec * SR) // 2
            audio = audio[start:start + sec * SR]
        bpm = W['rhythm'](audio)[0]
        lap('tempo')
        key, scale, strength = W['key'](audio)
        lap('key')
        a16 = W['resample'](audio)
        emb = W['effnet'](a16)
        lap('effnet')
        mood = {}
        for name, (model, idx) in W['heads'].items():
            p = float(mean_rows(model(emb))[idx])
            if name in ('dance', 'voice'):
                rec[name] = round(p, 3)
            else:
                mood[name] = round(p, 3)
        g = mean_rows(W['genre'](emb))
        top = sorted(range(len(g)), key=lambda i: -g[i])[:5]
        rec['styles'] = [[W['genre_cls'][i], round(float(g[i]), 3)] for i in top if g[i] >= 0.05]
        rec.update(features(emb))
        lap('mood+genre')
        m = MUSICNN_SECONDS * SR_MODEL
        mid = a16[(len(a16) - m) // 2:(len(a16) - m) // 2 + m] if len(a16) > m else a16
        av = mean_rows(W['deam'](W['musicnn'](mid)))
        lap('musicnn')
        if tt:
            rec['_t'] = tt
        cls = W['deam_cls']
        rec['val'] = round(float(av[cls.index('valence')]), 3)
        rec['aro'] = round(float(av[cls.index('arousal')]), 3)
        rec.update({'bpm': round(float(bpm), 1), 'key': key, 'scale': scale, 'kstr': round(float(strength), 2), 'mood': mood})
    except Exception as e:
        rec['err'] = str(e)[:200] or e.__class__.__name__
    return rec


# ---------- Main flow ----------

def find_files(roots, excludes):
    for root in roots:
        root = os.path.abspath(os.path.expanduser(root))
        for dirpath, dirnames, filenames in os.walk(root, followlinks=True):
            # hidden folders and the duplicates moved aside by Xplorio ("Library check") are not part of the library
            dirnames[:] = sorted(d for d in dirnames if not d.startswith('.') and d not in ('Xplorio Trash', 'Xplorio Duplicates'))
            for fn in sorted(filenames):
                if fn.startswith('._') or os.path.splitext(fn)[1].lower() not in AUDIO_EXT:
                    continue
                p = os.path.join(dirpath, fn)
                if any(fnmatch.fnmatch(p, x) for x in excludes):
                    continue
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                yield p, st.st_size, int(st.st_mtime)


def load_done(out):
    done = {}
    if os.path.exists(out):
        with open(out, encoding='utf-8') as f:
            for line in f:
                try:
                    o = json.loads(line)
                    done[o['p']] = o
                except Exception:
                    pass
    return done


def track_key(o):
    """artist + title like the tag service compares them (plays.js norm)"""
    def norm(s):
        s = unicodedata.normalize('NFKD', str(s or ''))
        s = ''.join(c for c in s if not unicodedata.combining(c)).lower()
        s = re.sub(r'^the\s+', '', s).replace('&', 'and')
        return re.sub(r'[^a-z0-9]+', '', s)
    return norm(o.get('ar')) + '|' + norm(o.get('ti')) if o.get('ar') and o.get('ti') else ''


BASES = ('/', '/Volumes', '/mnt', '/media')


def drive_there(p):
    """the nearest existing folder above p is more than the place where drives hang (/Volumes, /mnt …)"""
    d = os.path.dirname(p)
    while d and d != os.path.dirname(d) and d not in BASES:
        if os.path.isdir(d):
            return True
        d = os.path.dirname(d)
    return False


def compact(out, done, seen_roots, present, prune=False, keep_missing=False, clean=False):
    """remove duplicate lines and drop entries for deleted files under the scanned folders;
    prune: also drop everything outside these folders (old paths, other drives), with a backup <out>.bak;
    clean: outside these folders drop only entries of files that are gone (drive connected) and old paths whose track
    is analysed inside as well (like "Clean up analysis" in Xplorio on the Mac), with a backup <out>.bak;
    keep_missing: keep entries of files no longer in the scanned folders (import folder emptied after copying)"""
    seen_roots = [r for r in seen_roots if os.path.isdir(r)]   # share disconnected in the meantime: keep its entries
    keep, dropped = [], 0
    inside_keys = set()
    if clean:
        inside_keys = set(track_key(o) for p, o in done.items()
                          if any(p.startswith(r + os.sep) for r in seen_roots) and (p in present or keep_missing)) - {''}
    for p, o in done.items():
        inside = any(p.startswith(r + os.sep) for r in seen_roots)
        if (inside and p not in present and not keep_missing) or (prune and not inside):
            dropped += prune and not inside
            continue
        if clean and not inside and ((not os.path.exists(p) and drive_there(p)) or track_key(o) in inside_keys):
            dropped += 1
            continue
        keep.append(o)
    if dropped:
        shutil.copy2(out, out + '.bak')
        print('--%s: %d entries outside the given folders removed (backup: %s.bak)' % ('prune' if prune else 'clean', dropped, out))
    with open(out + '.neu', 'w', encoding='utf-8') as f:
        for o in keep:
            f.write(json.dumps(o, ensure_ascii=False) + '\n')
    os.replace(out + '.neu', out)
    return len(keep), sum(1 for o in keep if not o.get('err'))


def player_state(base):
    """Volumio state ('play', 'pause', 'stop' …), None if the player does not answer"""
    try:
        with urllib.request.urlopen(base.rstrip('/') + '/api/v1/getState', timeout=10) as r:
            return str(json.loads(r.read().decode('utf-8')).get('status') or 'stop')
    except Exception:
        return None


def wait_for_player(base, minutes):
    """wait until the player is reachable and not playing; returns the time waited in seconds"""
    t, said = time.time(), None
    while True:
        st = player_state(base)
        if st is not None and st != 'play':
            if said:
                print('  continuing (%s)' % time.strftime('%H:%M'), flush=True)
            return time.time() - t
        why = 'player is playing' if st == 'play' else 'player not reachable'
        if why != said:
            print('  paused, %s (%s); checking again every %d min' % (why, time.strftime('%H:%M'), minutes), flush=True)
            said = why
        time.sleep(minutes * 60)


PASSWORD = None                               # password for the services on the player, if one is set there


def ask_password(base):
    """The player has a password for the services: then the upload needs it (asked once, or XPLORIO_PASSWORD)."""
    global PASSWORD
    try:
        with urllib.request.urlopen(base.rstrip('/') + '/services', timeout=10) as r:
            needed = json.loads(r.read().decode('utf-8')).get('pw')
    except Exception:
        return                                # not reachable now: the upload says so later
    if needed:
        PASSWORD = os.environ.get('XPLORIO_PASSWORD') or getpass.getpass('Password for the services on the player: ')


def upload(out, base):
    url = base.rstrip('/') + '/essentia'
    with open(out, 'rb') as f:
        data = f.read()
    headers = {'Content-Type': 'application/x-ndjson'}
    if PASSWORD:
        headers['X-Xplorio-Password'] = PASSWORD
    req = urllib.request.Request(url, data=data, method='POST', headers=headers)
    with urllib.request.urlopen(req, timeout=300) as r:
        j = json.loads(r.read().decode('utf-8'))
    if not j.get('ok'):
        why = {'auth': 'wrong or missing password for the services (XPLORIO_PASSWORD)',
               'locked': 'too many wrong passwords, try again in %s s' % j.get('wait')}.get(j.get('error'), str(j.get('error')))
        sys.exit('Upload failed: ' + why)
    print('Uploaded: %d entries; on the player %d of %d tracks matched.' % (j['tracks'], j['matched'], j['library']))
    if j.get('full'):
        print('Note: the player keeps at most %d entries; the rest of the file is not used.' % j['tracks'])


def upload_partial(done, out, base, player):
    """Upload the progress so far (only the newest entry per file) without ending the run; True if uploaded.
    Not while the player is playing: the next partial upload or the end of the run catches up."""
    if player and player_state(player) in (None, 'play'):
        return False
    tmp = out + '.zwischenstand'
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            for o in done.values():
                f.write(json.dumps(o, ensure_ascii=False) + '\n')
        print('  uploading progress so far (%s) …' % time.strftime('%H:%M'), flush=True)
        upload(tmp, base)
        return True
    except SystemExit as e:                   # the tag service answered with an error
        print('  ' + str(e), flush=True)
    except Exception as e:
        print('  Upload failed: %s' % e, flush=True)
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass
    return True                               # don't retry right away


def main():
    ap = argparse.ArgumentParser(description='Analyse the music collection with Essentia (BPM, mood, energy, style).')
    ap.add_argument('roots', nargs='*', help='music folders (several allowed; symlinks are followed)')
    ap.add_argument('--out', default='essentia.jsonl', help='result file (default: essentia.jsonl)')
    ap.add_argument('--models', default=os.path.expanduser('~/.cache/mx-essentia'), help='folder for the models')
    ap.add_argument('--seconds', type=int, default=120, help='listen to only this many seconds from the middle (0 = whole track)')
    ap.add_argument('--jobs', type=int, default=None, help='parallel processes (default: a quarter of the cores, '
                    'half when only the quick checks of older files are due)')
    ap.add_argument('--exclude', action='append', default=[], help='pattern for paths to skip, e.g. "*/Audiobooks/*"')
    ap.add_argument('--retry-errors', action='store_true', help='retry files that had errors')
    ap.add_argument('--prune', action='store_true', help='remove entries outside the given music folders '
                    '(old paths, other drives); backup in <out>.bak')
    ap.add_argument('--clean', action='store_true', help='remove old entries outside the given music folders: files '
                    'that are gone (drive connected) and old paths of tracks analysed inside as well; backup in <out>.bak')
    ap.add_argument('--keep-missing', action='store_true', help='keep the results of files no longer in the given '
                    'folders, e.g. an import folder emptied after copying the music to the player')
    ap.add_argument('--profile', action='store_true', help='print the time per analysis step (for speeding up)')
    ap.add_argument('--throttle-file', metavar='FILE', default='',
                    help='while this file exists (the player is playing) only one file is analysed at a time')
    ap.add_argument('--max-minutes', type=int, default=30,
                    help='skip longer files, they are loaded whole (default 30, 0 = all)')
    ap.add_argument('--limit', type=int, default=0, help='analyse at most this many files (for trying it out)')
    ap.add_argument('--upload', metavar='URL', help='upload to the tag service afterwards, e.g. http://<player>:8766')
    ap.add_argument('--ffmpeg', metavar='PATH', help='ffmpeg for files Essentia cannot read '
                                                    '(default: search automatically; "off" = do not use)')
    ap.add_argument('--player', metavar='URL', help='the files are on this player (e.g. connected via SMB): '
                                                   'analyse only while it is reachable and not playing, e.g. http://<player>')
    ap.add_argument('--player-wait', type=int, default=10, metavar='MIN',
                    help='with --player: minutes until the next check (default 10)')
    ap.add_argument('--upload-every', type=int, default=None, metavar='MIN',
                    help='upload the progress this often, only while the player is not playing '
                         '(default with --player 120, else 0 = only at the end)')
    a = ap.parse_args()
    global RETRY_XF
    RETRY_XF = bool(a.retry_errors)
    a.jobs_auto = a.jobs is None
    if a.jobs is None:
        a.jobs = max(1, (os.cpu_count() or 4) // 4)
    if not a.roots and not a.upload:
        ap.error('give music folders (or only --upload)')
    if a.prune and a.keep_missing:
        ap.error('--prune and --keep-missing do not go together')
    if a.prune and a.clean:
        ap.error('--prune already removes everything outside the folders; --clean is not needed with it')
    a.player_wait = max(1, a.player_wait)
    if a.player and '//' not in a.player:
        a.player = 'http://' + a.player
    if a.player and not a.upload:             # upload the result afterwards: tag service on the same device
        u = urllib.parse.urlsplit(a.player)
        a.upload = '%s://%s:8766' % (u.scheme or 'http', u.hostname)
    if a.upload_every is None:
        a.upload_every = 120 if a.player else 0
    if a.upload:
        ask_password(a.upload)

    if a.roots:
        fetch_models(a.models)
        try:
            import mutagen  # noqa: F401  (the quality check and the encoder need it; tags fall back to Essentia)
        except ImportError:
            print('Error: mutagen is missing in this Python (%s): no quality check and no encoder. '
                  'Install it with: %s -m pip install --user mutagen' % (sys.executable, sys.executable), flush=True)
        ffmpeg = find_ffmpeg(a.ffmpeg)
        print('ffmpeg as fallback: ' + (ffmpeg or 'none (brew install ffmpeg)'), flush=True)
        roots = [os.path.abspath(os.path.expanduser(r)) for r in a.roots]
        if a.player:
            wait_for_player(a.player, a.player_wait)
        for r in roots:
            if not os.path.isdir(r):          # e.g. share not connected: otherwise all entries under it would count as deleted
                sys.exit('Folder not found: %s (network drive: connected in the Finder?)' % r)
        done = load_done(a.out)
        # recognise moved files (other drive, other folder structure) by file name and size
        by_name = {}
        for q, o in done.items():
            k = (os.path.basename(q), o.get('sz'))
            if k not in by_name or (o.get('v') == VERSION and not o.get('err')):   # prefer a current, error-free one
                by_name[k] = q
        present, todo, moved, hr_only = set(), [], [], []
        for p, size, mtime in find_files(roots, a.exclude):
            present.add(p)
            o = done.get(p)
            if o is None:
                q = by_name.get((os.path.basename(p), size))
                if q and q in done and q not in present:
                    o = dict(done[q], p=p, mt=mtime)
                    done[p] = o
                    moved.append(o)
            if o and o.get('sz') == size and o.get('mt') == mtime and o.get('v') == VERSION and not (a.retry_errors and o.get('err') and not o.get('skip')):
                if not o.get('err') and needs_extra(p, o):
                    if RETRY_XF and o.get('xerr'):                 # the worker processes do not see RETRY_XF: forget the old try
                        o = {k: v for k, v in o.items() if k not in ('xv', 'xerr')}
                    hr_only.append((p, size, mtime, False, o))     # analysed before the newer checks existed: only those
                continue
            # after a crash read with ffmpeg right away, else it crashes again
            todo.append((p, size, mtime, bool(ffmpeg and o and o.get('err') in (CRASH, CRASH_OLD))))
        if moved:
            with open(a.out, 'a', encoding='utf-8') as f:   # record right away, even if the run is aborted
                for o in moved:
                    f.write(json.dumps(o, ensure_ascii=False) + '\n')
            again = set(j[0] for j in todo)
            print('%d files recognised in a new location (file name and size), %d of them without a new analysis.'
                  % (len(moved), sum(1 for o in moved if o['p'] not in again)), flush=True)
        if hr_only and not todo and a.jobs_auto and not any(xf_stale(j[4]) for j in hr_only):
            a.jobs = max(a.jobs, (os.cpu_count() or 4) // 2)   # only the quick checks: no models, more at once
        todo += hr_only                       # after the new files: the quick check of older ones
        if a.limit:
            todo = todo[:a.limit]
        print('%d audio files found, %d to analyse (%d processes).' % (len(present), len(todo), a.jobs), flush=True)
        if hr_only:
            nx = sum(1 for j in hr_only if xf_stale(j[4]))
            if nx:
                print('%d of them only need the newer checks; %d get instruments, themes and sound (Effnet only, '
                      'no full analysis).' % (len(hr_only), nx), flush=True)
            else:
                print('%d of them only need the newer checks (quality, beginning and end; fast).' % len(hr_only), flush=True)
        if todo:
            t0, n, errs, skips, prof = time.time(), 0, 0, 0, {}
            marks = a.out + '.laeuft'
            os.makedirs(marks, exist_ok=True)
            for x in os.listdir(marks):
                os.remove(os.path.join(marks, x))
            ctx = mp.get_context('spawn')

            def pool():
                return cf.ProcessPoolExecutor(a.jobs, mp_context=ctx, initializer=worker_init,
                                              initargs=(a.models, a.seconds, a.profile, a.max_minutes, marks, ffmpeg))

            def handle(f, rec):
                nonlocal n, errs, skips
                for k, v in rec.pop('_t', {}).items():
                    prof[k] = prof.get(k, 0) + v
                f.write(json.dumps(rec, ensure_ascii=False) + '\n')
                f.flush()
                done[rec['p']] = rec
                n += 1
                if rec.get('skip'):
                    skips += 1
                    print('  skipped: %s: %s' % (rec['p'], rec['err']), flush=True)
                elif rec.get('err'):
                    errs += 1
                    print('  Error: %s: %s' % (rec['p'], rec['err']), flush=True)
                if n % 25 == 0 or n == len(todo):
                    el = time.time() - t0
                    eta = el / n * (len(todo) - n)
                    print('  %d/%d  (%.1f s per file, about %d min left, %d errors, %d skipped)'
                          % (n, len(todo), el / n, eta / 60, errs, skips), flush=True)

            queue = list(reversed(todo))
            solo = []
            blind = 0
            ff_tried = set()                  # already retried once with ffmpeg after a crash
            ex = pool()
            running = {}
            up_t, up_n = time.time(), 0          # last partial upload: time and number of files up to then
            try:
                with open(a.out, 'a', encoding='utf-8') as f:
                    while queue or running or solo:
                        hold = False
                        if a.player and (queue or solo) and player_state(a.player) in (None, 'play'):
                            if running:
                                hold = True          # playing or off: start nothing new, running jobs finish
                            else:
                                t0 += wait_for_player(a.player, a.player_wait)   # keep the pause out of the time estimate
                        if hold:
                            pass
                        elif solo:                   # suspects after a crash one at a time, so it is clear which one it was
                            if not running:
                                job = solo.pop()
                                running[ex.submit(analyse, job)] = job
                        else:
                            # with --player no files queued ahead: when playback starts only running jobs finish
                            # music plays on this computer (--throttle-file): one at a time, nothing queued ahead;
                            # running jobs finish, an import that ends with the analysis still gets through
                            slow = bool(a.throttle_file) and os.path.exists(a.throttle_file)
                            while queue and len(running) < (1 if slow else a.jobs * (1 if a.player else 2)):
                                job = queue.pop()
                                running[ex.submit(analyse, job)] = job
                        fin, _ = cf.wait(running, return_when=cf.FIRST_COMPLETED)
                        broken = False
                        for fu in fin:
                            job = running.pop(fu)
                            try:
                                handle(f, fu.result())
                            except cf.process.BrokenProcessPool:
                                broken = True
                                queue.append(job)
                        if a.upload and a.upload_every and n > up_n and time.time() - up_t >= a.upload_every * 60:
                            if upload_partial(done, a.out, a.upload, a.player):
                                up_t, up_n = time.time(), n
                        if broken:
                            # a worker process crashed (and took the others down with it). The files on the
                            # markers are suspects: retry them one at a time; if one crashes alone, it counts as an error.
                            alone = len(running) == 0 and sum(1 for _ in fin) == 1
                            crashed = set()
                            for x in os.listdir(marks):
                                with open(os.path.join(marks, x), encoding='utf-8') as m:
                                    crashed.add(m.read())
                                os.remove(os.path.join(marks, x))
                            for fu, job in running.items():
                                queue.append(job)
                            running = {}
                            if alone and crashed:
                                for j in todo:
                                    if j[0] not in crashed:
                                        continue
                                    if ffmpeg and not j[3] and j[0] not in ff_tried:   # once more on its own, with ffmpeg
                                        ff_tried.add(j[0])
                                        solo.append((j[0], j[1], j[2], True) + tuple(j[4:]))
                                        queue = [q for q in queue if q[0] != j[0]]
                                    elif len(j) > 4 and j[4]:   # only the newer checks crashed: the analysis stays
                                        handle(f, crashed_extras(j[0], j[4]))
                                    else:
                                        handle(f, {'v': VERSION, 'p': j[0], 'sz': j[1], 'mt': j[2], 'err': CRASH})
                            else:
                                solo += [j for j in queue if j[0] in crashed]
                            queue = [j for j in queue if j[0] not in crashed]
                            if not crashed:          # unclear which: lose nothing, just start again
                                blind += 1
                                if blind >= 3:
                                    sys.exit('The worker processes keep crashing (check the Essentia/TensorFlow installation).')
                                print('  Worker process crashed, continuing …', flush=True)
                            else:
                                blind = 0
                            ex.shutdown(wait=False, cancel_futures=True)
                            ex = pool()
            except KeyboardInterrupt:
                ex.shutdown(wait=False, cancel_futures=True)
                print('\nAborted. The next run continues from here.')
                if a.upload and n > up_n:          # don't wait for the end of the next run to get the progress to the player
                    if a.player and player_state(a.player) in (None, 'play'):
                        print('Player is playing or not reachable: not uploaded, the next run will do it.')
                    else:
                        print('Uploading the progress so far (Ctrl-C aborts) …', flush=True)
                        try:
                            upload_partial(done, a.out, a.upload, None)
                        except KeyboardInterrupt:
                            print('\nUpload aborted.')
                sys.exit(1)
            ex.shutdown()
            try:
                os.rmdir(marks)
            except OSError:
                pass
            if prof and n:
                print('Time per file by step: ' + ', '.join('%s %.1f s' % (k, v / n) for k, v in prof.items()))
        # entries at the old location of moved files: if the file is no longer there, the entry moves
        here = set((os.path.basename(p), done[p].get('sz')) for p in present if p in done)
        for q in [q for q in done if q not in present and (os.path.basename(q), done[q].get('sz')) in here]:
            if not os.path.exists(q):
                del done[q]
        kept, ok = compact(a.out, done, roots, present, a.prune, a.keep_missing, a.clean)
        print('Done: %d entries in %s, %d of them analysed.' % (kept, a.out, ok))

    if a.upload:
        if a.player:
            wait_for_player(a.player, a.player_wait)   # don't upload while the player is playing
        upload(a.out, a.upload)


if __name__ == '__main__':
    main()
