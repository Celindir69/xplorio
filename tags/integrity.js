/* Library check "Damaged files": every audio file is decoded once in the background, with low priority (lowprio.js),
   one file at a time:
     FLAC:   flac -t (every frame and its CRC, and the MD5 of the whole audio against the one in STREAMINFO; files
             without an MD5 there are only checked frame by frame and counted as "no checksum")
     others: ffmpeg -v error -i <file> -map 0:a -f null - (every error the decoder reports counts)
   Without flac, FLAC files go through ffmpeg too (no MD5 then). Without ffmpeg the other formats wait until it is there.
   Results are kept per file with its size and modification time (integrity.json): the next check only decodes files
   that are new or changed. A started round survives a restart of the tag service (resume()).
   Node 8, ES5 only.
   Repair (button in the check): MP3 files through mp3val -f, which rebuilds the frame structure ("Header missing"),
   then decoded again.
   opts: root (music folder), file (results), bins {flac, ffmpeg, mp3val} (default: find()), spawn, prio(bin, args) and
         lower(pid) (default lowprio.js), write(file, text), now(), pauseMs (between two decoded files, or a function),
         timeoutMs (per file), hold(cb(busy)) / holdMs (wait while music plays, lowprio.whenIdle), platform */
var fs = require('fs'), path = require('path'), cp = require('child_process');
var lowprio = require('./lowprio.js');

var AUDIO_RE = /\.(flac|mp3|m4a|mp4|aac|ogg|oga|opus|wav|aiff?|dsf|dff|wv|ape|wma|alac|mpc|tta)$/i;
var SAVE_EVERY = 25;                                     /* decoded files between two saves of integrity.json */
var SAVE_MS = 60000;
var ERR_MAX = 4000;                                      /* bytes of stderr kept per file */

/* the program: env, else where Homebrew, MacPorts and Debian put it (launchd and services have a short PATH), else PATH */
function findBin(name, env, exists, platform) {
  if (env) return env;
  if ((platform || process.platform) === 'win32') return name;    /* spawn finds name.exe on PATH (winget, scoop, by hand) */
  var c = ['/opt/homebrew/bin/', '/usr/local/bin/', '/opt/local/bin/', '/usr/bin/', '/bin/']
    .map(function(d){ return d + name; }).filter(exists)[0];
  return c || name;
}
function find(env, exists, platform) {
  exists = exists || function(f){ try { return fs.statSync(f).isFile(); } catch (e) { return false; } };
  env = env || {};
  return {flac: findBin('flac', env.FLAC, exists, platform), ffmpeg: findBin('ffmpeg', env.FFMPEG, exists, platform),
          mp3val: findBin('mp3val', env.MP3VAL, exists, platform)};
}

/* is the MD5 in STREAMINFO set? FLAC header: "fLaC", block header (4), STREAMINFO (34) with the MD5 in its last 16 bytes;
   an ID3v2 block in front is skipped. -> true | false | null (not a FLAC header) */
function flacMd5Set(buf) {
  if (!buf || buf.length < 42) return null;
  var o = 0;
  if (buf.toString('latin1', 0, 3) === 'ID3' && buf.length >= 10) {
    o = 10 + ((buf[6] & 0x7f) << 21 | (buf[7] & 0x7f) << 14 | (buf[8] & 0x7f) << 7 | (buf[9] & 0x7f));
  }
  if (buf.length < o + 42 || buf.toString('latin1', o, o + 4) !== 'fLaC' || (buf[o + 4] & 0x7f) !== 0) return null;
  for (var i = o + 26; i < o + 42; i++) if (buf[i]) return true;
  return false;
}
function readHead(file, len, cb) {
  fs.open(file, 'r', function(e, fd){
    if (e) return cb(null);
    var buf = Buffer.alloc ? Buffer.alloc(len) : new Buffer(len);
    fs.read(fd, buf, 0, len, 0, function(e2, n){ fs.close(fd, function(){}); cb(e2 ? null : buf.slice(0, n)); });
  });
}

/* stderr of flac -t or ffmpeg -> the lines that say what is wrong, without the file name and ffmpeg's "[flac @ 0x…]" */
function errLines(text, file) {
  var seen = {}, out = [];
  String(text || '').split(/\r?\n/).forEach(function(l){
    if (file) l = l.split(file + ': ').join('').split(path.basename(file) + ': ').join('');
    l = l.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/\s+/g, ' ').trim();
    if (!l || /cannot check MD5 signature/i.test(l) || seen[l]) return;
    seen[l] = 1; out.push(l);
  });
  return out;
}
/* result of flac -t -> {r: ok | nomd5 | bad, kind, e} */
function flacResult(code, stderr, file, md5Set) {
  var lines = errLines(stderr, file);
  if (code !== 0) {
    var t = lines.join(' ');
    return {r: 'bad', kind: /MD5 signature mismatch/i.test(t) ? 'md5' : /not a FLAC file|unable to open|can't open/i.test(t) ? 'open' : 'decode',
            e: lines.slice(0, 3).join(' · ').slice(0, 300)};
  }
  return {r: md5Set === false || /cannot check MD5 signature/i.test(stderr) ? 'nomd5' : 'ok'};
}
/* result of ffmpeg -v error … -f null - -> {r: ok | bad, kind, e}: ffmpeg ends with 0 even after decode errors */
function ffmpegResult(code, stderr, file) {
  var lines = errLines(stderr, file);
  if (code === 0 && !lines.length) return {r: 'ok'};
  var t = lines.join(' ');
  /* "open": ffmpeg could not open the file at all; an error while decoding packets (also with exit code 0) is "decode" */
  var open = /No such file|Permission denied/i.test(t) || (code !== 0 && !/decod|packet|frame/i.test(t));
  return {r: 'bad', kind: open ? 'open' : 'decode',
          e: (lines.slice(0, 3).join(' · ') || 'ffmpeg ' + code).slice(0, 300), more: lines.length > 3 ? lines.length - 3 : 0};
}

function stampOf(st) { return st.size + ':' + Math.floor(st.mtime.getTime() / 1000); }

function Integrity(opts) {
  this.o = opts || {};
  this.bins = this.o.bins || find(process.env);
  this.have = null;                                      /* {flac, ffmpeg}: found working, after probe() */
  this.queue = []; this.run = null; this.dirty = 0; this.savedAt = 0;
  this.c = {v: 1, open: false, f: {}};
  try {
    var j = JSON.parse(fs.readFileSync(this.o.file, 'utf8'));
    if (j && j.v === 1 && j.f) this.c = {v: 1, open: !!j.open, at: j.at || null, f: j.f};
  } catch (e) { /* first round */ }
}
Integrity.prototype.now = function() { return this.o.now ? this.o.now() : Date.now(); };
Integrity.prototype.spawn = function(bin, args) {
  var w = (this.o.prio || lowprio.wrap)(bin, args);
  var ch = (this.o.spawn || cp.spawn)(w[0], w[1], {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true});
  if (ch && ch.pid) (this.o.lower || lowprio.lower)(ch.pid);
  return ch;
};
/* run bin args -> cb(code (-1: not found, -2: timeout), stderr) */
Integrity.prototype.exec = function(bin, args, cb) {
  var self = this, err = '', done = false, ch, timer;
  function end(code) { if (done) return; done = true; clearTimeout(timer); cb(code, err); }
  try { ch = this.spawn(bin, args); } catch (e) { return setImmediate(function(){ end(-1); }); }
  ch.stderr.on('data', function(d){ if (err.length < ERR_MAX) err += d; });
  ch.on('error', function(e){ end(e && e.code === 'ENOENT' ? -1 : -3); });
  ch.on('close', function(code){ end(code === null ? -3 : code); });
  timer = setTimeout(function(){ try { ch.kill(); } catch (e) { /* gone */ } end(-2); }, self.o.timeoutMs || 30 * 60000);
};
/* are flac and ffmpeg there? Asked once per round, so that one installed meanwhile counts at the next check */
Integrity.prototype.probe = function(cb) {
  var self = this, have = {};
  self.exec(self.bins.flac, ['--version'], function(c1){
    have.flac = c1 === 0;
    self.exec(self.bins.ffmpeg, ['-hide_banner', '-version'], function(c2){
      have.ffmpeg = c2 === 0;
      self.exec(self.bins.mp3val || 'mp3val', ['-v'], function(c3){
        have.mp3val = c3 === 0;
        self.have = have; cb(have);
      });
    });
  });
};
/* one file -> cb({r: ok | nomd5 | bad | skip, kind, e, why}) */
Integrity.prototype.test = function(full, cb) {
  var self = this, have = this.have || {};
  var isFlac = /\.flac$/i.test(full);
  if (isFlac && have.flac) {
    return readHead(full, 64 * 1024, function(buf){
      var md5 = flacMd5Set(buf);
      self.exec(self.bins.flac, ['-t', '-s', full], function(code, err){
        if (code < 0) return cb({r: 'skip', why: code === -1 ? 'flac' : 'error'});
        cb(flacResult(code, err, full, md5));
      });
    });
  }
  if (!have.ffmpeg) return cb({r: 'skip', why: isFlac ? 'flac' : 'ffmpeg'});
  var args = ['-hide_banner', '-nostdin', '-v', 'error'].concat(isFlac ? ['-err_detect', 'crccheck'] : [],
    ['-i', full, '-map', '0:a', '-f', 'null', '-']);
  self.exec(self.bins.ffmpeg, args, function(code, err){
    if (code < 0) return cb({r: 'skip', why: code === -1 ? 'ffmpeg' : 'error'});
    var r = ffmpegResult(code, err, full);
    if (isFlac && r.r === 'ok') r.r = 'noflac';           /* checked, but without flac: no MD5 */
    cb(r);
  });
};
Integrity.prototype.save = function(force) {
  if (!force && this.dirty < SAVE_EVERY && this.now() - this.savedAt < SAVE_MS) return;
  if (!this.dirty && !force) return;
  this.dirty = 0; this.savedAt = this.now();
  try { (this.o.write || require('./atomic.js').writeAtomic)(this.o.file, JSON.stringify(this.c)); }
  catch (e) { console.error('integrity.json: ' + e.message); }
};
/* the songs of a library check ([{file, album, albumartist, artist, title}]): a new round over all of them. Files the
   check no longer saw leave the results; unchanged ones are passed over at the cost of a stat */
Integrity.prototype.feed = function(songs) {
  var self = this, seen = {};
  this.queue = (songs || []).filter(function(s){ return s && s.file && AUDIO_RE.test(s.file) && !seen[s.file] && (seen[s.file] = 1); });
  Object.keys(this.c.f).forEach(function(k){ if (!seen[k]) { delete self.c.f[k]; self.dirty++; } });
  this.c.open = true;
  this.total = this.queue.length; this.pos = 0;
  this.skipped = {flac: 0, ffmpeg: 0};
  this.save(true);
  if (!this.run) this.start();
};
Integrity.prototype.start = function() {
  var self = this;
  this.run = {started: this.now(), decoded: 0};
  this.probe(function(){ self.next(); });
};
Integrity.prototype.next = function() {
  var self = this;
  if (!this.queue.length) {
    this.run = null; this.c.open = false; this.c.at = this.now();
    return this.save(true);
  }
  var s = this.queue.shift(), full = path.join(this.o.root, s.file);
  this.pos++;
  function go(decoded) {
    if (decoded) { self.run.decoded++; self.save(); }
    var pause = typeof self.o.pauseMs === 'function' ? self.o.pauseMs() : self.o.pauseMs;
    if (decoded && pause) return setTimeout(function(){ self.next(); }, pause);
    if (self.pos % 200) self.next(); else setImmediate(function(){ self.next(); });
  }
  fs.stat(full, function(e, st){
    if (e || !st.isFile()) { if (self.c.f[s.file]) { delete self.c.f[s.file]; self.dirty++; } return go(false); }
    var stamp = stampOf(st), old = self.c.f[s.file];
    var need = !old || old.s !== stamp || (old.r === 'noflac' && self.have.flac);   /* flac installed since: the MD5 too */
    if (!need) return go(false);
    (self.o.whenIdle || lowprio.whenIdle)(self.o, function(){ self.cur = s.file; self.test(full, function(r){
      self.cur = null;
      if (r.r === 'skip') { if (self.skipped[r.why] !== undefined) self.skipped[r.why]++; return go(false); }
      var v = {s: stamp, r: r.r};
      if (r.r === 'bad') {                               /* what the list shows, without asking MPD again */
        v.kind = r.kind; v.e = r.e;
        v.al = s.album || ''; v.ar = s.albumartist || s.artist || ''; v.t = s.title || '';
      }
      self.c.f[s.file] = v; self.dirty++;
      go(true);
    }); });
  });
};
/* mp3val's report -> {fixed, lines}: what it changed ("FIXED: …"), its warnings without the file name */
function mp3valResult(code, out, file) {
  var lines = [], fixed = false;
  String(out || '').split(/\r?\n/).forEach(function(l){
    if (/^FIXED:/.test(l)) fixed = true;
    var m = /^(WARNING|ERROR|FIXED):\s*"[^"]*"\s*(\(offset [^)]*\))?:?\s*(.*)$/.exec(l);
    if (m && m[3]) lines.push((m[1] === 'ERROR' ? 'ERROR: ' : '') + m[3]);
  });
  return {ok: code === 0, fixed: fixed, lines: lines.filter(function(l, i, all){ return all.indexOf(l) === i; }).slice(0, 5)};
}
/* repair one MP3 with mp3val -f (backup: keeps "<file>.bak" next to it), then decode it again; the result replaces the
   kept one -> cb({uri, ok, fixed, r: ok | bad, e, error}) */
Integrity.prototype.repair = function(uri, backup, cb) {
  var self = this, full = path.join(this.o.root, uri), out = '', done = false, ch;
  if (!/\.mp3$/i.test(uri)) return setImmediate(function(){ cb({uri: uri, ok: false, error: 'not mp3'}); });
  if (!this.have) return this.probe(function(){ self.repair(uri, backup, cb); });   /* ffmpeg for the check afterwards */
  function end(res) { if (!done) { done = true; cb(res); } }
  var args = ['-f', '-si'].concat(backup ? [] : ['-nb'], [full]);
  try { ch = (this.o.spawn || cp.spawn)(this.bins.mp3val || 'mp3val', args, {stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true}); }
  catch (e) { return end({uri: uri, ok: false, error: 'mp3val'}); }
  ch.stdout.on('data', function(d){ if (out.length < ERR_MAX) out += d; });
  ch.stderr.on('data', function(d){ if (out.length < ERR_MAX) out += d; });
  ch.on('error', function(e){ end({uri: uri, ok: false, error: e && e.code === 'ENOENT' ? 'mp3val' : 'run'}); });
  ch.on('close', function(code){
    var m = mp3valResult(code, out, full);
    if (!m.ok) return end({uri: uri, ok: false, error: m.lines[0] || 'mp3val ' + code});
    self.test(full, function(r){                           /* decoded again: is it clean now? */
      fs.stat(full, function(e, st){
        var old = self.c.f[uri] || {};
        if (!e && r.r !== 'skip') {
          var v = {s: stampOf(st), r: r.r};
          if (r.r === 'bad') { v.kind = r.kind; v.e = r.e; v.al = old.al || ''; v.ar = old.ar || ''; v.t = old.t || ''; }
          self.c.f[uri] = v; self.dirty++; self.save(true);
        }
        end({uri: uri, ok: true, fixed: m.fixed, r: r.r, e: r.e || '', notes: m.lines});
      });
    });
  });
};

/* after a restart: the open round goes on, with the songs MPD lists now (walk(cb(err, songs))) */
Integrity.prototype.resume = function(walk) {
  var self = this;
  if (!this.c.open || this.run) return false;
  walk(function(err, songs){ if (!err && !self.run) self.feed(songs); });
  return true;
};
/* for the library check: damaged files per album folder, progress and what is missing
   -> {list: [{dir, name, artist, count, files: [{uri, title, kind, e}]}], running, done, total, checked, nomd5, noflac,
       skipped, tools, at, stamp}; done/total count files passed over as unchanged too */
Integrity.prototype.report = function() {
  var by = {}, order = [], nomd5 = 0, noflac = 0, checked = 0, bad = 0, f = this.c.f;
  Object.keys(f).forEach(function(uri){
    var v = f[uri];
    checked++;
    if (v.r === 'nomd5') nomd5++;
    else if (v.r === 'noflac') noflac++;
    if (v.r !== 'bad') return;
    bad++;
    var d = path.posix.dirname(uri);
    if (!by[d]) { by[d] = {dir: d, name: v.al || path.posix.basename(d), artist: v.ar || '', count: 0, files: []}; order.push(d); }
    by[d].count++;
    var kind = v.kind === 'open' && /decod|packet|frame/i.test(v.e || '') ? 'decode' : v.kind;   /* kept before the fix of ffmpegResult */
    by[d].files.push({uri: uri, title: v.t || path.posix.basename(uri), kind: kind, e: v.e});
  });
  var list = order.sort().map(function(d){
    by[d].files.sort(function(a, b){ return a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0; });
    return by[d];
  });
  var run = this.run;
  return {list: list, running: !!run, done: run ? this.pos : 0, total: run ? this.total : 0, current: this.cur || null,
          checked: checked, nomd5: nomd5, noflac: noflac, skipped: this.skipped || {flac: 0, ffmpeg: 0},
          tools: this.have, at: this.c.at || null, open: !!this.c.open,
          /* changes with what the list shows, not with the progress (the page redraws only then) */
          stamp: [bad, list.length, nomd5, noflac, run ? 1 : 0, this.c.at || 0, this.have ? +this.have.flac + 2 * this.have.ffmpeg : -1].join(':')};
};

module.exports = {Integrity: Integrity, find: find, findBin: findBin, flacMd5Set: flacMd5Set, flacResult: flacResult,
                  ffmpegResult: ffmpegResult, errLines: errLines, mp3valResult: mp3valResult, AUDIO_RE: AUDIO_RE};
