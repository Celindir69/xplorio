/* Audio analysis on this Mac (Xplorio.app, settings page "Audio analysis"): runs tools/essentia/analyse.py over the
   music folder and writes straight into the result file the tag service reads (essentia.jsonl, also when it is a link
   to a file elsewhere). Only new or changed tracks are analysed; a stopped run continues next time.
   Needs Python with Essentia (pip install essentia-tensorflow mutagen); on old Macs with MacPorts the Essentia package
   finds its libraries only with DYLD_FALLBACK_LIBRARY_PATH (set here). Runs with low priority (nice), so playback
   keeps the processor first. Optionally every night (03:00, once a day).
   Node 8, ES5 only.
   Windows (Xplorio4Win, opts.wsl): there is no Essentia for Windows, but for Linux, which runs in WSL. Python with
   Essentia is then looked for in WSL (~/mx-essentia/bin/python as in docs/einrichten.md, XPLORIO_WSL_PYTHON: another),
   analyse.py runs there through wsl.exe with the paths as WSL sees them (C:\x -> /mnt/c/x); stopping sends SIGINT
   inside WSL (pkill), like Ctrl-C.
   While music plays (setPlaying(true), from the tag service every few seconds) the analysis is slowed down, not
   stopped: analyse.py then runs only one file at a time (--throttle-file: the file is there while music plays), so an
   import that ends with the analysis still finishes. Low priority: lowprio.js (Mac also taskpolicy, Linux also ionice).
   opts: script (analyse.py), out() -> result file, roots() -> [music folders], stateFile, spawn, execFile, now(),
         pythons ([candidates]), busy() (ReplayGain running), log(text), onDone(), wsl, exists (tests),
         throttleFile (path of the flag file), prio(bin, args) -> [bin, args] (default lowprio.wrap) */
var fs = require('fs'), cp = require('child_process'), path = require('path'), os = require('os');
var lowprio = require('./lowprio.js');

var CHECK_MS = 10 * 60 * 1000;            /* "no Python with Essentia" is remembered this long */
var NIGHT_HOUR = 3;
var TAIL = 40;

function libPath() { return ['/opt/local/lib', '/usr/local/lib', '/opt/homebrew/lib'].join(':'); }

/* Pythons on PATH, as full paths; not the one in /usr/bin (on a Mac without the developer tools it opens an
   "install the tools" dialog, and it never has Essentia) */
var NAMES = ['python3.11', 'python3.12', 'python3.13', 'python3.14', 'python3.15', 'python3.10', 'python3'];
function findPythons(pathVar, exists) {
  var dirs = String(pathVar || '').split(':').filter(function(d){ return d && d !== '/usr/bin' && d !== '/bin'; }), out = [];
  NAMES.forEach(function(n){ dirs.forEach(function(d){ var f = d.replace(/\/$/, '') + '/' + n; if (out.indexOf(f) < 0 && exists(f)) out.push(f); }); });
  return out;
}

/* one line of analyse.py -> what the page shows */
function parseLine(l, p) {
  var m;
  if ((m = /^(\d+) audio files found, (\d+) to analyse/.exec(l))) { p.found = +m[1]; p.total = +m[2]; p.done = 0; }
  else if ((m = /^\s*(\d+)\/(\d+)\s+\(([\d.]+) s per file, about (\d+) min left, (\d+) errors/.exec(l))) {
    p.done = +m[1]; p.total = +m[2]; p.perFile = +m[3]; p.minutesLeft = +m[4]; p.errors = +m[5];
  }
  else if ((m = /^Done: (\d+) entries in .*, (\d+) of them analysed/.exec(l))) { p.entries = +m[1]; p.finished = true; }
  else if (/^Loading model /.test(l)) p.models = true;
  return p;
}

/* Windows path -> as WSL sees it ("C:\\Users\\x" -> "/mnt/c/Users/x"); null for other paths (network shares) */
function wslPath(p) {
  var m = /^([A-Za-z]):[\\\/]?(.*)$/.exec(String(p || ''));
  return m ? '/mnt/' + m[1].toLowerCase() + '/' + m[2].replace(/\\/g, '/').replace(/\/+$/, '') : null;
}
/* WSL path -> Windows path ("/mnt/c/x" -> "C:\\x"); others unchanged */
function winPath(p) {
  var m = /^\/mnt\/([a-z])(\/.*)?$/.exec(String(p || ''));
  return m ? m[1].toUpperCase() + ':' + (m[2] || '/').replace(/\//g, '\\') : p;
}
function sq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }   /* one word for bash */
function wslPython() { return process.env.XPLORIO_WSL_PYTHON ? sq(process.env.XPLORIO_WSL_PYTHON) : '$HOME/mx-essentia/bin/python'; }
function reEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function Runner(o) {
  this.o = o;
  this.spawn = o.spawn || cp.spawn;
  this.execFile = o.execFile || cp.execFile;
  this.now = o.now || Date.now;
  this.child = null; this.progress = null; this.tail = [];
  this.py = null; this.pyAt = 0; this.checking = null;
  this.s = {nightly: false, fast: false, lastStart: 0, lastEnd: 0, lastAnalysed: 0, lastError: '', lastNight: '', perFile: 0};
  try { var d = JSON.parse(fs.readFileSync(o.stateFile, 'utf8')); Object.keys(this.s).forEach(function(k){ if (d[k] !== undefined) this.s[k] = d[k]; }, this); }
  catch (e) { /* first start */ }
}

Runner.prototype.save = function() {
  try { fs.writeFileSync(this.o.stateFile + '.neu', JSON.stringify(this.s)); fs.renameSync(this.o.stateFile + '.neu', this.o.stateFile); }
  catch (e) { this.log('Analysis: state not saved: ' + e.message); }
};
Runner.prototype.log = function(t) { if (this.o.log) this.o.log(t); };
Runner.prototype.env = function() {
  var env = {};
  Object.keys(process.env).forEach(function(k){ env[k] = process.env[k]; });
  env.DYLD_FALLBACK_LIBRARY_PATH = libPath() + (env.DYLD_FALLBACK_LIBRARY_PATH ? ':' + env.DYLD_FALLBACK_LIBRARY_PATH : '');
  env.PYTHONUNBUFFERED = '1';
  /* mutagen comes with Xplorio (tags/vendor, like for tags.py): the analysis uses it when its Python has none of its own
     (behind the Python's own paths, so an installed one wins) */
  var vendor = path.join(__dirname, 'vendor');
  if (fs.existsSync(path.join(vendor, 'mutagen'))) env.PYTHONPATH = (env.PYTHONPATH ? env.PYTHONPATH + path.delimiter : '') + vendor;
  return env;
};

/* the first Python that can import Essentia -> cb(path or '') (remembered for a while; force: look again) */
Runner.prototype.python = function(force, cb) {
  var self = this;
  if (!force && this.pyAt && (this.py || this.now() - this.pyAt < CHECK_MS)) return cb(this.py || '');   /* a found one stays */
  if (this.checking) return this.checking.push(cb);
  this.checking = [cb];
  if (this.o.wsl) {                                         /* Windows: Python with Essentia inside WSL */
    return this.execFile('wsl.exe', ['-e', 'bash', '-lc', wslPython() + " -c 'import essentia.standard'"], {timeout: 120000, windowsHide: true},
      function(e){ finish(e ? '' : 'WSL: ' + (process.env.XPLORIO_WSL_PYTHON || '~/mx-essentia/bin/python')); });
  }
  var list = (this.o.pythons || findPythons(process.env.PATH, fs.existsSync)).slice();
  if (process.env.XPLORIO_PYTHON) list.unshift(process.env.XPLORIO_PYTHON);
  /* first one with Essentia and mutagen (the quality check and the encoder need it), else the first with Essentia */
  var fallback = '';
  (function next(){
    var p = list.shift();
    if (!p) return finish(fallback);
    self.execFile(p, ['-c', 'import essentia.standard'], {timeout: 60000, env: self.env()}, function(e){
      if (e) return next();
      if (!fallback) fallback = p;
      self.execFile(p, ['-c', 'import mutagen'], {timeout: 30000, env: self.env()}, function(e2){ if (e2) next(); else finish(p); });
    });
  })();
  function finish(p) {
    self.py = p; self.pyAt = self.now();
    var cbs = self.checking; self.checking = null;
    cbs.forEach(function(f){ f(p); });
  }
};

/* {ok, python, running, progress, tail, nightly, last…} */
Runner.prototype.status = function(cb, force) {
  var self = this, s = this.s;
  this.python(!!force, function(py){
    cb({ok: true, python: py, script: fs.existsSync(self.o.script), running: !!self.child, progress: self.progress,
        tail: self.tail.slice(-8), nightly: s.nightly, fast: !!s.fast, lastStart: s.lastStart, lastEnd: s.lastEnd,
        lastAnalysed: s.lastAnalysed, lastError: s.lastError, perFile: s.perFile, slowed: !!self.child && !!self.playing});
  });
};

/* start a run -> cb(error code or null); run: {roots (only these folders, e.g. an import), done(progress) once it ends} */
Runner.prototype.start = function(cb, run) {
  var self = this;
  run = run || {};
  if (this.child || this.mounting) return cb('running');
  if (!(this.o.exists || fs.existsSync)(this.o.script)) return cb('script');
  if (!run.own && this.o.busy && this.o.busy()) return cb('busy');   /* ReplayGain tags are being written (own: by the import itself) */
  this.python(false, function(py){
    if (!py) return cb('python');
    if (self.child || self.mounting) return cb('running');
    var out = self.o.out(), roots = (run.roots || self.o.roots()).filter(function(r){ return (self.o.exists || fs.existsSync)(r); });
    if (!roots.length) return cb('roots');
    if (!self.o.wsl) return launch(py, out, roots, null);
    var real = roots.map(function(r){ try { return fs.realpathSync(r); } catch (e) { return r; } });   /* junctions: their folders */
    var w = [self.o.script, out].concat(real).map(wslPath);
    if (w.some(function(x){ return !x; })) return cb('roots');     /* \\server\share: give it a drive letter first */
    var letters = [];
    w.forEach(function(x){ var l = x.charAt(5); if (letters.indexOf(l) < 0) letters.push(l); });
    self.mounting = true;
    self.wslMount(letters, function(){ self.mounting = false; if (self.child) return cb('running'); launch(py, out, roots, w); });
  });
  function launch(py, out, roots, w) {
    var ch;
    if (w) {
      self.wslOut = w[1];
      var tw = self.o.throttleFile ? wslPath(self.o.throttleFile) : null;
      var fa = fastArgs(self.s.fast, self.cpus()).concat(run.retry ? ['--retry-errors'] : []);
      var line = 'exec nice -n ' + (self.s.fast ? '5' : '15') + ' ' + wslPython() + ' -u ' + sq(w[0]) + ' --out ' + sq(w[1]) + (tw ? ' --throttle-file ' + sq(tw) : '') +
                 (fa.length ? ' ' + fa.join(' ') : '') + ' ' + w.slice(2).map(sq).join(' ');
      try { ch = self.spawn('wsl.exe', ['-e', 'bash', '-lc', line], {env: self.env(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']}); }
      catch (e) { return cb('start'); }
    } else {
      var args = [self.o.script, '--out', out].concat(self.o.throttleFile ? ['--throttle-file', self.o.throttleFile] : [], fastArgs(self.s.fast, self.cpus()), run.retry ? ['--retry-errors'] : [], roots);
      var cmd = self.s.fast ? ['nice', ['-n', '5', py].concat(args)] : (self.o.prio || lowprio.wrap)(py, args);
      try { ch = self.spawn(cmd[0], cmd[1], {env: self.env(), detached: true, stdio: ['ignore', 'pipe', 'pipe']}); }
      catch (e) { return cb('start'); }
    }
    self.child = ch; self.progress = {done: 0, total: 0}; self.tail = [];
    self.s.lastStart = self.now(); self.s.lastError = ''; self.save();
    self.log('Analysis started: ' + roots.join(', ') + ' -> ' + out);
    var buf = '';
    function onData(d) {
      buf += String(d);
      var parts = buf.split(/\r?\n|\r/);
      buf = parts.pop();
      parts.forEach(function(l){
        if (!l.trim()) return;
        self.tail.push(l); if (self.tail.length > TAIL) self.tail.shift();
        parseLine(l, self.progress);
        /* crashes and errors also in tags.log, so they can be looked up later (macOS reports "Python quit unexpectedly") */
        if (/^\s*(Error: |Worker process crashed)/.test(l)) self.log('Analysis: ' + l.trim());
      });
    }
    if (ch.stdout) ch.stdout.on('data', onData);
    if (ch.stderr) ch.stderr.on('data', onData);
    ch.on('error', function(e){ self.s.lastError = 'start'; self.log('Analysis: ' + e.message); });
    ch.on('close', function(code){
      if (self.child !== ch) return;
      var p = self.progress || {};
      self.child = null;
      self.s.lastEnd = self.now();
      self.s.lastAnalysed = p.done || 0;
      if (p.perFile) self.s.perFile = p.perFile;                /* for the estimate before the next run's first progress */
      if (!p.finished && !self.stopping) self.s.lastError = self.s.lastError || ('exit ' + code);
      self.stopping = false;
      self.save();
      self.log('Analysis ended (' + code + '): ' + (p.done || 0) + ' of ' + (p.total || 0) + ' analysed');
      if (self.o.onDone) self.o.onDone();
      if (run.done) run.done(p);
    });
    cb(null);
  }
};

/* Drives WSL does not mount by itself (network drives with a letter, e.g. Z:): mounted as root (no password needed with
   wsl -u root) under /mnt/<letter>, if not there yet; C:, D: … are already there and stay as they are. Then cb() */
Runner.prototype.wslMount = function(letters, cb) {
  var self = this, line = letters.map(function(l){
    return 'mountpoint -q /mnt/' + l + ' || { mkdir -p /mnt/' + l + ' && mount -t drvfs ' + l.toUpperCase() + ': /mnt/' + l + '; }';
  }).join('; ');
  try {
    this.execFile('wsl.exe', ['-u', 'root', '-e', 'sh', '-c', line], {timeout: 60000, windowsHide: true}, function(e, so, se){
      if (e) self.log('Analysis: mounting ' + letters.join(', ') + ' in WSL failed: ' + String(se || e.message).trim());
      cb();
    });
  } catch (e) { cb(); }
};

/* like Ctrl-C for the whole process group: analyse.py keeps what it has and continues there next time */
Runner.prototype.wslSignal = function(sig) {                 /* main process and its workers inside WSL (same command line) */
  try { this.execFile('wsl.exe', ['-e', 'pkill', '-' + sig, '-f', '--', 'analyse\\.py --out ' + reEsc(this.wslOut || '')], {timeout: 20000, windowsHide: true}, function(){}); }
  catch (e) { /* no WSL */ }
};
Runner.prototype.stop = function() {
  if (!this.child) return false;
  this.stopping = true;
  if (this.o.wsl) { this.wslSignal('INT'); return true; }
  try { process.kill(-this.child.pid, 'SIGINT'); } catch (e) { try { this.child.kill('SIGINT'); } catch (e2) { /* gone */ } }
  return true;
};
Runner.prototype.kill = function() {
  if (!this.child) return;
  if (this.o.wsl) return this.wslSignal('TERM');
  try { process.kill(-this.child.pid, 'SIGTERM'); } catch (e) { /* gone */ }
};

Runner.prototype.setNightly = function(on) { this.s.nightly = !!on; this.save(); };
/* "analyse fast" (settings page): processes for half the cores (each uses several threads, so all cores get busy) and normal priority instead of the background class, which on Apple chips
   allows only the efficiency cores and throttles reading. Applies from the next start; while music plays analyse.py
   still slows down by itself (one file at a time) */
Runner.prototype.cpus = function() { return this.o.cpus ? this.o.cpus() : (os.cpus() || []).length; };
Runner.prototype.setFast = function(on) { this.s.fast = !!on; this.save(); };
function fastArgs(on, cpus) { return on ? ['--jobs', String(Math.max(1, Math.floor((cpus || 2) / 2)))] : []; }

/* music plays: the analysis takes one file at a time (the flag file analyse.py looks at); stopped or paused: full speed.
   Only the change touches the file */
Runner.prototype.setPlaying = function(on) {
  var f = this.o.throttleFile;
  on = !!on;
  if (!f || this.playing === on) return;
  this.playing = on;
  try { if (on) fs.writeFileSync(f, 'playing\n'); else if (fs.existsSync(f)) fs.unlinkSync(f); }
  catch (e) { this.log('Analysis: throttle file: ' + e.message); }
};

/* every few minutes: at night (from 03:00, at the latest 05:59 when ReplayGain runs longer), once a day */
Runner.prototype.tick = function() {
  var d = new Date(this.now()), day = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  if (!this.s.nightly || this.child || d.getHours() < NIGHT_HOUR || d.getHours() > NIGHT_HOUR + 2 || this.s.lastNight === day) return false;
  if (this.o.busy && this.o.busy()) return false;             /* ReplayGain still running: try again until 05:59 */
  this.s.lastNight = day; this.save();
  var self = this;
  this.start(function(e){ if (e) self.log('Analysis at night not started: ' + e); });
  return true;
};

module.exports = {Runner: Runner, parseLine: parseLine, findPythons: findPythons, wslPath: wslPath, winPath: winPath, sq: sq};
