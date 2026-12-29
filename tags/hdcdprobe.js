/* HDCD in the library: does an album carry HDCD codes? Unlike MQA no tag tells: the codes sit in the lowest bit of the
   samples, so one track per folder is decoded through FFmpeg's "hdcd" filter (in the background, low priority, as the
   damaged-files check in integrity.js), which ends with "HDCD detected: no" or
   "HDCD detected: yes, peak_extend: never enabled|enabled intermittently|enabled permanently, max_gain_adj: -2.0 dB, …".
   Only lossless CD-format folders (44.1 kHz, 16 bit, stereo per MPD) are looked at, only the first 5 minutes of their
   first track (the codes come all along; a CD with HDCD has them on every track).
   Result per folder: 1 HDCD codes without any effect (no peak extend, no gain adjustment: decoding changes only the level),
   2 HDCD with an audible effect (peak extend or low-level gain adjustment used), -1 no HDCD. Kept in opts.file
   ({v: 2, n, open, left, at, d: {dir: [file, last-modified, result, peak extend 0|1|2, gain dB]}}) with MPD's
   last-modified of the probed file, so only new or changed folders are decoded again. n counts the changes of the HDCD
   folders (stamp()); open: a round is running (left: folders still to probe), at: end of the last round. A round cut
   short by a restart of the tag service goes on with the next feed (tag-service.js feeds a few minutes after the start).
   opts: root (music folder), file, ffmpeg (path, default integrity.find()), spawn, prio, lower (lowprio.js), write(file,
         text), pauseMs (between two files, or a function), timeoutMs (per file), hold(cb(busy)) / holdMs (wait while music plays, lowprio.whenIdle), onChange() (the HDCD folders changed;
         called at most every opts.changeMs, default 10 minutes, and at the end of a round).
   Node 8, ES5 only. */
var fs = require('fs'), path = require('path'), cp = require('child_process');
var lowprio = require('./lowprio.js');

var LOSSLESS_RE = /\.(flac|wav|aiff?|wv|ape|tta|m4a|alac)$/i;
var CD_FORMAT = '44100:16:2';
var PROBE_SECONDS = 300;
var ERR_MAX = 8000;                                      /* the last bytes of stderr kept: the result line comes at the end */
var SAVE_EVERY = 20;
var PE = {'never enabled': 0, 'enabled intermittently': 1, 'enabled permanently': 2};

/* FFmpeg's stderr -> {r: -1 | 1 | 2, pe, gain} or null (no result line: no hdcd filter, unreadable file).
   FFmpeg can set up the filter twice (e.g. m4a: once more when the decoder reports its format); each instance prints its
   line, the first one often "no" before it saw any audio. Any "yes" counts, the last one */
function parse(text) {
  var re = /HDCD detected: (yes|no)([^\n]*)/g, x, m = null;
  while ((x = re.exec(String(text || '')))) if (!m || m[1] === 'no' || x[1] === 'yes') m = x;
  if (!m) return null;
  if (m[1] === 'no') return {r: -1, pe: 0, gain: 0};
  var p = /peak_extend: ([a-z ]+?)\s*,/.exec(m[2]), g = /max_gain_adj: (-?\d+(?:\.\d+)?) dB/.exec(m[2]);
  var pe = p && PE.hasOwnProperty(p[1]) ? PE[p[1]] : 0, gain = g ? parseFloat(g[1]) : 0;
  return {r: pe || gain ? 2 : 1, pe: pe, gain: gain};
}
/* FFmpeg without the filter (built without it, too old) */
function noFilter(text) { return /No such filter: '?hdcd|Filter not found|hdcd.*not found/i.test(String(text || '')); }

/* songs (libcheck.mpdWalk) -> {dir: song to probe} for the folders in CD format: most of their songs lossless and
   44100:16:2 (MPD's format); the first track by file name */
function candidates(songs) {
  var by = {};
  (songs || []).forEach(function(s){
    if (!s || !s.file || /(^|\/)\./.test(s.file)) return;
    var d = path.dirname(s.file);
    (by[d] = by[d] || []).push(s);
  });
  var out = {};
  Object.keys(by).forEach(function(d){
    var list = by[d], cd = list.filter(function(s){ return LOSSLESS_RE.test(s.file) && s.format === CD_FORMAT; });
    if (!cd.length || cd.length * 2 < list.length) return;
    cd.sort(function(a, b){ return a.file < b.file ? -1 : a.file > b.file ? 1 : 0; });
    out[d] = cd[0];
  });
  return out;
}

function HdcdScan(opts) {
  this.o = opts || {};
  this.queue = []; this.run = null; this.dirty = 0; this.changed = false; this.changedAt = 0;
  this.missing = false;                                  /* ffmpeg (or its hdcd filter) is not there */
  this.c = {v: 2, n: 0, d: {}};
  try {
    var j = JSON.parse(fs.readFileSync(this.o.file, 'utf8'));
    if (j && j.v === 2 && j.d) this.c = {v: 2, n: j.n || 0, d: j.d, at: j.at || null, open: !!j.open, left: j.left || 0};
    else if (j && j.v === 1 && j.d) {                    /* version 1 read only ffmpeg's first line: its "no" is probed again */
      this.c.n = (j.n || 0) + 1;
      Object.keys(j.d).forEach(function(d){ if (j.d[d][2] > 0) this.c.d[d] = j.d[d]; }, this);
    }
  } catch (e) { /* first round */ }
}
HdcdScan.prototype.now = function() { return this.o.now ? this.o.now() : Date.now(); };
HdcdScan.prototype.bin = function() { return this.o.ffmpeg || require('./integrity.js').find(process.env).ffmpeg; };
/* changes with every change of the HDCD folders (album list: rebuilt when it differs) */
HdcdScan.prototype.stamp = function() { return this.c.n; };
/* the result for a folder: 1, 2 or 0 (no HDCD or not probed yet) */
HdcdScan.prototype.of = function(dir) { var e = this.c.d[dir]; return e && e[2] > 0 ? e[2] : 0; };
/* {r, pe, gain} of a folder, null if not probed */
HdcdScan.prototype.info = function(dir) { var e = this.c.d[dir]; return e ? {r: e[2], pe: e[3] || 0, gain: e[4] || 0} : null; };
/* songs of an HDCD folder get s.hdcd = 1|2 (duplicates.quality reads it) */
HdcdScan.prototype.apply = function(songs) {
  var self = this;
  (songs || []).forEach(function(s){ var r = s && s.file ? self.of(path.dirname(s.file)) : 0; if (r) s.hdcd = r; });
};
HdcdScan.prototype.save = function(force) {
  if (!this.dirty || (!force && this.dirty < SAVE_EVERY)) return;
  this.dirty = 0;
  try { (this.o.write || require('./atomic.js').writeAtomic)(this.o.file, JSON.stringify(this.c)); }
  catch (e) { console.error('hdcd.json: ' + e.message); }
};
HdcdScan.prototype.change = function(force) {
  if (!this.changed) return;
  var every = this.o.changeMs === undefined ? 10 * 60000 : this.o.changeMs;
  if (!force && this.now() - this.changedAt < every) return;
  this.changed = false; this.changedAt = this.now();
  this.save(true);
  if (this.o.onChange) this.o.onChange();
};
/* the songs of an album list: folders that are new or whose probed file changed go into the queue; folders gone leave
   the results */
HdcdScan.prototype.feed = function(songs) {
  var self = this, cand = candidates(songs), queue = [];
  Object.keys(this.c.d).forEach(function(d){
    if (cand[d]) return;
    if (self.c.d[d][2] > 0) { self.c.n++; self.changed = true; }
    delete self.c.d[d]; self.dirty++;
  });
  Object.keys(cand).sort().forEach(function(d){
    var s = cand[d], e = self.c.d[d];
    if (e && e[0] === s.file && e[1] === (s['last-modified'] || '')) return;
    queue.push({dir: d, file: s.file, lm: s['last-modified'] || ''});
  });
  this.queue = queue; this.total = queue.length; this.pos = 0;
  this.c.open = queue.length > 0 && !this.missing; this.c.left = queue.length;
  this.dirty++; this.save(true);
  if (!this.run && queue.length && !this.missing) this.next();
  else this.change(true);
};
/* run ffmpeg on one file -> cb(code (-1: not found, -2: timeout), last part of stderr) */
HdcdScan.prototype.exec = function(full, cb) {
  var self = this, err = '', done = false, ch, timer;
  function end(code) { if (done) return; done = true; clearTimeout(timer); cb(code, err); }
  var args = ['-hide_banner', '-nostdin', '-nostats', '-i', full, '-map', '0:a:0', '-t', String(PROBE_SECONDS), '-af', 'hdcd', '-c:a', 'pcm_s32le', '-f', 'null', '-']   /* the filter gives 32 bit */;
  var w = (this.o.prio || lowprio.wrap)(this.bin(), args);
  try { ch = (this.o.spawn || cp.spawn)(w[0], w[1], {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true}); }
  catch (e) { return setImmediate(function(){ end(-1); }); }
  if (ch.pid) (this.o.lower || lowprio.lower)(ch.pid);
  ch.stderr.on('data', function(d){ err = (err + d).slice(-ERR_MAX); });
  ch.on('error', function(e){ end(e && e.code === 'ENOENT' ? -1 : -3); });
  ch.on('close', function(code){ end(code === null ? -3 : code); });
  timer = setTimeout(function(){ try { ch.kill(); } catch (e) { /* gone */ } end(-2); }, this.o.timeoutMs || 10 * 60000);
};
HdcdScan.prototype.next = function() {
  var self = this;
  if (!this.queue.length || this.missing) {
    var was = !!this.run;
    this.run = null; this.c.at = this.now(); this.c.open = false; this.c.left = 0; this.dirty++;
    this.save(true); this.change(true);
    if (was) { var r = this.report(); console.error('hdcd: round done, ' + r.probed + ' albums probed, ' + r.hdcd + ' with HDCD (' + r.effect + ' with effect)' + (this.missing ? ', ffmpeg or its hdcd filter missing' : '')); }
    return;
  }
  this.run = this.run || {started: this.now()};
  var item = this.queue.shift();
  this.pos++; this.c.left = this.queue.length;
  (this.o.whenIdle || lowprio.whenIdle)(this.o, function(){ self.exec(path.join(self.o.root || '', item.file), function(code, err){
    var r = code === 0 ? parse(err) : null;                /* a failed run prints "no" as well */
    if (!r && (code === -1 || noFilter(err))) {          /* no ffmpeg or no hdcd filter: stop, the next feed tries again */
      self.missing = true; self.queue = [];
      setTimeout(function(){ self.missing = false; }, 6 * 3600000).unref();
      return self.next();
    }
    if (r) {
      var old = self.c.d[item.dir], was = old && old[2] > 0 ? old[2] : 0, now = r.r > 0 ? r.r : 0;
      self.c.d[item.dir] = [item.file, item.lm, r.r, r.pe, r.gain];
      self.dirty++;
      if (was !== now) { self.c.n++; self.changed = true; }
    }
    self.save(); self.change();
    var pause = typeof self.o.pauseMs === 'function' ? self.o.pauseMs() : self.o.pauseMs;
    setTimeout(function(){ self.next(); }, pause || 0);
  }); });
};
/* for the settings and the library check: progress and what was found */
HdcdScan.prototype.report = function() {
  var d = this.c.d, found = 0, effect = 0;
  Object.keys(d).forEach(function(k){ if (d[k][2] > 0) found++; if (d[k][2] === 2) effect++; });
  return {running: !!this.run, done: this.pos || 0, total: this.total || 0, probed: Object.keys(d).length, hdcd: found, effect: effect,
          missing: this.missing, at: this.c.at || null};
};

module.exports = {HdcdScan: HdcdScan, parse: parse, noFilter: noFilter, candidates: candidates, CD_FORMAT: CD_FORMAT};
