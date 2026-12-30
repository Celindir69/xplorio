/* Settings on the Mac (PLAYER 'mpd'; gear menu -> "Mac settings", web/js/macsettings.js): what the Volumio plugin's
   settings page does on the player. Music folders as links in the music folder (INTERNAL, USB, NAS or links inside them),
   the audio analysis file (link to the file the analysis writes, or a copy), Last.fm access, the interface settings
   (written to config.local.js; own lines below the marker stay). Node 8, ES5 only.
   opts: musicRoot, configFile (config.local.js, also through a link), keys (appdata.Keys), essentiaFile,
         scan(cb) (MPD reads the library again), choose(kind, cb(err, path)) (folder/file dialog, Mac only),
         essentiaStatus() ({tracks}) */
var fs = require('fs');
var path = require('path');

var SLOTS = ['INTERNAL', 'USB', 'NAS'];
var CMD_RE = /^[a-z0-9_+\-]{1,24}$/;                        /* amplifier command, as in rotel/rotel-bridge.js */
var NAME_RE = /^[^\u0000-\u001f\u007f]{1,200}$/;                /* sound output name (as macOS calls the device) */
var MARK = '/* ---- own additions (kept) ---- */';
/* settings of the interface: id, APP_CONFIG key, kind (like plugin/index.js) */
var FIELDS = [
  {id: 'language',     key: 'LANGUAGE',      kind: 'select', options: ['', 'de', 'en', 'fr', 'es', 'it'], def: ''},
  {id: 'theme',        key: 'THEME',         kind: 'select', options: ['auto', 'light', 'dark'], def: 'auto'},
  {id: 'history',      key: 'HISTORY',       kind: 'bool', def: true},
  {id: 'releaseDates', key: 'RELEASEDATES',  kind: 'bool', def: true},
  {id: 'artistNames',  key: 'ARTISTNAMES',   kind: 'bool', def: true},
  {id: 'moodTags',     key: 'MOODTAGS',      kind: 'bool', def: true},
  {id: 'colorMood',    key: 'COLOR_MOOD',    kind: 'bool', def: true},
  {id: 'm4aProbe',     key: 'M4A_PROBE',     kind: 'bool', def: true},
  {id: 'm4aLossless',  key: 'M4A_LOSSLESS',  kind: 'bool', def: true},
  {id: 'allowedHosts', key: 'ALLOWED_HOSTS', kind: 'hosts', def: []},
  {id: 'mixLlmHost',   key: 'MIX_LLM_HOST',  kind: 'host', def: ''},   /* Mood Mix: computer with Ollama (tags/mixllm.js); '' = word list only */
  {id: 'mixLlmModel',  key: 'MIX_LLM_MODEL', kind: 'host', def: ''},   /* its model; '' = qwen2.5:3b */
  {id: 'rotel',        key: 'ROTEL',         kind: 'bool', def: false},
  {id: 'rotelHost',    key: 'ROTEL_HOST',    kind: 'host', def: ''},
  {id: 'rotelModel',   key: 'ROTEL_MODEL',   kind: 'select', options: ['RA-1572', 'RA-1592', 'RC-1592', 'RSP-1582'], def: 'RA-1572'},
  {id: 'rotelXplorio', key: 'ROTEL_XPLORIO_INPUTS', kind: 'cmds', def: []},   /* inputs Xplorio plays on; [] = PC-USB */
  {id: 'rotelTurntable', key: 'ROTEL_TURNTABLE_INPUTS', kind: 'cmds', def: []},   /* inputs the turntable is on; [] = Phono */
  {id: 'rotelOutputs', key: 'ROTEL_OUTPUTS', kind: 'names', def: []},   /* sound outputs the amplifier hangs on; [] = automatic (macaudio.js ampFor) */
  {id: 'marantz',      key: 'MARANTZ',       kind: 'bool', def: false},   /* Marantz/Denon receiver (rotel-bridge.js with AMP_BRAND=marantz) */
  {id: 'marantzHost',  key: 'MARANTZ_HOST',  kind: 'host', def: ''},
  {id: 'marantzModel', key: 'MARANTZ_MODEL', kind: 'select', options: ['NR1506'], def: 'NR1506'},
  {id: 'marantzXplorio', key: 'MARANTZ_XPLORIO_INPUTS', kind: 'cmds', def: []},   /* inputs Xplorio plays on; [] = Media Player */
  {id: 'marantzOutputs', key: 'MARANTZ_OUTPUTS', kind: 'names', def: []},   /* [] = automatic: the Mac's HDMI outputs */
  {id: 'effects',      key: 'EFFECTS',       kind: 'select', options: ['full', 'lite'], def: 'full'},
  {id: 'vuRef',        key: 'VU_REF_DBFS',   kind: 'num', options: ['-4', '-5', '-6', '-7', '-8', '-9', '-10', '-11', '-12', '-13', '-14', '-15', '-16', '-17', '-18'], def: '-8'},
  {id: 'vuNeedle',     key: 'VU_NEEDLE',     kind: 'select', options: ['fast', 'classic'], def: 'fast'},
  {id: 'vuDelay',      key: 'VU_DELAY_MS',   kind: 'num', options: ['0', '100', '200', '300', '400', '500', '600', '700', '800', '900', '1000', '1200', '1500', '2000'], def: '400'},
  {id: 'vuRgOff',      key: 'VU_RG_OFF_DB',  kind: 'num', options: ['0', 'auto', '-2', '-3', '-4', '-5', '-6', '-7', '-8', '-10', '-12'], def: '0'}   /* needles while ReplayGain is off: dB, or 'auto' = the track's own gain */
];

function lstat(p) { try { return fs.lstatSync(p); } catch (e) { return null; } }
var WIN = process.platform === 'win32';
/* an absolute path of this system ("/Users/…" on the Mac, "C:\\Users\\…" on Windows), without trailing separators */
function absPath(p) {
  p = String(p || '').trim();
  if (WIN) { p = p.replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, ''); if (/^[A-Za-z]:$/.test(p)) p += '\\'; }
  else p = p.replace(/\/+$/, '');
  return p && p.indexOf('\0') < 0 && path.isAbsolute(p) && (WIN || p.charAt(0) === '/') ? p : '';
}
/* same folder? (Windows ignores case) */
function samePath(a, b) { a = path.resolve(a); b = path.resolve(b); return WIN ? a.toLowerCase() === b.toLowerCase() : a === b; }
/* link to a folder: on Windows a junction (needs no administrator rights). A junction does not reach a network drive
   (Z:\…, \\server\…): it is made but leads nowhere ("folder missing"). Then a folder symlink instead, which Windows
   allows only with developer mode (or as administrator): error code 'netlink' without it. The target stays as given
   (Z:\… rather than \\server\…), so the analysis through WSL still finds it under /mnt/z */
function linkDir(target, p) {
  if (!WIN) return fs.symlinkSync(target, p);
  if (!/^[\\/]{2}/.test(target)) {
    fs.symlinkSync(target, p, 'junction');
    if (isDir(p) || !isDir(target)) return;
    try { fs.unlinkSync(p); } catch (e) { fs.rmdirSync(p); }
  }
  try { fs.symlinkSync(target, p, 'dir'); }
  catch (e) { if (e.code === 'EPERM' || e.code === 'EACCES') { var x = new Error('netlink'); x.code = 'netlink'; throw x; } throw e; }
}
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } }

function MacSettings(opts) {
  this.o = opts;
}

/* ---------- music folders ---------- */

/* -> [{rel, slot, target, link, missing}]: the three places and the links inside them */
MacSettings.prototype.music = function() {
  var root = this.o.musicRoot, out = [];
  SLOTS.forEach(function(s){
    var p = path.join(root, s), st = lstat(p);
    if (!st) return;
    if (st.isSymbolicLink()) {
      var t = fs.readlinkSync(p);
      out.push({rel: s, slot: s, target: path.resolve(root, t), link: true, missing: !isDir(p)});
      return;
    }
    if (!st.isDirectory()) return;
    var inner = [];
    try { inner = fs.readdirSync(p); } catch (e) { /* not readable */ }
    var links = inner.filter(function(n){ var x = lstat(path.join(p, n)); return x && x.isSymbolicLink(); }).sort();
    links.forEach(function(n){
      var q = path.join(p, n);
      out.push({rel: s + '/' + n, slot: s, target: path.resolve(p, fs.readlinkSync(q)), link: true, missing: !isDir(q)});
    });
    if (inner.length > links.length) out.push({rel: s, slot: s, target: p, link: false, missing: false});   /* real folder with music */
  });
  return out;
};

/* new folder: as the place itself when it is free, else as a link inside it (named after the folder) */
MacSettings.prototype.musicAdd = function(slot, dir) {
  var root = this.o.musicRoot;
  if (SLOTS.indexOf(slot) < 0) return {error: 'slot'};
  dir = absPath(dir);
  if (!dir || !isDir(dir)) return {error: 'path'};
  var real = fs.realpathSync(dir), rootReal = isDir(root) ? fs.realpathSync(root) : root;
  if (WIN) { real = real.toLowerCase(); rootReal = rootReal.toLowerCase(); }
  if (real === rootReal || rootReal.indexOf(real.replace(/[\\/]$/, '') + path.sep) === 0 || real.indexOf(rootReal + path.sep) === 0) return {error: 'inside'};
  if (this.music().some(function(m){ return m.link && samePath(m.target, dir); })) return {error: 'exists'};
  try { fs.mkdirSync(root, {recursive: true}); } catch (e) { /* exists */ }
  var p = path.join(root, slot), st = lstat(p);
  if (!st) {
    try { linkDir(dir, p); } catch (e) { if (e.code === 'netlink') return {error: 'netlink'}; throw e; }
    return {ok: true, rel: slot};
  }
  if (WIN) return {error: 'taken'};                        /* Windows: one folder per place (the tag service only follows the place itself) */
  if (st.isSymbolicLink()) {                               /* the place is one folder already: make it a folder of links */
    var old = fs.readlinkSync(p), oldName = linkName(p, path.basename(old));
    fs.unlinkSync(p);
    fs.mkdirSync(p);
    linkDir(old, path.join(p, oldName));
    st = lstat(p);
  }
  if (!st.isDirectory()) return {error: 'slot'};
  var name = linkName(p, path.basename(dir) || (WIN ? dir.charAt(0) : '') || 'Musik');
  linkDir(dir, path.join(p, name));
  return {ok: true, rel: slot + '/' + name};
};
function linkName(dir, base) {
  base = String(base).replace(/[\/\\:*?"<>|\0]/g, '_') || 'Musik';
  var n = base, i = 2;
  while (lstat(path.join(dir, n))) n = base + ' ' + i++;
  return n;
}

/* remove a folder: only the link, never music */
MacSettings.prototype.musicRemove = function(rel) {
  rel = String(rel || '');
  var parts = rel.split('/');
  if (SLOTS.indexOf(parts[0]) < 0 || parts.length > 2 || parts.some(function(x){ return !x || x === '.' || x === '..'; })) return {error: 'path'};
  var p = path.join(this.o.musicRoot, rel), st = lstat(p);
  if (!st || !st.isSymbolicLink()) return {error: 'notlink'};
  fs.unlinkSync(p);
  return {ok: true};
};

/* ---------- audio analysis (essentia.jsonl) ---------- */

MacSettings.prototype.essentia = function() {
  var f = this.o.essentiaFile, st = lstat(f), out = {exists: false, linked: false, target: '', size: 0, date: ''};
  if (!st) return out;
  if (st.isSymbolicLink()) { out.linked = true; out.target = path.resolve(path.dirname(f), fs.readlinkSync(f)); }
  try { var s = fs.statSync(f); out.exists = true; out.size = s.size; out.date = s.mtime.toISOString(); } catch (e) { /* link to nothing */ }
  return out;
};
/* link to the file the analysis writes: every new analysis counts at once. A copy there before is kept as .bak */
MacSettings.prototype.essentiaLink = function(file) {
  file = String(file || '').trim();
  var f = this.o.essentiaFile;
  file = absPath(file);
  if (!file || !/\.jsonl$/i.test(file) || !isFile(file)) return {error: 'path'};
  if (fs.realpathSync(file) === (lstat(f) && isFile(f) ? fs.realpathSync(f) : '')) return {ok: true};
  try { fs.mkdirSync(path.dirname(f), {recursive: true}); } catch (e) { /* exists */ }
  var st = lstat(f);
  if (st && st.isSymbolicLink()) fs.unlinkSync(f);
  else if (st) fs.renameSync(f, f + '.bak');
  fs.symlinkSync(file, f);
  return {ok: true};
};

/* ---------- interface settings (config.local.js) ---------- */

function valueOf(f, cfg) {
  var v = cfg[f.key];
  if (f.kind === 'bool') return v === undefined ? f.def : v !== false;
  if (f.kind === 'select') return f.options.indexOf(v) >= 0 ? v : f.def;
  if (f.kind === 'hosts') return Array.isArray(v) ? v.filter(function(h){ return typeof h === 'string'; }).join(', ') : '';
  if (f.kind === 'host') return typeof v === 'string' ? v : f.def;
  if (f.kind === 'num') return v !== undefined && f.options.indexOf(String(v)) >= 0 ? String(v) : f.def;
  if (f.kind === 'cmds') return Array.isArray(v) ? [].concat(v).filter(function(c){ return typeof c === 'string' && CMD_RE.test(c); }) : f.def.slice();
  if (f.kind === 'names') return Array.isArray(v) ? [].concat(v).filter(function(n){ return typeof n === 'string' && NAME_RE.test(n); }) : f.def.slice();
  return v;
}
function check(f, v) {
  if (f.kind === 'bool') return typeof v === 'boolean' ? v : undefined;
  if (f.kind === 'select') return f.options.indexOf(v) >= 0 ? v : undefined;
  if (f.kind === 'host') { var h = String(v == null ? '' : v).trim(); return /^[A-Za-z0-9.\-:]{0,253}$/.test(h) ? h : undefined; }
  if (f.kind === 'num') return v !== undefined && v !== null && f.options.indexOf(String(v)) >= 0 ? String(v) : undefined;   /* written as a number */
  if (f.kind === 'cmds') {
    var cmds = (Array.isArray(v) ? [].concat(v) : String(v || '').split(/[\s,;]+/)).map(function(c){ return String(c).trim().toLowerCase(); }).filter(Boolean);
    return cmds.length <= 20 && cmds.every(function(c){ return CMD_RE.test(c); }) ? cmds : undefined;
  }
  if (f.kind === 'names') {
    if (!Array.isArray(v)) return undefined;
    var names = v.map(function(n){ return String(n).trim(); }).filter(Boolean);
    return names.length <= 20 && names.every(function(n){ return NAME_RE.test(n); }) ? names : undefined;
  }
  if (f.kind === 'hosts') {
    var list = String(v || '').split(/[\s,;]+/).filter(Boolean);
    return list.length <= 20 && list.every(function(h){ return /^[A-Za-z0-9.\-]{1,253}$/.test(h); }) ? list : undefined;
  }
  return undefined;
}
/* cfg: APP_CONFIG as the services read it -> {id: value} */
MacSettings.prototype.settings = function(cfg) {
  var out = {};
  FIELDS.forEach(function(f){ out[f.id] = valueOf(f, cfg || {}); });
  return out;
};
/* own lines of config.local.js: below the marker; in a file not written here, everything except comment lines.
   Single-line settings the page writes itself (and the player line) go: their value is in the page's lines now */
var OWN_DROP = new RegExp('^\\s*window\\.APP_CONFIG\\.(PLAYER|' + FIELDS.map(function(f){ return f.key; }).join('|') + ')\\s*=.*;\\s*$');
function ownPart(text) {
  var i = text.indexOf(MARK), own = i >= 0 ? text.slice(i + MARK.length).replace(/^\n/, '') : text;
  return own.split('\n').filter(function(l){ return !OWN_DROP.test(l) && (i >= 0 || !/^\s*\/\*.*\*\/\s*$/.test(l)); }).join('\n').trim();
}
/* values {id: value} (only those to change) on top of cfg -> writes config.local.js; {error} on an invalid value */
MacSettings.prototype.saveSettings = function(values, cfg) {
  var cur = this.settings(cfg), lines = [], err = null;
  FIELDS.forEach(function(f){
    if (!values || !Object.prototype.hasOwnProperty.call(values, f.id)) return;
    var v = check(f, values[f.id]);
    if (v === undefined) err = err || f.id; else cur[f.id] = f.kind === 'hosts' ? v.join(', ') : v;
  });
  if (err) return {error: 'value', field: err};
  lines.push('/* Xplorio on the Mac: written by the settings page (gear menu); changes above the marker are replaced. */');
  lines.push("window.APP_CONFIG.PLAYER = 'mpd';");
  FIELDS.forEach(function(f){
    var v = f.kind === 'hosts' ? check(f, cur[f.id]) : f.kind === 'num' && cur[f.id] !== 'auto' ? Number(cur[f.id]) : cur[f.id];
    lines.push('window.APP_CONFIG.' + f.key + ' = ' + JSON.stringify(v) + ';');
  });
  var file = this.o.configFile, real = file;
  try { real = fs.realpathSync(file); } catch (e) { /* not there yet */ }
  var own = ownPart(readText(real));
  var text = lines.join('\n') + '\n' + MARK + '\n' + (own ? own.replace(/\n*$/, '\n') : '');
  fs.writeFileSync(real + '.neu', text);
  fs.renameSync(real + '.neu', real);                       /* the real file: a link to it stays a link */
  return {ok: true, settings: cur};
};

/* ---------- everything for the page ---------- */

/* is there a folder dialog on this computer? Mac and Windows always; others (Linux) as opts.canChoose() says */
MacSettings.prototype.canChoose = function() {
  if (this.o.canChoose) return !!this.o.canChoose();
  return process.platform === 'darwin' || WIN;
};
MacSettings.prototype.read = function(cfg) {
  var k = this.o.keys.lastfm();
  var es = this.essentia();
  if (this.o.essentiaStatus) { try { es.tracks = this.o.essentiaStatus().tracks || 0; } catch (e) { es.tracks = 0; } }
  return {ok: true, mac: process.platform === 'darwin', choose: this.canChoose(), musicRoot: this.o.musicRoot, music: this.music(), essentia: es,
          lastfm: {key: !!k.key, secret: !!k.secret, rejected: !!(this.o.lastfmRejected && this.o.lastfmRejected())},
          listenbrainz: !!(this.o.keys.listenbrainz && this.o.keys.listenbrainz()), discogs: !!(this.o.keys.discogs && this.o.keys.discogs()), settings: this.settings(cfg),
          rotelInputs: rotelInputs(cfg || {})};
};
/* inputs of each Rotel model with the names from ROTEL_INPUTS (for the choice of the Xplorio and turntable inputs):
   {model: {inputs: [{cmd, name}], player: power-on input, phono: the record-icon inputs (turntable by default)}};
   {} without the bridge next to the tag service */
function rotelInputs(cfg) {
  var rb, out = {};
  try { rb = require('../rotel/rotel-bridge.js'); } catch (e) { return out; }
  Object.keys(rb.MODELS).forEach(function(m){
    var mz = (rb.MARANTZ_MODELS || []).indexOf(m) >= 0;
    var p = mz ? rb.makeProfile(cfg.MARANTZ_PROFILE, cfg.MARANTZ_INPUTS, m) : rb.makeProfile(cfg.ROTEL_PROFILE, cfg.ROTEL_INPUTS, m);
    out[m] = {inputs: p.sources.map(function(x){ return {cmd: x.cmd, name: x.name}; }), player: p.players[0], phono: p.turntables};
  });
  return out;
}

/* POST body {action, …} -> cb(code, answer). cfg: current APP_CONFIG */
MacSettings.prototype.command = function(body, cfg, cb) {
  var self = this, a = String((body && body.action) || ''), r;
  function done(res) { cb(200, res.error ? {ok: false, error: res.error, field: res.field} : (function(){ var o = self.read(cfg); o.done = a; return o; })()); }
  try {
    if (a === 'musicAdd' || a === 'musicRemove') {
      r = a === 'musicAdd' ? this.musicAdd(body.slot, body.path) : this.musicRemove(body.rel);
      if (!r.error && this.o.scan) this.o.scan(function(){});
      return done(r);
    }
    if (a === 'essentiaLink') return done(this.essentiaLink(body.path));
    if (a === 'settings') {
      r = this.saveSettings(body.settings || {}, cfg);
      if (r.error) return done(r);
      return cb(200, {ok: true, done: a, settings: r.settings, reload: true});
    }
    if (a === 'lastfm') {
      var key = String(body.key || '').trim(), secret = String(body.secret || '').trim();
      if (!body.clear && (!/^[A-Za-z0-9]{1,64}$/.test(key) || !/^[A-Za-z0-9]{0,64}$/.test(secret))) return done({error: 'lastfm'});
      var cur = this.o.keys.read(), k = {};
      Object.keys(cur).forEach(function(n){ k[n] = cur[n]; });
      if (body.clear) { delete k.LASTFM_KEY; delete k.LASTFM_SECRET; }
      else { k.LASTFM_KEY = key; if (secret) k.LASTFM_SECRET = secret; }
      this.o.keys.write(k);
      return done({ok: true});
    }
    if (a === 'listenbrainz') {                             /* user token for scrobbling to ListenBrainz */
      var lt = String(body.token_lb || '').trim();
      if (!body.clear && !/^[A-Za-z0-9-]{20,100}$/.test(lt)) return done({error: 'listenbrainz'});
      var cur3 = this.o.keys.read(), k3 = {};
      Object.keys(cur3).forEach(function(n){ k3[n] = cur3[n]; });
      if (body.clear) delete k3.LISTENBRAINZ_TOKEN; else k3.LISTENBRAINZ_TOKEN = lt;
      this.o.keys.write(k3);
      if (this.o.listenbrainzChanged) this.o.listenbrainzChanged(!body.clear);
      return done({ok: true});
    }
    if (a === 'discogs') {                                  /* personal access token for the album search */
      var tok = String(body.token_discogs || '').trim();
      if (!body.clear && !/^[A-Za-z0-9]{10,100}$/.test(tok)) return done({error: 'discogs'});
      var cur2 = this.o.keys.read(), k2 = {};
      Object.keys(cur2).forEach(function(n){ k2[n] = cur2[n]; });
      if (body.clear) delete k2.DISCOGS_TOKEN; else k2.DISCOGS_TOKEN = tok;
      this.o.keys.write(k2);
      return done({ok: true});
    }
    if (a === 'choose') {
      if (!this.o.choose || !this.canChoose()) return cb(200, {ok: false, error: 'nochooser'});
      return this.o.choose(body.kind === 'file' ? 'file' : 'folder', function(err, p){
        cb(200, err || !p ? {ok: false, error: 'cancel'} : {ok: true, path: p});
      });
    }
  } catch (e) {
    return cb(200, {ok: false, error: 'fs', detail: e.message});
  }
  cb(400, {ok: false, error: 'unknown action'});
};

module.exports = {MacSettings: MacSettings, FIELDS: FIELDS, SLOTS: SLOTS, MARK: MARK, ownPart: ownPart};
