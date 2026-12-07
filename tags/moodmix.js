/* Mood Mix: pick library tracks by mood, energy, style and genre (based on moodtags.Collector).
   The genre (album genre tag, library-tracks.json) is never relaxed.
   Weighted by the history (favorites … hidden gems); the same artist never directly in a row.
   If there are not enough hits, the criteria are relaxed step by step. Node 8, ES5 only. */
var moodtags = require('./moodtags.js');

var MAX_N = 200;
var MIN_MATCHES = 20;            /* only below this are the criteria relaxed */
var BPM_MIN = 40, BPM_MAX = 220;
var BPM_TOL = 8;                 /* from level 1: this many BPM off still count (half) */
var YEAR_MIN = 1900, YEAR_MAX = 2099;

function list(s) {
  return String(s || '').split(',').map(function(x){ return x.trim().toLowerCase(); }).filter(Boolean);
}

/* request -> criteria */
function parse(q) {
  var emin = parseInt(q.emin, 10), emax = parseInt(q.emax, 10), n = parseInt(q.n, 10), disc = parseFloat(q.disc);
  emin = emin >= 1 && emin <= 5 ? emin : 1; emax = emax >= 1 && emax <= 5 ? emax : 5;
  if (emin > emax) { var x = emin; emin = emax; emax = x; }
  var bmin = parseInt(q.bmin, 10), bmax = parseInt(q.bmax, 10);    /* tempo (audio analysis); 0 = no limit */
  bmin = bmin >= BPM_MIN && bmin <= BPM_MAX ? bmin : 0; bmax = bmax >= BPM_MIN && bmax <= BPM_MAX ? bmax : 0;
  if (bmin && bmax && bmin > bmax) { var y = bmin; bmin = bmax; bmax = y; }
  var ymin = parseInt(q.ymin, 10), ymax = parseInt(q.ymax, 10);    /* album year; 0 = no limit */
  ymin = ymin >= YEAR_MIN && ymin <= YEAR_MAX ? ymin : 0; ymax = ymax >= YEAR_MIN && ymax <= YEAR_MAX ? ymax : 0;
  if (ymin && ymax && ymin > ymax) { var z = ymin; ymin = ymax; ymax = z; }
  var maxd = parseInt(q.maxd, 10);                                  /* maximum length in minutes; 0 = no limit */
  maxd = maxd > 0 && maxd <= 600 ? maxd : 0;
  return {maxd: maxd, moods: list(q.moods), styles: list(q.styles), genres: list(q.genres), match: q.match === 'all' ? 'all' : 'any',
          emin: emin, emax: emax, bmin: bmin, bmax: bmax, ymin: ymin, ymax: ymax, n: Math.min(Math.max(n || 50, 1), MAX_N), disc: disc >= 0 && disc <= 1 ? disc : 0.5};
}

/* all classified tracks with result; rebuilt only when library or tags have changed */
var REBUILD_MS = 5 * 60000;
function index(coll) {
  var lib = coll.loadLib(), stamp = coll.libAt + ':' + lib.length + ':' + (coll.audio ? (coll.audio.reload(), coll.audio.mtime) : 0);
  var old = coll._mixIdx, now = Date.now();
  /* include newly collected mood tags (fetched) only after a few minutes: while collecting, the counter changes constantly */
  if (old && old.stamp === stamp && (old.fetched === coll.fetched || now - old.at < REBUILD_MS)) return old.list;
  var out = [];
  lib.forEach(function(it){
    if (!it.f) return;
    var r = coll.moodOf(it.ar, it.ti, it.al);
    if (r) out.push({it: it, r: r});
  });
  coll._mixIdx = {stamp: stamp, fetched: coll.fetched, at: now, list: out};
  return out;
}

/* level 0: strict; 1: energy ±1, tempo ±8 BPM, tracks without energy/tempo; 2: also styles ignored. -> score or 0 */
/* main: only tracks whose strongest mood (main 'mood'), strongest style ('style') or both (true) is a chosen one.
   A chosen mood or style further down the track's list (strongest first) counts less: "Entspannt, Düster" is
   mainly relaxed, so it comes up rarely in a dark mix */
function fit(r, c, level, main) {
  var s = 1;
  if (c.moods.length) {
    var w = 0, hit = 0;
    r.mood.forEach(function(m, i){ if (c.moods.indexOf(m) >= 0) { hit++; w += moodtags.rankWeight(i); } });
    if (!hit || ((main === true || main === 'mood') && c.moods.indexOf(r.mood[0]) < 0)) return 0;
    s = w / Math.min(c.moods.length, 3) + (r.mood.length === hit ? 0.25 : 0);   /* pure hits slightly ahead */
  }
  var lo = c.emin - (level ? 1 : 0), hi = c.emax + (level ? 1 : 0);
  if (r.energy === null) { if (!level && (c.emin > 1 || c.emax < 5)) return 0; s *= 0.7; }
  else if (r.energy < lo || r.energy > hi) return 0;
  else if (r.energy < c.emin || r.energy > c.emax) s *= 0.5;
  if (c.bmin || c.bmax) {
    var blo = c.bmin || 0, bhi = c.bmax || 999, tol = level ? BPM_TOL : 0;
    if (r.bpm === null || r.bpm === undefined) { if (!level) return 0; s *= 0.6; }
    else if (r.bpm < blo - tol || r.bpm > bhi + tol) return 0;
    else if (r.bpm < blo || r.bpm > bhi) s *= 0.5;
  }
  if (c.styles.length && level < 2) {
    var sh = 0, sw = 0;
    r.style.forEach(function(x, i){ if (c.styles.indexOf(x) >= 0) { sh++; sw += moodtags.rankWeight(i); } });
    if (c.match === 'all' ? sh < c.styles.length : !sh) return 0;
    if ((main === true || main === 'style') && c.styles.indexOf(r.style[0]) < 0) return 0;
    s *= 1 + 0.25 * sw;
  }
  return s * (r.src === 'artist' ? 0.6 : 1);
}

/* genre filter (case-insensitive); with no genres chosen everything matches */
function genreOk(it, c) {
  return !c.genres || !c.genres.length || c.genres.indexOf(String(it.ge || '').toLowerCase()) >= 0;
}

/* year range (album year via c.yearOf); tracks without known year are then dropped, never relaxed */
function yearOk(it, c) {
  if (!c.ymin && !c.ymax) return true;
  var y = c.yearOf ? c.yearOf(it) : 0;
  return !!y && (!c.ymin || y >= c.ymin) && (!c.ymax || y <= c.ymax);
}

/* maximum length (DJ mixes, recordings); tracks without known length match, never relaxed */
function lengthOk(it, c) {
  return !c.maxd || !it.d || it.d <= c.maxd * 60;
}

function candidates(all, c, level, main) {
  var out = [];
  all.forEach(function(x){
    if (c.skip && c.skip(x.it)) return;                  /* e.g. "don't like" */
    var s = genreOk(x.it, c) && lengthOk(x.it, c) && yearOk(x.it, c) && fit(x.r, c, level, main);
    if (s) out.push({it: x.it, r: x.r, s: s});
  });
  return out;
}

/* hit count (strict); for the chips the styles among the hits without style filter (in the chosen genre)
   and the genres among the hits without style and genre filter */
function count(coll, c) {
  var all = index(coll), styles = {}, genres = {};
  var noStyle = {moods: c.moods, styles: [], match: 'any', emin: c.emin, emax: c.emax, bmin: c.bmin, bmax: c.bmax};
  var n = 0, bpm = 0;
  all.forEach(function(x){
    if (x.r.bpm) bpm++;
    if (!fit(x.r, noStyle, 0) || !lengthOk(x.it, c) || !yearOk(x.it, c)) return;
    if (x.it.ge) genres[x.it.ge] = (genres[x.it.ge] || 0) + 1;
    if (!genreOk(x.it, c)) return;
    x.r.style.forEach(function(s){ styles[s] = (styles[s] || 0) + 1; });
    if (!c.styles.length || fit(x.r, c, 0)) n++;
  });
  function top(o, k) {
    return Object.keys(o).sort(function(a, b){ return o[b] - o[a] || (a < b ? -1 : 1); }).slice(0, k).map(function(s){ return [s, o[s]]; });
  }
  return {count: n, rated: all.length, bpm: bpm, styles: top(styles, 24), genres: top(genres, 40)};
}

/* history -> plays per track */
function playCounts(plays) {
  var pc = {};
  plays.forEach(function(e){ if (e.ar && e.ti) { var k = moodtags.trackKey(e.ar, e.ti); pc[k] = (pc[k] || 0) + 1; } });
  return pc;
}

/* best place of a chosen mood (else style) in the track's list, capped at 2 */
function tierOf(r, c) {
  var p = placeOf(r, c);
  return p < 0 ? 0 : Math.min(p, 2);
}
/* exact place of the best placed chosen mood (else style) in the track's list; -1 without choice or hit */
function placeOf(r, c) {
  var want = c.moods.length ? c.moods : c.styles, have = c.moods.length ? r.mood : r.style;
  for (var i = 0; want.length && i < have.length; i++) if (want.indexOf(have[i]) >= 0) return i;
  return -1;
}

/* build the mix. pc: playCounts(); rnd: random number 0..1 (tests) */
function build(coll, pc, c, rnd) {
  rnd = rnd || Math.random;
  var all = index(coll), level = 0, cand;
  /* first only tracks whose main mood and main style are chosen ones; enough for the whole mix: it stays with those.
     Else only the main mood, then only the main style, then everything that carries them (the weighting still puts
     main moods and styles first) */
  var tries = c.moods.length && c.styles.length ? [true, 'mood', 'style'] : c.moods.length ? ['mood'] : c.styles.length ? ['style'] : [];
  cand = [];
  for (var t = 0; t < tries.length && cand.length < c.n; t++) cand = candidates(all, c, 0, tries[t]);
  if (cand.length < c.n) for (;;) {
    cand = candidates(all, c, level);
    if (cand.length >= Math.min(c.n, MIN_MATCHES) || level === 2) break;   /* slightly fewer exact hits: rather a shorter mix */
    level++;
  }
  /* tier: where the chosen mood stands in the track's list (0 main, 1 second, 2 further down); without moods the style.
     Second-place tracks only fill up a mix that main hits cannot fill; tracks where the mood is only third or later
     only come in when the mix would otherwise be shorter than MIN_MATCHES. The mix plays main hits first. */
  cand.forEach(function(x){ x.tier = tierOf(x.r, c); });
  var keep = 0, have = 0, need = Math.min(c.n, MIN_MATCHES);
  for (; keep < 2; keep++) {
    have += cand.filter(function(x){ return x.tier === keep; }).length;
    if (have >= (keep === 0 ? c.n : need)) break;
  }
  cand = cand.filter(function(x){ return x.tier <= keep; });
  /* weighted sample: favorites (disc 0) prefer often played, hidden gems (disc 1) rarely played */
  var ex = 1 - 2 * c.disc;
  cand.forEach(function(x){
    var w = x.s * Math.pow(1 + (pc[x.it.k] || 0), ex);
    x.key = Math.pow(rnd() || 1e-9, 1 / w);
  });
  cand.sort(function(a, b){ return a.tier - b.tier || b.key - a.key; });
  /* only a few tracks per artist; if that is not enough, fill up with the rest */
  var maxPer = Math.max(2, Math.ceil(c.n / 12)), per = {}, picked = [], skipped = [];
  for (var i = 0; i < cand.length && picked.length < c.n; i++) {
    var a = moodtags.artistKey(cand[i].it.ar);
    if ((per[a] || 0) >= maxPer) { skipped.push(cand[i]); continue; }
    per[a] = (per[a] || 0) + 1;
    picked.push(cand[i]);
  }
  picked = picked.concat(skipped.slice(0, c.n - picked.length));
  /* order per tier (main hits first): never the same artist twice in a row if it can be avoided */
  var ordered = [], prev = null;
  [0, 1, 2].forEach(function(tier){
    var rest = picked.filter(function(x){ return x.tier === tier; });
    while (rest.length) {
      var left = {}, top = null, j = 0;
      rest.forEach(function(x){ var k = moodtags.artistKey(x.it.ar); left[k] = (left[k] || 0) + 1; });
      Object.keys(left).forEach(function(k){ if (k !== prev && (!top || left[k] > left[top])) top = k; });
      if (top && left[top] * 2 >= rest.length) {                   /* one artist dominates the rest: insert now */
        while (moodtags.artistKey(rest[j].it.ar) !== top) j++;
      } else {
        while (j < rest.length && moodtags.artistKey(rest[j].it.ar) === prev) j++;
        if (j === rest.length) j = 0;
      }
      var x = rest.splice(j, 1)[0];
      prev = moodtags.artistKey(x.it.ar);
      ordered.push(x);
    }
  });
  return {level: level, matches: cand.length, tracks: ordered.map(function(x){
    return {f: x.it.f, ar: x.it.ar, ti: x.it.ti, al: x.it.al, ge: x.it.ge || '', d: x.it.d, mood: x.r.mood, energy: x.r.energy,
            style: x.r.style, src: x.r.src, bpm: x.r.bpm || null, key: x.r.key || null, plays: pc[x.it.k] || 0,
            /* why in the mix (explanation sheet): place of the chosen mood (0 = main), exact hit or relaxed,
               energy from the audio analysis or the tags */
            place: placeOf(x.r, c), exact: !!fit(x.r, c, 0), esrc: x.r.energy === null ? null : x.r.esrc || 'tags'};
  })};
}

module.exports = {index: index, parse: parse, count: count, build: build, playCounts: playCounts, fit: fit, yearOk: yearOk};
