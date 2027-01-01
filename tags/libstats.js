/* Library overview ("Bibliothek" next to the statistics): what is in the whole library or in a filtered part of it,
   counted from the tags (genre, year, file type), the mood tags and the audio analysis (essentia.js). The same filter
   gives the album and track lists behind a bar and the dice mix of the view. Node 8, ES5 only.

   build(tl, albumList, moodOf, albumDir) -> index: one row per track of library-tracks.json ([artist, title, file,
   seconds, album, album genre]); moodOf(artist, title) -> mood result (moodtags.js / essentia.js) or null.
   A filter is an object {dim: value} (multi-valued dims: an array, every value must be there):
     ge genre · st strongest style · ar artist · dec decade · yr year · fmt file type · q resolution (lossy, cd, hires, dsd)
     mood strongest mood · en energy 1-5 · bpm tempo (start of a 20 BPM step) · key (A, Am …) · voice (female, male,
     vocal, instr) · lang language of the vocals · inst instruments · theme themes · snd sound (acoustic, electronic) */
var plays = require('./plays.js');

/* dims that belong to the album (tags of the folder); the others come from the single track */
var ALBUM_DIMS = ['ge', 'dec', 'yr', 'fmt', 'q'];
var MULTI = ['inst', 'theme', 'snd'];
var DIMS = ['ge', 'st', 'ar', 'dec', 'yr', 'fmt', 'q', 'mood', 'en', 'bpm', 'key', 'voice', 'lang', 'inst', 'theme', 'snd'];
var NUMERIC = ['dec', 'yr', 'en', 'bpm'];
var TOP = {ge: 40, st: 40, ar: 30, key: 24, inst: 30, theme: 20, lang: 20, fmt: 12};   /* longest lists sent; the rest is "other" */
var Q_ORDER = ['dsd', 'hires', 'cd', 'lossy'], VOICE_ORDER = ['female', 'male', 'vocal', 'instr'];
var BPM_STEP = 20, BPM_LO = 60, BPM_HI = 180;

/* album file info (albums.fileInfo: ext, bits, rate, codec) -> resolution class */
function qualityOf(fi) {
  if (!fi || !fi.ext) return '';
  var ext = String(fi.ext).toLowerCase(), rate = fi.rate || 0, bits = fi.bits || 0;
  if (/^(dsf|dff|dsd)$/.test(ext) || rate >= 2822400) return 'dsd';
  if (/^(mp3|mp2|ogg|oga|opus|wma|aac|mpc)$/.test(ext) || (/^(m4a|mp4)$/.test(ext) && fi.codec === 'aac')) return 'lossy';
  if (bits > 16 || rate > 48000) return 'hires';
  return 'cd';
}
function bpmStep(bpm) {
  if (typeof bpm !== 'number' || !(bpm > 0)) return 0;
  var b = Math.floor(bpm / BPM_STEP) * BPM_STEP;
  return Math.max(BPM_LO - BPM_STEP, Math.min(BPM_HI, b));   /* "below 60" and "180 and more" as one step each */
}
function voiceOf(fx) {
  if (fx.indexOf('v:female') >= 0) return 'female';
  if (fx.indexOf('v:male') >= 0) return 'male';
  if (fx.indexOf('v:vocal') >= 0) return 'vocal';
  if (fx.indexOf('v:instr') >= 0) return 'instr';
  return '';
}
function tokens(fx, prefix) {
  var out = [];
  fx.forEach(function(x){ if (x.indexOf(prefix) === 0) out.push(x.slice(prefix.length)); });
  return out;
}
function extOf(f) { var m = /\.([a-z0-9]+)$/i.exec(String(f || '')); return m ? m[1].toUpperCase() : ''; }

function Row(t, a, r, dir) {
  this.t = t; this.dir = dir;
  this.ar = t[0]; this.ark = plays.norm(t[0]);
  this.ge = (a && a.ge) || t[5] || '';
  this.yr = (a && a.y) || 0;
  this.dec = this.yr ? this.yr - this.yr % 10 : 0;
  this.fmt = extOf(t[2]);
  this.q = qualityOf(a && a.fi);
  var fx = (r && r.fx) || [];
  this.st = (r && r.style && r.style[0]) || '';
  this.mood = (r && r.mood && r.mood[0]) || '';
  this.en = (r && r.energy) || 0;
  this.bpm = bpmStep(r && r.bpm);
  this.key = (r && r.key) || '';
  this.voice = voiceOf(fx);
  this.lang = (r && r.lang) || '';
  this.inst = tokens(fx, 'i:'); this.theme = tokens(fx, 't:'); this.snd = tokens(fx, 's:');
  this.tags = !!(r && (r.src !== 'audio' || r.tags));   /* mood tags of the track or artist (Last.fm, MusicBrainz), with or without audio */
  this.au = !!(r && r.audio);                          /* audio analysis */
  this.xv = !!(r && r.audio && (this.inst.length || this.theme.length || this.snd.length || fx.some(function(x){ return /^v:(fe)?male$/.test(x); })));
}

function build(tl, albumList, moodOf, albumDir) {
  var byDir = {};
  (albumList || []).forEach(function(a){ byDir[a.dir] = a; });
  var rows = [];
  (tl || []).forEach(function(t){
    if (!t || !t[2]) return;
    var dir = albumDir(t[2]);
    rows.push(new Row(t, byDir[dir], moodOf(t[0], t[1], t[4]), dir));
  });
  return {rows: rows, byDir: byDir};
}

/* filter from the query (JSON) -> clean object with known dims only; null if invalid */
function parse(json) {
  var o;
  if (json && typeof json === 'object') o = json;
  else {
    try { o = JSON.parse(String(json || '{}')); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  var f = {};
  DIMS.forEach(function(d){
    if (!Object.prototype.hasOwnProperty.call(o, d)) return;
    var v = o[d];
    if (MULTI.indexOf(d) >= 0) {
      v = (Array.isArray(v) ? v : [v]).map(String).filter(Boolean).slice(0, 5);
      if (v.length) f[d] = v;
    } else if (NUMERIC.indexOf(d) >= 0) {
      v = parseInt(v, 10);
      if (isFinite(v)) f[d] = v;
    } else if (typeof v === 'string' || typeof v === 'number') f[d] = String(v).slice(0, 200);
  });
  return f;
}

/* ark: plays.norm(f.ar), once per filter */
function matches(row, f, ark) {
  for (var d in f) {
    if (!Object.prototype.hasOwnProperty.call(f, d)) continue;
    if (d === 'ar') { if (row.ark !== (ark !== undefined ? ark : plays.norm(f.ar))) return false; continue; }
    if (MULTI.indexOf(d) >= 0) {
      for (var i = 0; i < f[d].length; i++) if (row[d].indexOf(f[d][i]) < 0) return false;
      continue;
    }
    if (row[d] !== f[d]) return false;
  }
  return true;
}
function select(idx, f) {
  var ark = f.ar !== undefined ? plays.norm(f.ar) : undefined;
  return idx.rows.filter(function(r){ return matches(r, f, ark); });
}

/* counts per dim: [[value, tracks, albums], …] (strongest first; ordered dims by value); empty values are not counted */
function count(rows, f) {
  var acc = {};
  DIMS.forEach(function(d){ acc[d] = {}; });
  function add(d, v, dir) {
    var c = acc[d][v] || (acc[d][v] = {n: 0, dirs: {}, na: 0});
    c.n++;
    if (!c.dirs[dir]) { c.dirs[dir] = true; c.na++; }
  }
  var names = {};                                        /* artist key -> spelling of its first track */
  rows.forEach(function(r){
    DIMS.forEach(function(d){
      if (d === 'ar') { if (!names[r.ark]) names[r.ark] = r.ar; if (r.ark) add(d, r.ark, r.dir); return; }
      var v = r[d];
      if (MULTI.indexOf(d) >= 0) v.forEach(function(x){ add(d, x, r.dir); });
      else if (v) add(d, v, r.dir);
    });
  });
  var out = {};
  DIMS.forEach(function(d){
    if (f && f[d] !== undefined && MULTI.indexOf(d) < 0) return;    /* already chosen: one value only */
    var list = Object.keys(acc[d]).map(function(k){
      var c = acc[d][k];
      return [d === 'ar' ? names[k] : NUMERIC.indexOf(d) >= 0 ? +k : k, c.n, c.na];
    });
    if (f && MULTI.indexOf(d) >= 0 && f[d]) list = list.filter(function(x){ return f[d].indexOf(x[0]) < 0; });
    var byAlbum = ALBUM_DIMS.indexOf(d) >= 0;
    if (NUMERIC.indexOf(d) >= 0) list.sort(function(a, b){ return a[0] - b[0]; });
    else if (d === 'q') list.sort(function(a, b){ return Q_ORDER.indexOf(a[0]) - Q_ORDER.indexOf(b[0]); });
    else if (d === 'voice') list.sort(function(a, b){ return VOICE_ORDER.indexOf(a[0]) - VOICE_ORDER.indexOf(b[0]); });
    else list.sort(function(a, b){ return (byAlbum ? b[2] - a[2] : b[1] - a[1]) || (a[0] < b[0] ? -1 : 1); });
    if (TOP[d] && list.length > TOP[d]) list = list.slice(0, TOP[d]);
    if (list.length) out[d] = list;
  });
  return out;
}

/* overview of the filtered part: totals, counts per dim, how complete tags and analysis are */
function overview(idx, f) {
  var rows = select(idx, f), dirs = {}, artists = {}, sec = 0;
  var done = {ge: 0, yr: 0, tags: 0, mood: 0, au: 0, xv: 0, lang: 0, vocal: 0};
  rows.forEach(function(r){
    dirs[r.dir] = true;
    if (r.ark) artists[r.ark] = true;
    sec += r.t[3] || 0;
    if (r.ge) done.ge++;
    if (r.yr) done.yr++;
    if (r.tags) done.tags++;
    if (r.mood) done.mood++;
    if (r.au) done.au++;
    if (r.xv) done.xv++;
    if (r.voice && r.voice !== 'instr') { done.vocal++; if (r.lang) done.lang++; }
  });
  return {total: {tracks: rows.length, albums: Object.keys(dirs).length, artists: Object.keys(artists).length, sec: Math.round(sec)},
          library: idx.rows.length, done: done, dims: count(rows, f)};
}

function hasTrackDim(f) {
  return Object.keys(f).some(function(d){ return ALBUM_DIMS.indexOf(d) < 0; });
}

/* albums of the filtered part: {dir, al, ar, y, fi, nm: matching tracks, of: tracks of the album}; with a track filter
   the albums where the most tracks match come first, otherwise by artist and year */
function albumList(idx, f, max) {
  var hit = {}, order = [];
  select(idx, f).forEach(function(r){
    if (!hit[r.dir]) { hit[r.dir] = 0; order.push(r.dir); }
    hit[r.dir]++;
  });
  var all = {};
  if (hasTrackDim(f)) idx.rows.forEach(function(r){ if (hit[r.dir] !== undefined) all[r.dir] = (all[r.dir] || 0) + 1; });
  var list = order.map(function(d){
    var a = idx.byDir[d] || {dir: d, al: d.split('/').pop(), ar: ''};
    var o = {dir: d, al: a.al, ar: a.ar, nm: hit[d]};
    if (a.y) o.y = a.y;
    if (a.fi) o.fi = a.fi;
    if (all[d]) o.of = all[d];
    return o;
  });
  var tracky = hasTrackDim(f);
  list.sort(function(a, b){
    if (tracky && b.nm !== a.nm) return b.nm - a.nm;
    var x = plays.norm(a.ar), y = plays.norm(b.ar);
    return x < y ? -1 : x > y ? 1 : (a.y || 0) - (b.y || 0) || (a.al < b.al ? -1 : 1);
  });
  return {albums: list.slice(0, max || 1000), total: list.length};
}

/* tracks of the filtered part, by artist, album and file: {f, ar, ti, al, d} */
function trackList(idx, f, max) {
  var rows = select(idx, f);
  rows.sort(function(a, b){
    var x = a.ark, y = b.ark;
    return x < y ? -1 : x > y ? 1 : a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : a.t[2] < b.t[2] ? -1 : 1;
  });
  return {tracks: rows.slice(0, max || 500).map(function(r){ return {f: r.t[2], ar: r.t[0], ti: r.t[1], al: r.t[4] || '', d: r.t[3] || 0}; }),
          total: rows.length};
}

module.exports = {build: build, parse: parse, matches: matches, select: select, count: count, overview: overview, albumList: albumList,
                  trackList: trackList, qualityOf: qualityOf, bpmStep: bpmStep, hasTrackDim: hasTrackDim, ALBUM_DIMS: ALBUM_DIMS, DIMS: DIMS};
