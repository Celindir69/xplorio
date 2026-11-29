/* Library check "Real quality", button "Check against CD": an album suspected to come from MP3/AAC is decoded track by track
   (ffmpeg), its AccurateRip checksums are compared with the database (accuraterip.js). A match proves an unchanged CD
   copy; no match proves nothing (other pressing, rip without offset correction, hidden track, Enhanced CD).
   One album at a time; results are kept (file) as long as the album has the same tracks. Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var ar = require('./accuraterip.js');
var writeAtomic = require('./atomic.js').writeAtomic;

/* ffmpeg: FFMPEG, else where Homebrew, MacPorts and Debian put it, else from PATH */
function findFfmpeg(env, exists) {
  if (env) return env;
  var c = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/local/bin/ffmpeg', '/usr/bin/ffmpeg'].filter(exists)[0];
  return c || 'ffmpeg';
}

function sig(discs) { return discs.map(function(d){ return d.join('\n'); }).join('\n\n'); }

/* per disc {state: 'match' | 'partial' | 'nomatch' | 'notfound' | 'notcd', matched, total, conf} -> the album's
   {status, matched, total, conf}: match only if every track of every disc matched */
function summary(discs) {
  var matched = 0, total = 0, confs = [];
  discs.forEach(function(d){ matched += d.matched || 0; total += d.total || 0; if (d.matched) confs.push(d.conf); });
  var status = discs.some(function(d){ return d.state === 'notcd'; }) ? 'notcd'
    : total && matched === total ? 'match'
    : matched ? 'partial'
    : discs.every(function(d){ return d.state === 'notfound'; }) ? 'notfound' : 'nomatch';
  return {status: status, matched: matched, total: total, conf: confs.length ? Math.min.apply(null, confs) : 0};
}

/* opts: root (music folder), file (where results are kept), ffmpeg (path), get(url, cb(err, status, buffer)),
   spawn (child_process.spawn, tests) */
function CdCheck(opts) {
  this.o = opts; this.jobs = {}; this.busy = null; this.queue = [];
  try { this.done = JSON.parse(fs.readFileSync(opts.file, 'utf8')) || {}; } catch (e) { this.done = {}; }
}
/* result for an album with these discs, the running job or null */
CdCheck.prototype.state = function(dir, discs) {
  if (this.jobs[dir]) return this.jobs[dir];
  var d = this.done[dir];
  return d && (!discs || d.sig === sig(discs)) ? d.res : null;
};
CdCheck.prototype.start = function(dir, discs) {
  var self = this;
  if (this.jobs[dir]) return this.jobs[dir];
  var n = 0; discs.forEach(function(d){ n += d.length; });
  this.jobs[dir] = {status: 'queued', done: 0, total: n};
  this.queue.push({dir: dir, discs: discs});
  if (!this.busy) setImmediate(function(){ self.next(); });
  return this.jobs[dir];
};
CdCheck.prototype.next = function() {
  var self = this, job = this.queue.shift();
  if (!job) { this.busy = null; return; }
  this.busy = job.dir;
  var st = this.jobs[job.dir]; st.status = 'running';
  var results = [], k = 0;
  function finish(res) {
    delete self.jobs[job.dir];
    res.at = Date.now();
    if (!res.error) {                                     /* failures (no ffmpeg, no network) are not kept: try again later */
      self.done[job.dir] = {sig: sig(job.discs), res: res};
      try { writeAtomic(self.o.file, JSON.stringify(self.done)); } catch (e) { /* kept until restart */ }
    } else self.last = {dir: job.dir, res: res};
    self.next();
  }
  (function disc() {
    if (k >= job.discs.length) { var s = summary(results); s.discs = results; return finish(s); }
    self.disc(job.discs[k], st, function(err, r){
      if (err) return finish({status: 'error', error: err.message});
      results.push(r); k++; disc();
    });
  })();
};
/* one disc: decode every track, ids from the lengths, ask the database, compare */
CdCheck.prototype.disc = function(files, st, cb) {
  var self = this, sums = [], i = 0;
  (function track() {
    if (i >= files.length) return ask();
    self.decode(files[i], i + 1, files.length, function(err, s){
      if (err) return cb(err);
      if (s.frames % ar.SECTOR) return cb(null, {state: 'notcd', matched: 0, total: files.length, conf: 0});   /* not cut at CD sectors */
      sums.push(s); i++; st.done++; track();
    });
  })();
  function ask() {
    var id = ar.discId(sums.map(function(s){ return s.frames / ar.SECTOR; }));
    self.o.get(id.url, function(err, status, buf){
      if (err) return cb(new Error('net'));
      if (status === 404) return cb(null, {state: 'notfound', id: id.name, matched: 0, total: files.length, conf: 0});
      if (status !== 200) return cb(new Error('net'));
      var c = ar.compare(sums, ar.parse(buf));
      cb(null, {state: c.matched === c.total ? 'match' : c.matched ? 'partial' : 'nomatch', id: id.name, matched: c.matched, total: c.total, conf: c.conf, tracks: c.tracks});
    });
  }
};
CdCheck.prototype.decode = function(uri, track, total, cb) {
  var sum = new ar.Checksum(track, total), done = false, errText = '';
  var ch;
  function end(err, s) { if (done) return; done = true; cb(err, s); }
  try {
    ch = (this.o.spawn || cp.spawn)(this.o.ffmpeg, ['-v', 'error', '-nostdin', '-i', path.join(this.o.root, uri), '-map', '0:a:0',
      '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '2', '-'], {stdio: ['ignore', 'pipe', 'pipe']});
  } catch (e) { return end(new Error('ffmpeg')); }
  ch.stdout.on('data', function(d){ sum.push(d); });
  ch.stderr.on('data', function(d){ if (errText.length < 2000) errText += d; });
  ch.on('error', function(e){ end(new Error(e.code === 'ENOENT' ? 'ffmpeg' : 'decode')); });
  ch.on('close', function(code){
    if (code !== 0) return end(new Error('decode'));
    end(null, sum.end());
  });
};

module.exports = {CdCheck: CdCheck, findFfmpeg: findFfmpeg, summary: summary, sig: sig};
