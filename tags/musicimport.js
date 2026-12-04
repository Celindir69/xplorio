/* Importing new music on the Mac (settings page, "Music folders"): a folder is copied or moved to <music folder>/import/<name>,
   MPD reads exactly that folder, its tags are checked, then (if wanted and installed) rsgain and the audio analysis run on
   that folder only, and MPD reads it once more. One import at a time; the steps can be followed with status().
   Is import/<name> already there (an artist folder: Madonna/Music imported earlier, now Madonna with American Pie),
   the new subfolders are added to it (job.parts) and only those are checked, tagged and analysed; refused ('exists',
   conflict()) when one of them is there already or the folder itself holds audio files (an album imported again).
   Node 8, ES5 only.
   opts: musicRoot, mpd(cmds, cb(err, lists)), rsgain (rsgainrun Runner), analysis (essentiarun Runner), now(), log(text),
         onDone() */
var fs = require('fs'), path = require('path');

var AUDIO = ['.flac', '.m4a', '.mp4', '.mp3', '.wav', '.aif', '.aiff', '.dsf', '.dff', '.ogg', '.oga', '.opus', '.wv', '.ape', '.wma', '.alac'];
var IMAGES = /^(cover|folder|front|album|albumart|albumartsmall)\.(jpe?g|png|webp)$/i;
var FIELDS = ['artist', 'album', 'title', 'track', 'genre', 'date'];

function q(s) { return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
function junk(n) { return n === '.DS_Store' || n.slice(0, 2) === '._'; }

/* every file below dir -> cb(err, [{rel, size, atime, mtime}], dirs [rel]) */
function list(dir, cb) {
  var files = [], dirs = [], queue = [''], active = 0, failed = null;
  function next() {
    while (active < 8 && queue.length) one(queue.shift());
    if (!active && !queue.length) cb(failed, files, dirs);
  }
  function one(rel) {
    active++;
    fs.readdir(path.join(dir, rel), function(e, names){
      if (e) { failed = failed || e; active--; return next(); }
      var left = names.length;
      if (!left) { active--; return next(); }
      names.forEach(function(n){
        var r = rel ? rel + '/' + n : n;
        fs.stat(path.join(dir, r), function(e2, st){
          if (e2) failed = failed || e2;
          else if (st.isDirectory()) { dirs.push(r); queue.push(r); }
          else if (st.isFile() && !junk(n)) files.push({rel: r, size: st.size, atime: st.atime, mtime: st.mtime});
          if (--left === 0) { active--; next(); }
        });
      });
    });
  }
  next();
}

/* remove a folder and everything in it (after a move to another drive, once the copy is complete) */
function removeTree(dir, cb) {
  fs.readdir(dir, function(e, names){
    if (e) return cb(e);
    (function next(i){
      if (i >= names.length) return fs.rmdir(dir, cb);
      var p = path.join(dir, names[i]);
      fs.lstat(p, function(e2, st){
        if (e2) return cb(e2);
        if (st.isDirectory()) return removeTree(p, function(e3){ if (e3) return cb(e3); next(i + 1); });
        fs.unlink(p, function(e4){ if (e4) return cb(e4); next(i + 1); });
      });
    })(0);
  });
}

/* MPD's listallinfo -> what is missing: {tracks, missing: {field: n}, examples: [{file, missing}], noCover: [album folders]} */
function checkTags(lines, imageDirs) {
  var tracks = [], cur = null;
  (lines || []).forEach(function(l){
    var i = l.indexOf(': ');
    if (i < 0) return;
    var k = l.slice(0, i).toLowerCase(), v = l.slice(i + 2);
    if (k === 'file') { cur = {file: v}; tracks.push(cur); return; }
    if (k === 'directory' || k === 'playlist') { cur = null; return; }
    if (cur && v.trim()) cur[k] = v;
  });
  var missing = {}, examples = [], dirs = {}, byDir = {}, need = {};
  FIELDS.forEach(function(f){ missing[f] = 0; });
  tracks.forEach(function(t){
    var lack = FIELDS.filter(function(f){ return !t[f]; }), d = path.dirname(t.file);
    lack.forEach(function(f){ missing[f]++; });
    if (lack.length && examples.length < 20) examples.push({file: t.file, missing: lack});
    dirs[d] = true;
    (byDir[d] = byDir[d] || []).push(t.file);
    if (!t.title || !t.artist || !t.album) need[d] = true;   /* album recognition (albumid.js) for this folder */
  });
  var noCover = Object.keys(dirs).filter(function(d){ return !imageDirs[d]; }).sort();
  return {tracks: tracks.length, missing: missing, examples: examples, noCover: noCover,
          files: tracks.slice(0, 2000).map(function(t){ return t.file; }),   /* for the tag editor */
          needTags: Object.keys(need).sort().slice(0, 50).map(function(d){ return {dir: d, files: byDir[d]}; })};
}

/* files of list() below the given top-level entries only (all with no parts) */
function inParts(files, parts) {
  if (!parts) return files || [];
  return (files || []).filter(function(f){ return parts.indexOf(f.rel.split('/')[0]) >= 0; });
}

/* import/<name> exists: can src be added to it? -> '' or what clashes ('.': src holds audio files itself, an album) */
function merging(src, dest) {
  var names = fs.readdirSync(src).filter(function(n){ return !junk(n); }).sort();
  if (names.some(function(n){ return AUDIO.indexOf(path.extname(n).toLowerCase()) >= 0 && fs.statSync(path.join(src, n)).isFile(); })) return '.';
  return names.filter(function(n){ return fs.existsSync(path.join(dest, n)); })[0] || '';
}

function Import(o) {
  this.o = o;
  this.now = o.now || Date.now;
  this.job = null;          /* the current or last import */
  this.conflictName = '';   /* after 'exists': what is there already, below import (e.g. "Madonna/Music") */
}
Import.prototype.conflict = function() { return this.conflictName; };
Import.prototype.log = function(t) { if (this.o.log) this.o.log(t); };
Import.prototype.running = function() { return !!(this.job && !this.job.end); };
Import.prototype.status = function() { return {ok: true, job: this.job}; };
/* the finished import's result put away (button "Ausblenden"); not while it waits for tags, its resume would be lost */
Import.prototype.dismiss = function() {
  if (!this.job || !this.job.end || this.job.waitTags) return false;
  this.job = null; this.resumeJob = null;
  return true;
};
/* after "tags missing": rsgain and the analysis as chosen at the start (the tags are checked again first) */
Import.prototype.resume = function(cb) {
  if (!this.job || !this.job.waitTags || !this.resumeJob) return cb('nothing');
  var go = this.resumeJob;
  this.resumeJob = null;
  go();
  cb(null);
};

/* the finished import checked again (MPD reads its folder first): tags written afterwards (suggestion taken over, tag
   editor) show in the result -> cb(null) or 'nothing' */
Import.prototype.recheck = function(cb) {
  var self = this, job = this.job;
  if (!job || !job.end || job.error || !job.check || job.rechecking) return cb('nothing');
  job.rechecking = true;
  self.scan(job.mpdPath, function(){
    self.check(job.dest, job.mpdPath, function(c){
      job.rechecking = false;
      if (self.job === job) job.check = c;
      cb(null);
    }, job.parts);
  });
};

/* opts: {source (folder on this Mac), rel (music folder, e.g. "USB" or "USB/AllFlac"), target (its folder), move,
          rsgain, analysis} -> cb(error code or null) at the start */
Import.prototype.start = function(opts, cb) {
  var self = this, src = path.resolve(String(opts.source || '')), name = path.basename(src);
  if (this.running()) return cb('running');
  this.resumeJob = null;
  if (!opts.source || !fs.existsSync(src) || !fs.statSync(src).isDirectory()) return cb('source');
  if (!opts.target || !fs.existsSync(opts.target)) return cb('target');
  var destDir = path.join(opts.target, 'import'), dest = path.join(destDir, name);
  var real = function(p){ try { return fs.realpathSync(p); } catch (e) { return p; } };
  if ((real(opts.target) + path.sep).indexOf(real(src) + path.sep) === 0 || (real(src) + path.sep).indexOf(real(opts.target) + path.sep) === 0) return cb('inside');
  this.conflictName = '';
  var parts = null;                                      /* merging into an existing folder: its new top-level entries */
  if (fs.existsSync(dest)) {
    var clash = merging(src, dest);
    if (clash) { this.conflictName = clash === '.' ? name : name + '/' + clash; return cb('exists'); }
    parts = fs.readdirSync(src).filter(function(n){ return !junk(n); }).sort();
  }
  var mpdPath = String(opts.rel).replace(/^\/+|\/+$/g, '') + '/import/' + name;
  var job = this.job = {source: src, dest: dest, mpdPath: mpdPath, move: !!opts.move, start: this.now(), end: 0,
                        step: 'copy', done: 0, total: 0, bytes: 0, totalBytes: 0, error: '', steps: [], check: null, parts: parts};
  var partDirs = (parts || []).filter(function(n){ return fs.statSync(path.join(src, n)).isDirectory(); });
  function checkNow(cb2) { self.check(dest, mpdPath, cb2, parts); }
  cb(null);
  function fail(code, e) {
    job.error = code; job.end = self.now();
    self.log('Import failed (' + code + '): ' + (e && e.message || ''));
    if (self.o.onDone) self.o.onDone(job);
  }
  function step(s) { job.steps.push(job.step); job.step = s; }
  try { fs.mkdirSync(destDir); } catch (e) { if (e.code !== 'EEXIST') return fail('fs', e); }

  function placed() {
    step('scan');
    self.scan(mpdPath, function(e){
      if (e) return fail('mpd', e);
      step('check');
      checkNow(function(c){
        job.check = c;
        afterCheck();
      });
    });
  }
  /* folders without title, artist or album: recognised at MusicBrainz (track count and lengths, names as hints);
     exact matches are written at once, the others wait on the settings page as suggestions */
  function afterCheck() {
    var need = (job.check && job.check.needTags) || [];
    if (!need.length || !self.o.recognize) return gate();
    step('recognize');
    job.recognized = [];
    (function next(i){
      if (i >= need.length) {
        if (!job.recognized.some(function(r){ return r.state === 'written'; })) return gate();
        step('rescan');
        return self.scan(mpdPath, function(){                /* MPD reads the new tags, the check sees them */
          step('check');
          checkNow(function(c){ job.check = c; gate(); });
        });
      }
      self.o.recognize(need[i].dir, need[i].files, function(r){ r.files = need[i].files; job.recognized.push(r); next(i + 1); });
    })(0);
  }
  /* still folders without title, artist or album: rsgain and the analysis wait (the analysis would skip those tracks);
     the settings page shows the result and opens the tag editor, resume() carries on */
  function gate() {
    var still = (job.check && job.check.needTags) || [];
    if (!still.length || !((opts.rsgain && self.o.rsgain && self.o.rsgain.bin()) || (opts.analysis && self.o.analysis))) return afterTags();
    step('waitTags'); job.waitTags = true; job.end = self.now();
    self.resumeJob = function(){
      job.waitTags = false; job.end = 0;
      /* the tags were just written in the tag editor: MPD reads the folder again first, else the check sees the old ones */
      step('rescan');
      self.scan(mpdPath, function(){
        step('check');
        checkNow(function(c){ job.check = c; afterTags(); });
      });
    };
    self.log('Import waits for tags: ' + still.length + ' folder(s) in ' + dest);
    if (self.o.onDone) self.o.onDone(job);
  }
  function afterTags() {
    if (!opts.rsgain || !self.o.rsgain || !self.o.rsgain.bin()) return analyse();
    step('rsgain');
    self.o.rsgain.start(function(e){ if (e) { job.rsgainError = e; analyse(); } },
      {dirs: parts ? partDirs.map(function(n){ return path.join(dest, n); }) : [dest], walkRoot: path.join(self.o.musicRoot, mpdPath), own: true, done: function(files){
        job.rsgainFiles = files;
        if (!files) return analyse();
        step('rescan');
        self.scan(mpdPath, function(){ analyse(); });
      }});
  }
  function analyse() {
    if (!opts.analysis || !self.o.analysis) return finish();
    step('analysis');
    self.o.analysis.start(function(e){ if (e) { job.analysisError = e; finish(); } },
      {roots: parts ? partDirs.map(function(n){ return path.join(self.o.musicRoot, mpdPath, n); }) : [path.join(self.o.musicRoot, mpdPath)], own: true, done: function(p){ job.analysed = p && p.done || 0; finish(); }});
  }
  /* the result shows the tags as they are at the end (MPD has read the folder again after rsgain; tags may have been
     edited in the meantime) */
  function finish() {
    if (!job.check) return done();
    checkNow(function(c){ job.check = c; done(); });
  }
  function done() {
    step('done'); job.end = self.now();
    self.log('Import done: ' + dest + ' (' + job.total + ' files)');
    if (self.o.onDone) self.o.onDone(job);
  }

  list(src, function(e, files, dirs){
    if (e) return fail('source', e);
    job.total = files.length;
    job.totalBytes = files.reduce(function(a, f){ return a + f.size; }, 0);
    if (job.move && parts) {                             /* same drive, into the existing folder: each entry renamed */
      return (function next(i){
        if (i >= parts.length) return removeTree(src, function(){ job.done = job.total; job.bytes = job.totalBytes; placed(); });
        fs.rename(path.join(src, parts[i]), path.join(dest, parts[i]), function(e2){
          if (!e2) return next(i + 1);
          if (e2.code !== 'EXDEV' || i) return fail('fs', e2);
          copyAll(files, dirs);
        });
      })(0);
    }
    if (job.move) {                                      /* same drive: just rename */
      return fs.rename(src, dest, function(e2){
        if (!e2) { job.done = job.total; job.bytes = job.totalBytes; return placed(); }
        if (e2.code !== 'EXDEV') return fail('fs', e2);
        copyAll(files, dirs);
      });
    }
    copyAll(files, dirs);
  });

  function copyAll(files, dirs) {
    try { if (!parts) fs.mkdirSync(dest); dirs.slice().sort().forEach(function(d){ fs.mkdirSync(path.join(dest, d)); }); }
    catch (e) { return fail('fs', e); }
    (function next(i){
      if (i >= files.length) return copied();
      var f = files[i], to = path.join(dest, f.rel);
      fs.copyFile(path.join(src, f.rel), to, function(e){
        if (e) return fail('fs', e);
        fs.utimes(to, f.atime, f.mtime, function(){         /* keep the file time (the analysis and rsync go by it) */
          job.done = i + 1; job.bytes += f.size;
          setImmediate(function(){ next(i + 1); });
        });
      });
    })(0);
    function copied() {
      if (!job.move) return placed();
      list(dest, function(e, got){                        /* moved to another drive: remove the source only when all arrived */
        got = inParts(got, parts);
        var ok = !e && got.length === files.length && got.reduce(function(a, f){ return a + f.size; }, 0) === job.totalBytes;
        if (!ok) { job.keptSource = true; return placed(); }
        removeTree(src, function(e2){ if (e2) job.keptSource = true; placed(); });
      });
    }
  }
};

/* MPD reads the new folder; cb once it is done (at most 30 min). MPD only updates folders whose parent it knows
   (else "No such directory"): the import folder when MPD has it already, else the music folder (first import there) */
Import.prototype.scan = function(mpdPath, cb) {
  var self = this, t0 = this.now(), parent = path.dirname(mpdPath);
  this.o.mpd(['lsinfo ' + q(parent)], function(e0){
    self.o.mpd(['update ' + q(e0 ? path.dirname(parent) : parent)], function(e){ waitDone(e); });
  });
  function waitDone(e) {
    if (e) return cb(e);
    (function wait(){
      self.o.mpd(['status'], function(e2, lists){
        var busy = !e2 && (lists && lists[0] || []).some(function(l){ return l.indexOf('updating_db: ') === 0; });
        if (busy && self.now() - t0 < 30 * 60000) return setTimeout(wait, 1000);
        cb(null);
      });
    })();
  }
};

/* tags from MPD, cover files from the folder; parts: only these entries of it (an import into an existing folder) */
Import.prototype.check = function(dest, mpdPath, cb, parts) {
  var self = this;
  list(dest, function(e, files){
    files = inParts(files, parts);
    var imageDirs = {};
    (files || []).forEach(function(f){
      if (IMAGES.test(path.basename(f.rel))) imageDirs[path.dirname(mpdPath + '/' + f.rel)] = true;
    });
    var audio = (files || []).filter(function(f){ return AUDIO.indexOf(path.extname(f.rel).toLowerCase()) >= 0; }).length;
    var paths = parts ? parts.filter(function(n){ try { return fs.statSync(path.join(dest, n)).isDirectory(); } catch (x) { return false; } })
                         .map(function(n){ return mpdPath + '/' + n; }) : [mpdPath], lines = [];
    (function next(i){
      if (i >= paths.length) {
        var c = checkTags(lines, imageDirs);
        c.audioFiles = audio;
        return cb(c);
      }
      self.o.mpd(['listallinfo ' + q(paths[i])], function(e2, lists){
        if (!e2) lines = lines.concat(lists && lists[0] || []);
        next(i + 1);
      });
    })(0);
  });
};

module.exports = {Import: Import, checkTags: checkTags, list: list, removeTree: removeTree};
