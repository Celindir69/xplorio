/* Audio analysis with Essentia (runs on the Mac, tools/essentia/analyse.py): read the result file essentia.jsonl
   and convert it per track into mood, energy 1-5, style, BPM and key. Matched by artist and title
   (like the Last.fm tags), so folder structure and drive on the Mac don't matter. Node 8, ES5 only.

   One line of the file (v = version of the analysis script):
   {"v":1,"p":"Musik/A/B/01.flac","ar":"…","ti":"…","al":"…","d":245,"bpm":118.2,"key":"A","scale":"minor",
    "mood":{"happy":0.12,"sad":0.71,"relaxed":0.64,"aggressive":0.03,"party":0.08},"dance":0.31,"voice":0.88,
    "val":4.1,"aro":3.6,"styles":[["Electronic---Trip Hop",0.41],…]} */
var discogs = require('./discogs.js');
var fs = require('fs');
var moodtags = require('./moodtags.js');
var jsonl = require('./jsonl.js');
var hiresauth = require('./hiresauth.js');

var PROB = 0.6;                  /* from this probability on a mood counts */
var RELOAD_CHECK_MS = 10000;     /* check at most this often whether the file is new */
var STYLES_MAX = 5, STYLES_MIN = 0.05;   /* strongest styles per track (like analyse.py writes them; older or other files) */
var MAX_ENTRIES = 200000;
/* newer heads (analyse.py XF_VERSION): instruments and themes count from FX_PROB on, or from FX_MIN on when the track is
   among the strongest FX_TOP of the collection for that class (the multi-label models are cautious); voice, sound and
   timbre from PROB on; background/listening and niche/mainstream are the lowest and highest third of the collection */
var FX_PROB = 0.3, FX_MIN = 0.1, FX_TOP = 0.15;        /* about 100 MB in memory; a larger file is read only this far (memory of the service) */

/* value at position q (0..1) of a sorted list */
function quantile(sorted, q) {
  if (!sorted.length) return null;
  var i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

/* one track in memory: always the same fields in the same order (compact objects in V8). Only what is evaluated:
   artist and title are in the key, path, size and the like are needed only by the analysis script on the Mac.
   intern: same text -> same string, e.g. the style names that thousands of tracks share */
function num(x) { return typeof x === 'number' ? x : null; }
function Mood(m) {
  this.happy = num(m.happy); this.sad = num(m.sad); this.relaxed = num(m.relaxed);
  this.aggressive = num(m.aggressive); this.party = num(m.party);
}
function Entry(o, intern) {
  this.al = o.al ? intern(String(o.al)) : '';
  this.bpm = num(o.bpm); this.key = o.key ? intern(String(o.key)) : ''; this.scale = o.scale ? intern(String(o.scale)) : '';
  this.mood = o.mood && typeof o.mood === 'object' ? new Mood(o.mood) : null;
  this.dance = num(o.dance); this.voice = num(o.voice); this.val = num(o.val); this.aro = num(o.aro);
  var st = (Array.isArray(o.styles) ? o.styles : []).filter(function(x){ return x && x[0] && +x[1] >= STYLES_MIN; });
  if (st.length > STYLES_MAX) st = st.sort(function(a, b){ return b[1] - a[1]; }).slice(0, STYLES_MAX);
  this.styles = st.map(function(x){ return [intern(String(x[0])), +x[1]]; });
  this.nomix = o.nomix === 1 || o.nomix === true;           /* NoMix in the comment tag (nomix.js) */
  this.hr = hiresauth.fromLine(o.hr, o.en);                         /* real quality of the file (hiresauth.js), else null */
  this.hq = hrState(o.hr);                                  /* why hr is null: 'old', 'err' (Store.hrWhy) */
  this.ed = edgesOf(o.ed);                                  /* silence and fades at both ends (xfauto.js), else null */
  this.lg = typeof o.lg === 'string' && /^[a-z]{2}$/.test(o.lg) ? intern(o.lg) : '';   /* sung language from the file's tags */
  this.xv = o.xv && !o.xerr ? 1 : 0;                        /* instruments, themes and sound analysed */
  this.fem = num(o.fem); this.acou = num(o.acou); this.elec = num(o.elec); this.brig = num(o.brig);
  this.eng = num(o.eng); this.appr = num(o.appr);
  this.inst = pairs(o.inst, intern); this.theme = pairs(o.theme, intern);
  this._c = null;                                           /* classify cache */
}

function pairs(a, intern) {
  return (Array.isArray(a) ? a : []).filter(function(x){ return x && x[0] && typeof x[1] === 'number'; })
    .map(function(x){ return [intern(String(x[0])), x[1]]; });
}

/* "hr" of a line -> '' (checked), 'err' (the check could not read the file), 'old' (line from an analysis before the check) */
function hrState(hr) {
  if (!hr || typeof hr !== 'object' || hr.na) return 'old';
  return hr.err ? 'err' : '';
}

/* "ed" of a line -> {li, lo, fi, fo} in seconds, or null (not measured, silent, error) */
function edgesOf(ed) {
  if (!ed || typeof ed !== 'object' || ed.err) return null;
  function n(x) { return typeof x === 'number' && isFinite(x) && x >= 0 ? x : 0; }
  return {li: n(ed.li), lo: n(ed.lo), fi: n(ed.fi), fo: n(ed.fo)};
}

function Store(file) {
  this.file = file; this.byKey = {}; this.n = 0; this.at = 0; this.mtime = 0; this.checked = 0; this.stats = null;
  this.reload();
}

/* reread if the file has changed; true = data has changed */
Store.prototype.reload = function(force) {
  if (!force && Date.now() - this.checked < RELOAD_CHECK_MS) return false;
  this.checked = Date.now();
  var st = null;
  try { st = fs.statSync(this.file); } catch (e) {
    if (!this.mtime) return false;
    this.byKey = {}; this.n = 0; this.mtime = 0; this.stats = null; return true;
  }
  if (!force && st.mtime.getTime() === this.mtime) return false;
  var by = {}, n = 0, aro = [], val = [], strings = {}, eng = [], appr = [], nx = 0, cls = {};
  function intern(x) { return strings.hasOwnProperty(x) ? strings[x] : (strings[x] = x); }
  var ok = jsonl.eachLine(this.file, function(l){            /* line by line: never the whole file in memory at once */
    if (n >= MAX_ENTRIES) return;
    var o = jsonl.parse(l);
    if (!o || !o.ar || !o.ti || o.err) return;
    var k = moodtags.trackKey(o.ar, o.ti);
    var list = by[k] || (by[k] = []);
    list.push(o = new Entry(o, intern));
    n++;
    if (typeof o.aro === 'number') aro.push(o.aro);
    if (typeof o.val === 'number') val.push(o.val);
    if (o.xv) {
      nx++;
      if (o.eng !== null) eng.push(o.eng);
      if (o.appr !== null) appr.push(o.appr);
      o.inst.concat(o.theme).forEach(function(x){ (cls[x[0]] || (cls[x[0]] = [])).push(x[1]); });
    }
  });
  if (!ok) return false;
  aro.sort(function(a, b){ return a - b; }); val.sort(function(a, b){ return a - b; });
  /* energy and mood quadrants relative to the own collection: DEAM values otherwise crowd in the middle */
  this.stats = {aLo: quantile(aro, 0.02), aHi: quantile(aro, 0.98), vLow: quantile(val, 0.33), vHigh: quantile(val, 0.67),
                aLow: quantile(aro, 0.33), aHigh: quantile(aro, 0.67)};
  [eng, appr].forEach(function(a){ a.sort(function(x, y){ return x - y; }); });
  this.stats.eLow = quantile(eng, 0.33); this.stats.eHigh = quantile(eng, 0.67);
  this.stats.pLow = quantile(appr, 0.33); this.stats.pHigh = quantile(appr, 0.67);
  /* per instrument or theme: the value from which a track is among the strongest FX_TOP (tracks without the class count 0) */
  var top = {};
  Object.keys(cls).forEach(function(k){
    var a = cls[k].sort(function(x, y){ return y - x; }), i = Math.floor(nx * FX_TOP);
    top[k] = i < a.length ? a[i] : 0;
  });
  this.stats.top = top;
  this.full = n >= MAX_ENTRIES;
  this.byKey = by; this.n = n; this.mtime = st.mtime.getTime(); this.at = this.mtime;
  return true;
};

/* matching entry: same album preferred, else the first */
Store.prototype.get = function(ar, ti, al) {
  this.reload();
  var list = this.byKey[moodtags.trackKey(ar, ti)];
  if (!list) return null;
  if (al && list.length > 1) {
    var a = String(al).toLowerCase();
    for (var i = 0; i < list.length; i++) if (String(list[i].al || '').toLowerCase() === a) return list[i];
  }
  return list[0];
};

/* real quality (hiresauth.js) of the analysed file with this sample rate and bit depth: of several versions of a track
   (CD and hi-res, same artist and title) the one that is this file. format: MPD's "96000:24:2"; null = none analysed */
Store.prototype.hrFor = function(ar, ti, format, file) {
  this.reload();
  var list = this.byKey[moodtags.trackKey(ar, ti)];
  if (!list) return null;
  var f = String(format || '').split(':'), rate = parseInt(f[0], 10) || 0, bits = parseInt(f[1], 10) || 0;
  var lossy = lossyOf(file, f[1]);
  for (var i = 0; i < list.length; i++) {
    var h = list[i].hr;
    if (h && (lossy === null || !!h.lossy === lossy) && (!rate || !h.sr || h.sr === rate) && (h.lossy || !bits || !h.b || h.b === bits)) return h;
  }
  return null;
};
/* why hrFor gives null for this track (quality panel): 'track' = not in the analysis file at all (other tags, not analysed
   yet), 'old' = only lines from an analysis before the quality check (the file needs a newer analysis or upload),
   'err' = the quality check could not read the file, 'version' = checked, but another version (rate, bits, MP3 vs FLAC) */
Store.prototype.hrWhy = function(ar, ti) {
  this.reload();
  var list = this.byKey[moodtags.trackKey(ar, ti)];
  if (!list) return 'track';
  var err = false, checked = false;
  for (var i = 0; i < list.length; i++) {
    if (list[i].hq === 'err') err = true;
    else if (!list[i].hq) checked = true;
  }
  return checked ? 'version' : err ? 'err' : 'old';
};
/* file "a.mp3" -> true, "a.flac" -> false, m4a: AAC (MPD's bits "f") or ALAC; null = unknown (no file given) */
function lossyOf(file, bits) {
  var m = /\.([a-z0-9]+)$/i.exec(String(file || ''));
  if (!m) return null;
  var e = m[1].toLowerCase();
  if (/^(mp3|mp2|aac|ogg|oga|opus|wma)$/.test(e)) return true;
  if (/^(m4a|mp4|m4b)$/.test(e)) return bits === 'f';
  return false;
}

/* entry -> {mood, energy, style, bpm, key, dance, voice} in the mood tag vocabulary (once per file version) */
Store.prototype.classify = function(o) {
  if (!o) return null;
  if (o._c && o._c.at === this.mtime) return o._c.r;
  var r = this.classifyNow(o);
  o._c = {at: this.mtime, r: r};
  return r;
};
Store.prototype.classifyNow = function(o) {
  var s = this.stats || {}, m = o.mood || {}, mood = [];
  function add(x) { if (mood.indexOf(x) < 0) mood.push(x); }
  if (m.happy >= PROB) add('happy');
  if (m.party >= PROB) add('uplifting');
  if (m.relaxed >= PROB) add('relaxed');
  if (m.sad >= PROB) add('sad');
  if (m.aggressive >= PROB) { add('aggressive'); add('intense'); }
  var energy = null, a = o.aro, v = o.val;
  if (typeof a === 'number' && s.aHi > s.aLo) {
    energy = Math.round(1 + 4 * (a - s.aLo) / (s.aHi - s.aLo));
    energy = Math.max(1, Math.min(5, energy));
    if (typeof v === 'number') {
      if (v <= s.vLow && a <= s.aLow) add('melancholic');
      if (v <= s.vLow && a >= s.aHigh) add('dark');
      if (v >= s.vHigh && a <= s.aLow) add('calm');
    }
  }
  /* send Discogs styles through the existing mapping like Last.fm tags (weight = probability) */
  var raw = [];
  (o.styles || []).forEach(function(x){
    var parts = String(x[0] || '').split('---'), w = Math.round((x[1] || 0) * 100);
    if (parts[1]) raw.push([parts[1], w]);
    if (parts[0]) raw.push([parts[0], Math.round(w / 2)]);
  });
  var st = raw.length ? moodtags.classify(raw) : null;
  return {mood: mood.slice(0, 4), energy: energy, style: st ? st.style : [], ds: discogs.fromAudio(o.styles), fx: fxOf(o, s), lang: o.lg,
          bpm: typeof o.bpm === 'number' ? Math.round(o.bpm) : null, key: o.key ? o.key + (o.scale === 'minor' ? 'm' : '') : null,
          dance: typeof o.dance === 'number' ? o.dance : null, voice: typeof o.voice === 'number' ? o.voice : null};
};

/* the newer heads -> attribute tokens for the Mood Mix: 'v:vocal', 'v:instr' (from every analysis), 'i:piano' (instrument),
   't:christmas' (theme), 'v:female', 'v:male',
   's:acoustic', 's:electronic', 'c:bright', 'c:dark' (timbre), 'bg' (background), 'fg' (for listening), 'niche', 'main' */
function fxOf(o, s) {
  var out = [];
  if (o.voice !== null) { if (o.voice >= PROB) out.push('v:vocal'); else if (o.voice <= 1 - PROB) out.push('v:instr'); }
  if (!o.xv) return out;
  var top = s.top || {};
  function strong(x) { return x[1] >= FX_PROB || (x[1] >= FX_MIN && top.hasOwnProperty(x[0]) && x[1] >= top[x[0]]); }
  o.inst.forEach(function(x){ if (strong(x) && x[0] !== 'voice') out.push('i:' + x[0]); });
  o.theme.forEach(function(x){ if (strong(x)) out.push('t:' + x[0]); });
  if (o.voice !== null && o.voice >= PROB && o.fem !== null) {
    if (o.fem >= PROB) out.push('v:female'); else if (o.fem <= 1 - PROB) out.push('v:male');
  }
  if (o.acou !== null && o.acou >= PROB) out.push('s:acoustic');
  if (o.elec !== null && o.elec >= PROB) out.push('s:electronic');
  if (o.brig !== null) { if (o.brig >= PROB) out.push('c:bright'); else if (o.brig <= 1 - PROB) out.push('c:dark'); }
  if (o.eng !== null && s.eLow !== null) { if (o.eng <= s.eLow) out.push('bg'); else if (o.eng >= s.eHigh) out.push('fg'); }
  if (o.appr !== null && s.pLow !== null) { if (o.appr <= s.pLow) out.push('niche'); else if (o.appr >= s.pHigh) out.push('main'); }
  return out;
}

/* extend the mood tag result (lf, may be null) with the audio analysis */
Store.prototype.combine = function(lf, ar, ti, al) {
  var o = this.get(ar, ti, al);
  return o ? merge(lf, this.classify(o)) : lf;
};

Store.prototype.status = function() {
  this.reload();
  return {tracks: this.n, at: this.at || null};
};

/* merge the Last.fm result (track/artist) and the audio analysis:
   energy and BPM from the audio, moods and styles from both (audio first) */
function merge(lf, au) {
  if (!au) return lf;
  var r = {mood: au.mood.slice(), energy: au.energy, style: au.style.slice(), ds: discogs.union(au.ds, lf && lf.ds), src: lf && lf.src === 'track' ? 'track' : 'audio',
           tags: (lf && lf.src) || '',   /* mood tags behind it (track or artist), also when src says audio */
           audio: true, bpm: au.bpm, key: au.key, dance: au.dance, voice: au.voice, fx: au.fx || [], lang: au.lang || (lf && lf.lang) || ''};   /* the file's own tag first */
  if (lf) {
    lf.mood.forEach(function(x){ if (r.mood.indexOf(x) < 0 && r.mood.length < 5) r.mood.push(x); });
    lf.style.forEach(function(x){ if (r.style.indexOf(x) < 0 && r.style.length < 5) r.style.push(x); });
    if (r.energy === null) r.energy = lf.energy;
  }
  if (r.energy !== null) r.esrc = au.energy !== null ? 'audio' : 'tags';   /* for the Mood Mix explanation */
  return r.mood.length || r.energy !== null || r.style.length || r.bpm || r.ds.length ? r : lf;
}

module.exports = {edgesOf: edgesOf, Store: Store, merge: merge, fxOf: fxOf, PROB: PROB};
