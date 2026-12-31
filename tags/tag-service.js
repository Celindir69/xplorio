/* Tag service: reads and writes tags of audio files (m4a, flac, mp3, dsf).
   HTTP, port 8766. Runs on Node 8 (ES5 syntax only). The actual work is done by tags.py (Python 2.7/3 + mutagen). */
var http  = require('http');
/* On the Mac (Xplorio.app, xplorio-services.sh) the output goes straight to ~/Library/Logs/Xplorio/tags.log: every line gets
   the local time in front. On Volumio the system log (journald) has its own times. */
if (process.env.XPLORIO_RUN) (function(){
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  }
  ['log', 'error', 'warn'].forEach(function(k){
    var orig = console[k].bind(console);
    console[k] = function(){
      var a = Array.prototype.slice.call(arguments);
      if (typeof a[0] === 'string') a[0] = stamp() + ' ' + a[0]; else a.unshift(stamp());
      orig.apply(null, a);
    };
  });
})();
var fs    = require('fs');
var path  = require('path');
var cp    = require('child_process');
var url   = require('url');
var vm    = require('vm');

var HTTP_PORT   = parseInt(process.env.HTTP_PORT || '8766', 10);
var MUSIC_ROOT  = process.env.MUSIC_ROOT  || '/mnt';
/* Volumio 2: python (2.7); Volumio 4 (Debian 12) only has python3 */
var PYTHON      = process.env.PYTHON      || (['/usr/bin/python', '/usr/local/bin/python'].some(function(p){
  try { return fs.statSync(p).isFile(); } catch (e) { return false; } }) ? 'python' : 'python3');
var MPC         = process.env.MPC         || 'mpc';
/* data folder /data/xplorio/data (see appdata.js) */
var appdata     = require('./appdata.js');
var guard       = require('./guard.js');
var writeAtomic = require('./atomic.js').writeAtomic;      /* power cut: old or new file, never half of one */
var winrelease = require('./winrelease.js');               /* Windows: MPD lets go of the file it plays while it is written */
var DATA_PREP   = process.env.TAGS_LOG ? {dir: path.dirname(process.env.TAGS_LOG)}
  : appdata.prepare(process.env.TAGS_DATA || '/data/xplorio/data', console.log);
var DATA_DIR    = DATA_PREP.dir;
var LOG_FILE    = process.env.TAGS_LOG    || path.join(DATA_DIR, 'changes.jsonl');
var MPD_HOST    = process.env.MPD_HOST    || 'localhost';
var MPD_PORT    = parseInt(process.env.MPD_PORT || '6600', 10);
var SCRIPT      = path.join(__dirname, 'tags.py');
var ROOTS       = ['INTERNAL', 'USB', 'NAS'];            /* allowed folders below MUSIC_ROOT */
var EXT_RE      = /\.(m4a|mp4|m4b|flac|mp3|dsf)$/i;
var MAX_ITEMS   = 500;                                   /* files per request */
var MAX_ARTIST  = 3000;                                  /* files per artist (/artist) */
var PY_BATCH    = 20;                                    /* files per Python call */
var MAX_BODY    = 12 * 1024 * 1024;                     /* cover images are sent along as base64 */
var JOB_TIMEOUT = 180000;
var KILL_GRACE  = 120000;                               /* after SIGTERM: time the current file may take to finish */
var COVER_DIR   = path.join(DATA_DIR, 'covers');   /* backups of old covers (for undo) */
var FOLDER_JPG  = 'folder.jpg';
var coverfresh  = require('./coverfresh.js');              /* new covers show at once: Volumio's copies, stamps for the browser */

/* ---------- Paths ---------- */

/* the one check for every path below the music folder: relative path ("USB/Drive/Album/…") -> {full} if it is a clean path
   below INTERNAL/USB/NAS that also stays there after symlinks; {full, missing} if it does not exist; null if not allowed.
   minParts: at least that many path parts; noTrash: no part may be the duplicates folder */
function libPath(rel, minParts, noTrash) {
  if (typeof rel !== 'string' || !rel || rel.indexOf('\0') >= 0) return null;
  var parts = rel.split('/');
  if (ROOTS.indexOf(parts[0]) < 0 || parts.length < (minParts || 2)) return null;
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i] || parts[i] === '.' || parts[i] === '..' || (noTrash && duplicates.isTrash(parts[i]))) return null;
  }
  var full = path.join(MUSIC_ROOT, rel), real, root;
  try { real = fs.realpathSync(full); } catch (e) { return {full: full, missing: true}; }
  /* the drive (drives.js): INTERNAL, USB/<x> … or, with several music folders in a place, the folder its link leads to */
  try { root = fs.realpathSync(path.join(MUSIC_ROOT, parts.slice(0, drives.driveParts(parts, MUSIC_ROOT)).join('/'))); } catch (e) { return null; }
  if (real !== root && real.indexOf(root + path.sep) !== 0) return null;   /* symlink leads out of the drive */
  return {full: full};
}

/* Volumio URI ("USB/Folder/x.flac", "music-library/USB/…", "/mnt/USB/…") -> absolute path; null if not allowed */
function resolveUri(uri, extRe) {
  if (typeof uri !== 'string') return null;
  var rel = uri.replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, '');
  if (!(extRe || EXT_RE).test(rel) || /(^|\/)\._[^\/]*$/.test(rel)) return null;   /* "._x.flac": the Mac's AppleDouble file */
  var p = libPath(rel, 2, false);
  return p && (p.missing ? {rel: rel, full: p.full, missing: true} : {rel: rel, full: p.full});
}

/* ---------- Calling tags.py (only one job at a time; the CM3 has little memory) ---------- */

var queue = [], busy = false;

function runPy(job, cb) {
  queue.push({job: job, cb: cb});
  next();
}

/* several jobs, PY_BATCH per Python call; cb(results) in the same order */
function runPyMany(jobs, cb) {
  var out = [], i = 0;
  (function step() {
    if (i >= jobs.length) return cb(out);
    var chunk = jobs.slice(i, i + PY_BATCH);
    i += chunk.length;
    runPy({op: 'batch', jobs: chunk}, function(r){
      chunk.forEach(function(j, k){
        out.push(r.ok && r.results && r.results[k] ? r.results[k] : {ok: false, error: r.error || 'no response'});
      });
      step();
    });
  })();
}
function next() {
  if (busy || !queue.length) return;
  busy = true;
  var q = queue.shift(), cb = q.cb;
  /* Windows: the file MPD plays is locked; MPD lets go of it while the job writes and plays on afterwards */
  winrelease.around({on: process.platform === 'win32', root: MUSIC_ROOT, mpd: function(cmds, done){ mpdPlayer.mpd(cmds, done); }},
    q.job, function(done){ q.cb = done; pySpawn(q); }, function(res){ cb(res); });
}
function pySpawn(q) {
  var child = cp.spawn(PYTHON, [SCRIPT], {stdio: ['pipe', 'pipe', 'pipe']});
  var out = '', err = '', done = false;
  function finish(res) {
    if (done) return;
    done = true; clearTimeout(timer);
    q.cb(res); busy = false; next();
  }
  var limit = Math.max(JOB_TIMEOUT, (q.job.jobs ? q.job.jobs.length : 1) * 30000);   /* rewriting m4a can take a while per file */
  /* timeout: ask first (tags.py finishes the current file and reports what is done),
     kill hard only if it still hangs after that */
  var timer = setTimeout(function(){
    try { child.kill('SIGTERM'); } catch (e) { /* already ended */ }
    timer = setTimeout(function(){
      try { child.kill('SIGKILL'); } catch (e) { /* already ended */ }
      finish({ok: false, error: 'timeout'});
    }, KILL_GRACE);
  }, limit);
  child.stdout.on('data', function(d){ out += d; });
  child.stderr.on('data', function(d){ err += d; });
  child.on('error', function(e){ finish({ok: false, error: 'cannot start Python: ' + e.message}); });
  child.on('close', function(){
    var res;
    try { res = JSON.parse(out); } catch (e) { res = {ok: false, error: (err || 'no response from tags.py').trim().split('\n').pop()}; }
    if (!res.ok && /permission denied|read-only/i.test(res.error || '')) {
      res.error += ' (no write permission on the drive)';
    }
    finish(res);
  });
  child.stdin.on('error', function(){});
  child.stdin.end(JSON.stringify(q.job));
}

/* ---------- Change log (for undo) ---------- */

var logAppends = 0;
function logEntry(entry) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE));
  } catch (e) { /* already exists */ }
  try { fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n'); } catch (e) { return false; }
  if (++logAppends % 500 === 0) setTimeout(pruneLog, 0);
  return true;
}

/* limit the log and cover backups: only the last KEEP_BATCHES jobs stay undoable
   (the UI only offers undo for the last one anyway) */
var KEEP_BATCHES = 200;
function pruneLog() {
  var list = readLog(), order = [], seen = {};
  list.forEach(function(e){ if (e.batch && !seen[e.batch]) { seen[e.batch] = true; order.push(e.batch); } });
  var keep = {};
  order.slice(-KEEP_BATCHES).forEach(function(b){ keep[b] = true; });
  if (order.length > KEEP_BATCHES) {
    try {
      fs.writeFileSync(LOG_FILE + '.neu', list.filter(function(e){ return keep[e.batch]; })
        .map(function(e){ return JSON.stringify(e) + '\n'; }).join(''));
      fs.renameSync(LOG_FILE + '.neu', LOG_FILE);
    } catch (e) { console.error('log not pruned: ' + e.message); return; }
  }
  var dirs;
  try { dirs = fs.readdirSync(COVER_DIR); } catch (e) { return; }
  dirs.forEach(function(d){
    if (keep[d] || !BATCH_RE.test(d)) return;
    var full = path.join(COVER_DIR, d);
    try {
      if (Date.now() - fs.statSync(full).mtime.getTime() < 3600000) return;   /* job may still be running */
      fs.readdirSync(full).forEach(function(f){ fs.unlinkSync(path.join(full, f)); });
      fs.rmdirSync(full);
    } catch (e) { /* next time */ }
  });
}
function readLog() {
  var txt;
  try { txt = fs.readFileSync(LOG_FILE, 'utf8'); } catch (e) { return []; }
  var list = [];
  txt.split('\n').forEach(function(line){
    if (!line) return;
    try { list.push(JSON.parse(line)); } catch (e) { /* skip broken line */ }
  });
  return list;
}

/* ---------- MPD: rescan changed folders ---------- */

/* Every "mpc update" makes Volumio rebuild its whole album list (about 1 min of load). So scan as few folders
   as possible: the common parent folder as long as it is at least 3 levels deep
   (e.g. USB/MX-Media/AllFlac), otherwise the individual folders. If those are more than SCAN_MAX_DIRS (genre changed
   across many albums), use the common parent anyway, if need be the whole library (''): one scan instead of many. */
var SCAN_MAX_DIRS = 3;
var SCAN_QUIET = 15000;          /* wait this long after the last change, then scan all collected folders at once */
function scanDirs(relFiles) {
  var dirs = {};
  relFiles.forEach(function(r){ dirs[path.dirname(r)] = true; });
  var list = Object.keys(dirs);
  if (list.length < 2) return list;
  var common = list[0].split('/');
  list.forEach(function(d){
    var p = d.split('/'), k = 0;
    while (k < common.length && k < p.length && common[k] === p[k]) k++;
    common = common.slice(0, k);
  });
  return common.length >= 3 || list.length > SCAN_MAX_DIRS ? [common.join('/')] : list;
}

/* Collect rescans: changes in quick succession (bulk editor, library check, undo) result in one scan,
   SCAN_QUIET after the last one; never while MPD is still scanning. The response does not wait for the scan,
   cb(ok) reports whether the last "mpc update" succeeded.
   Hold (POST /scan {hold:true}, while the library check is open): only collect, the scan runs on
   release ({hold:false}); if that never comes (page closed), at the latest SCAN_HOLD_MAX after the last change. */
var SCAN_HOLD_MAX = 10 * 60000;
var scanPending = [], scanTimer = null, scanRunning = false, scanOk = true, scanHold = false;
var scanExact = [];              /* folders scanned exactly as they are, never merged into a parent (moved duplicates) */
var scanAll = false;             /* scan the whole library (button in the library check), even while holding */
function mpdUpdate(relFiles, cb) {
  scanPending = scanPending.concat(relFiles);
  scanSchedule(scanHold ? SCAN_HOLD_MAX : SCAN_QUIET, scanHold);
  cb(scanOk);
}
/* folders that are gone (moved aside into Xplorio Trash): MPD forgets them when exactly their path is updated. Never merged
   into a parent folder: on a large NTFS drive a scan of the whole drive overloads the player */
function mpdForget(relDirs, cb) {
  scanExact = scanExact.concat(relDirs);
  scanSchedule(scanHold ? SCAN_HOLD_MAX : SCAN_QUIET, scanHold);
  cb(scanOk);
}
function scanWaiting() { return scanPending.length + scanExact.length; }
function scanSchedule(ms, release) {               /* release: hold ends (maximum duration reached) */
  clearTimeout(scanTimer);
  scanTimer = setTimeout(function(){ if (release) scanHold = false; scanRun(); }, ms);
}
function scanSetHold(on) {
  scanHold = !!on;
  if (scanHold) { if (scanWaiting()) scanSchedule(SCAN_HOLD_MAX, true); else { clearTimeout(scanTimer); scanTimer = null; } }
  else if (scanWaiting()) scanSchedule(0);
}
/* after our own scan: "mpc update" only starts it, MPD reads on in the background. Wait until it is done, then give
   Volumio time for its own album list, then rebuild ours without waiting for quiet (genres, random album, versions).
   Meanwhile GET /scan reports building, so the symbol in the top bar stays until the new list is there */
var albumAfterTimer = null;
function albumsAfterScan(n) {
  clearTimeout(albumAfterTimer);
  albumSoonUntil = Date.now() + ALBUMS_AFTER_SCAN_MS + 10000;
  libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT}, 'status', function(err, st){
    if (!err && st.updating_db && n < 1440) {          /* still reading (at most 2 hours) */
      albumAfterTimer = setTimeout(function(){ albumsAfterScan(n + 1); }, 5000);
    } else {
      var wait = onLocal() ? 3000 : ALBUMS_AFTER_SCAN_MS;            /* on the Mac there is no Volumio list to wait for */
      albumSoonUntil = Date.now() + wait + 5000;                   /* meanwhile Volumio rebuilds its own album list */
      albumAfterTimer = setTimeout(function(){ albumChecked = 0; albumsEnsure(null, true); }, wait);
    }
    if (albumAfterTimer.unref) albumAfterTimer.unref();
  });
}
function scanRun() {
  scanTimer = null;
  if (scanRunning || (scanHold && !scanAll) || (!scanWaiting() && !scanAll)) return;
  scanRunning = true;
  libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT}, 'status', function(err, st){
    if (!err && st.updating_db) { scanRunning = false; scanSchedule(SCAN_QUIET); return; }
    var list = scanAll ? [''] : scanDirs(scanPending);
    if (!scanAll) list = list.concat(scanExact.filter(function(d, i, all){           /* unless a scan above already covers it */
      return all.indexOf(d) === i && !list.some(function(l){ return l === '' || d === l || d.indexOf(l + '/') === 0; });
    }));
    scanPending = []; scanExact = []; scanAll = false;
    (function step() {
      if (!list.length) {
        scanRunning = false;
        albumsAfterScan(0);
        if (scanWaiting() && !scanTimer) scanSchedule(scanHold ? SCAN_HOLD_MAX : SCAN_QUIET, scanHold);
        return;
      }
      var d = list.shift();
      if (process.platform === 'win32') {                /* Windows has no mpc: the same command over MPD's protocol */
        return libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT, timeout: 15000},
          d ? 'update ' + libcheck.mpdQuote(d) : 'update', function(e){ scanOk = !e; step(); });
      }
      cp.execFile(MPC, d ? ['update', d] : ['update'], {timeout: 15000}, function(e){ scanOk = !e; step(); });
    })();
  });
}

/* ---------- Writing images into music files: one file at a time, paced ----------
   A larger cover usually does not fit into the room the file keeps for tags: mutagen then rewrites the whole file
   (FLAC, m4a: 30-150 MB each). Replacing the covers of several albums in a row wrote GBs to the USB SSD without a
   break; the player froze (no SSH, restart needed). Now tags.py waits after each file until it is on the drive (fsync)
   and the service pauses after it so that at most WRITE_RATE bytes per second reach the drive on average. Covers,
   image removal and their undo go through this one queue, also when several albums are saved at the same time.
   Python jobs of others (ReplayGain, tag editor) get their turn during the pause. */
var WRITE_RATE    = parseInt(process.env.TAGS_WRITE_RATE || String(5 * 1024 * 1024), 10);  /* bytes per second */
var WRITE_GAP_MIN = parseInt(process.env.TAGS_WRITE_GAP_MIN || '250', 10);                 /* ms after each rewritten file */
var WRITE_GAP_MAX = 15000;
var WRITE_NO_PAUSE = process.platform === 'darwin';   /* Mac: internal SSD or Thunderbolt/USB 3, no shared USB 2 bus; one file at a time stays */
var writeQ = [], writeBusy = false;
function writeGap(bytes, tookMs) {
  return Math.min(WRITE_GAP_MAX, Math.max(WRITE_GAP_MIN, Math.round((bytes || 0) * 1000 / WRITE_RATE) - tookMs));
}
function runPyPaced(job, cb) {
  writeQ.push({job: job, cb: cb});
  writeNext();
}
function writeNext() {
  if (writeBusy || !writeQ.length) return;
  writeBusy = true;
  var w = writeQ.shift(), t0 = Date.now();
  runPy(w.job, function(r){
    var gap = r && r.changed && !WRITE_NO_PAUSE ? writeGap(r.bytes, Date.now() - t0) : 0;
    if (r) delete r.bytes;
    setTimeout(function(){ writeBusy = false; writeNext(); }, gap);
    w.cb(r);
  });
}

/* ---------- Jobs ---------- */

function mapSeq(items, fn, cb) {
  var res = [], i = 0;
  (function step() {
    if (i >= items.length) return cb(res);
    fn(items[i], function(r){ res.push(r); i++; step(); });
  })();
}

function doRead(body, cb) {
  var uris = body.uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > MAX_ITEMS) return cb(400, {ok: false, error: 'uris missing or too many'});
  var items = new Array(uris.length), jobs = [], at = [];
  uris.forEach(function(uri, k){
    var p = resolveUri(uri);
    if (!p || p.missing) items[k] = {uri: uri, ok: false, error: p ? 'file not found' : 'path not allowed'};
    else { jobs.push({op: 'read', path: p.full}); at.push(k); }
  });
  runPyMany(jobs, function(rs){
    var audio = [], values = {};
    rs.forEach(function(r, k){
      r.uri = uris[at[k]]; items[at[k]] = r;
      var t = r.tags || {};                                /* audio analysis there (essentia.jsonl, by artist and title) */
      if (r.ok === false) return;
      var e = t.artist && t.title ? audioStore.get(t.artist, t.title, t.album) : null;
      r.analysed = !!e;
      if (e) audio.push(e);
      if (t.genre) values[t.genre] = (values[t.genre] || 0) + 1;
    });
    /* main genre for these tracks (Discogs top categories, as the library check): from the audio analysis, with the genre tags */
    var vote = audio.length ? genres.audioVote(audio) : null, sg = vote ? genres.suggest(values, vote) : null;
    if (sg) { sg.subs = sg.genre === vote.order[0] ? vote.subs : []; sg.tracks = vote.tracks; }
    cb(200, {ok: true, items: items, analysis: onLocal(), genre: sg});   /* on the Mac (and Windows via WSL) a single album can be analysed (POST /mac/analysis uris) */
  });
}

/* POST /albumid {uris: [files of one album folder]}: recognise the album at MusicBrainz from track count and lengths
   (the CD's table of contents), folder and file names as hints (albumid.js) -> {ok, discid, hints, candidates: [{…,
   items: [{uri, tags}]}]}; the device writes the chosen one with POST /write (Undo as usual) */
var albumid = require('./albumid.js');
var albumRec = new albumid.Recognizer({getJson: function(u, cb, headers){
  coversearch.fetchUrl(u, 4 * 1024 * 1024, function(e, r){
    if (e) return cb(e);
    try { cb(null, JSON.parse(r.body.toString('utf8'))); } catch (x) { cb(new Error('no JSON response')); }
  }, {headers: headers});
}, discogsToken: function(){ return keys.discogs(); }});
function albumLookup(uris, cb) {
  albumFiles(uris, function(e, files){ if (e) return cb(e); albumRec.lookup(files, cb); });
}
/* files of one album with length and tags, for albumid.js */
function albumFiles(uris, cb) {
  var jobs = [], files = [];
  for (var k = 0; k < uris.length; k++) {
    var p = resolveUri(uris[k]);
    if (!p || p.missing) return cb(new Error(p ? 'file not found' : 'path not allowed'));
    jobs.push({op: 'read', path: p.full}); files.push({uri: uris[k], rel: p.rel});
  }
  runPyMany(jobs, function(rs){
    var bad = rs.filter(function(r){ return !r.ok; })[0];
    if (bad) return cb(new Error(bad.error || 'read'));
    rs.forEach(function(r, i){ files[i].length = r.length || 0; files[i].tags = r.tags || {}; });
    cb(null, files);
  });
}
/* POST /albumsearch {uris, artist, album, source: mb|discogs|itunes|deezer} -> {ok, results: [{source, id, title, artist, date,
   country, format, tracks, fits, label, note}]}; {info: true} -> {ok, discogs: token set} */
function doAlbumSearch(body, cb) {
  if (body.info) return cb(200, {ok: true, discogs: !!keys.discogs()});
  var uris = Array.isArray(body.uris) ? body.uris : [];
  if (!uris.length || uris.length > 300) return cb(400, {ok: false, error: 'uris missing or too many'});
  albumRec.search({source: String(body.source || 'mb'), artist: String(body.artist || ''), album: String(body.album || '')},
                  uris.map(function(u){ return {uri: String(u)}; }), function(e, res){
    if (e) return cb(200, {ok: false, error: e.message});
    res.ok = true; cb(200, res);
  });
}
/* POST /albumrelease {uris, source, id} -> {ok, suggestion: {…, fit: 'ok'|'count', tracks, items, fileNames}} (null: no tracks) */
function doAlbumRelease(body, cb) {
  var uris = Array.isArray(body.uris) ? body.uris.map(String) : [];
  if (!uris.length || uris.length > 300) return cb(400, {ok: false, error: 'uris missing or too many'});
  albumFiles(uris, function(e, files){
    if (e) return cb(200, {ok: false, error: e.message});
    albumRec.release({source: String(body.source || ''), id: String(body.id || '')}, files, function(e2, c){
      if (e2) return cb(200, {ok: false, error: e2.message});
      cb(200, {ok: true, suggestion: c});
    });
  });
}
function doAlbumId(body, cb) {
  var uris = body.uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 99) return cb(400, {ok: false, error: 'uris missing or too many'});
  albumLookup(uris.map(String), function(e, res){
    if (e) return cb(200, {ok: false, error: e.message});
    res.ok = true;
    cb(200, res);
  });
}
/* import (musicimport.js): folders without tags recognised; an exact disc-ID match is written at once (Undo by batch),
   other matches wait as suggestions -> cb({dir, state: 'written'|'suggest'|'none'|'error', batch?, best?, candidates?}) */
function albumRecognize(dir, uris, cb) {
  if (uris.length > 99) return cb({dir: dir, state: 'none'});
  albumLookup(uris, function(e, res){
    if (e) return cb({dir: dir, state: 'error', error: e.message});
    var c = res.candidates || [];
    function brief(x) { return {release: x.release, title: x.title, artist: x.artist, date: x.date, country: x.country, disc: x.disc, discs: x.discs,
                                match: x.match, chance: x.chance, items: x.items}; }
    if (!c.length) return cb({dir: dir, state: 'none'});
    if (c[0].match !== 'exact') return cb({dir: dir, state: 'suggest', candidates: c.slice(0, 3).map(brief)});
    writeItems(c[0].items, newBatch(), false, function(code, r){
      var ok = code === 200 && r && r.ok !== false && !(r.items || []).some(function(x){ return !x.ok; });
      if (!ok) return cb({dir: dir, state: 'suggest', candidates: [brief(c[0])]});
      releaseCover(uris, c[0].release, r.batch, function(cover){
        cb({dir: dir, state: 'written', batch: r.batch, best: brief(c[0]), cover: cover});
      });
    });
  });
}
/* the album's front cover from the Cover Art Archive (the recognised MusicBrainz release): as the folder's image file
   (cover.jpg/folder.jpg, as the player reads it) and embedded into all files. An existing cover (image file in the folder
   or embedded) stays when it is at least as large (pixels); then it is only embedded where no cover is embedded yet (JPEG).
   DSF files get no image over 800 KB (MPD 0.20 drops all tags of a DSF file whose ID3 block is over 1 MB).
   batch: the one of the tags just written, so that Undo takes everything back.
   cb('saved' (new) | 'replaced' (larger than the old one) | 'embedded' (the existing one embedded) | 'had' (left as it was)
      | 'none' (none at the archive, nothing to embed) | 'error') */
var RELEASE_COVER_DSF_MAX = 800 * 1024;
function releaseCover(uris, release, batch, cb) {
  var u = coversearch.releaseFront(release, 1200);
  var paths = (uris || []).map(function(x){ var p = resolveUri(x); if (p && !p.missing) p.uri = x; return p; })
                          .filter(function(p){ return p && !p.missing; });
  if (!u || !paths.length) return cb('none');
  batch = batch || newBatch();
  function area(buf) { var d = filecheck.imageDims(buf); return d ? d.w * d.h : 0; }
  var folder = null;                                          /* the largest image file in the album's folders */
  dirsOf(paths).forEach(function(d){
    var name = folderCoverName(d.full);
    if (!name) return;
    try { var b = fs.readFileSync(path.join(d.full, name)); if (!folder || area(b) > folder.area) folder = {buf: b, area: area(b)}; } catch (e) { /* unreadable */ }
  });
  runPy({op: 'cover_get', path: paths[0].full}, function(r){
    var emb = r && r.ok && r.data ? Buffer.from(r.data, 'base64') : null;
    var have = Math.max(folder ? folder.area : 0, emb ? area(emb) : 0), had = !!(folder || emb);
    coversearch.image(u, function(e, img){
      var found = !e && img.mime === 'image/jpeg' ? img.body : null;
      if (found && area(found) > have) return write(found, true, had ? 'replaced' : 'saved');
      if (!emb && folder && folder.buf[0] === 0xff && folder.buf[1] === 0xd8) return write(folder.buf, false, 'embedded');
      cb(had ? 'had' : 'none');
    });
  });
  function write(buf, toFolder, state) {
    var b64 = buf.toString('base64'), ok = true;
    var embedUris = paths.filter(function(p){ return buf.length <= RELEASE_COVER_DSF_MAX || !/\.dsf$/i.test(p.full); }).map(function(p){ return p.uri; });
    function embed() {
      if (!embedUris.length) return cb(ok ? state : 'error');
      doCover({uris: embedUris, image: b64, embed: true, batch: batch}, function(code, res){
        if (!(code === 200 && res.ok && !(res.items || []).some(function(x){ return !x.ok; }))) ok = false;
        cb(ok ? state : 'error');
      });
    }
    if (!toFolder) return embed();
    doCover({uris: paths.map(function(p){ return p.uri; }), image: b64, folder: true, overwrite: true, batch: batch}, function(code, res){
      if (!(code === 200 && res.ok && !(res.folders || []).some(function(f){ return !f.ok; }))) ok = false;
      embed();
    });
  }
}
/* POST /releasecover {uris, release, batch}: releaseCover after a suggestion was taken over -> {ok, cover} */
function doReleaseCover(body, cb) {
  var uris = body.uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > MAX_ITEMS) return cb(400, {ok: false, error: 'uris missing or too many'});
  if (!coversearch.releaseFront(body.release)) return cb(400, {ok: false, error: 'invalid release'});
  if (body.batch !== undefined && body.batch !== null && body.batch !== '' && !BATCH_RE.test(String(body.batch))) return cb(400, {ok: false, error: 'invalid batch'});
  releaseCover(uris.map(String), String(body.release), body.batch ? String(body.batch) : null, function(cover){ cb(200, {ok: true, cover: cover}); });
}
/* GET /releasecover?release=…&size=250|500|1200: the release's front cover (preview next to the suggestion) */
function doReleaseCoverImage(query, res) {
  var u = coversearch.releaseFront(query.release, query.size || 250);
  if (!u) return send(res, 400, {ok: false, error: 'invalid release'});
  coversearch.image(u, function(e, img){
    if (e) return send(res, 404, {ok: false, error: e.message});
    res.writeHead(200, {'Content-Type': img.mime, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=86400'});
    res.end(img.body);
  });
}

/* where a request comes from: on the Mac (which may sit in a café's Wi-Fi) changes from other devices need the password
   once one could be set; without one only this Mac itself may change settings, import, update and move files.
   _local is always overwritten here, a client cannot send it */
var os = require('os');
/* Xplorio4Linux in WSL (the Linux of Windows): the Windows browser reaches it through WSL's network, from the address of
   the Windows side, the default gateway of WSL. Only that address counts as this computer: devices in the network do
   not reach WSL directly (Windows forwards only its own localhost). Read once */
var wslHost = null;
function wslHostAddress() {
  if (wslHost !== null) return wslHost;
  wslHost = '';
  try {
    if (/microsoft|wsl/i.test(fs.readFileSync('/proc/sys/kernel/osrelease', 'utf8'))) wslHost = linuxservices.wslGateway(fs.readFileSync('/proc/net/route', 'utf8'));
  } catch (e) { /* not WSL */ }
  return wslHost;
}
function thisMacAddress(a) {
  a = String(a || '').replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;
  if (process.platform === 'linux' && process.env.XPLORIO_LINUX && a && a === wslHostAddress()) return true;
  var ifs = os.networkInterfaces();
  return Object.keys(ifs).some(function(k){ return (ifs[k] || []).some(function(x){ return String(x.address).replace(/^::ffff:/, '') === a; }); });
}
function fromWhere(body, req) {
  if (body && typeof body === 'object' && !Array.isArray(body)) body._local = thisMacAddress(req.socket && req.socket.remoteAddress);
  return body;
}
/* '' = allowed, 'auth' = wrong or missing password, 'pwneeded' = Mac without password, request from another device */
function authFail(body) {
  if (adminAuth.isSet()) return adminAuth.check(body && body.token) ? '' : 'auth';
  return onLocal() && body && body._local === false ? 'pwneeded' : '';
}

var BATCH_RE = /^[a-z0-9]{6,16}$/;

/* POST /write {items:[{uri, tags}], batch?, scan?}
   batch: pass an ID so that several requests are undone together;
   scan:false: do not let MPD rescan (a final /scan does that later) */
function doWrite(body, cb) {
  var items = body.items;
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) return cb(400, {ok: false, error: 'items missing or too many'});
  if (body.batch !== undefined && !BATCH_RE.test(String(body.batch))) return cb(400, {ok: false, error: 'invalid batch'});
  writeItems(items, body.batch || newBatch(), body.scan !== false, cb);
}

function writeItems(items, batch, scan, cb) {
  var results = new Array(items.length), jobs = [], at = [], paths = [], changedRel = [];
  items.forEach(function(it, k){
    var p = resolveUri(it && it.uri);
    if (!p || p.missing) results[k] = {uri: it && it.uri, ok: false, error: p ? 'file not found' : 'path not allowed'};
    else { jobs.push({op: 'write', path: p.full, tags: it.tags || {}}); at.push(k); paths.push(p); }
  });
  runPyMany(jobs, function(rs){
    rs.forEach(function(r, k){
      var it = items[at[k]];
      r.uri = it.uri;
      if (r.ok && r.changed) {
        changedRel.push(paths[k].rel);
        if (r.after && r.after.comment !== undefined) nomixStore.noteComment(paths[k].rel, r.after.comment);   /* NoMix */
        if (!logEntry({batch: batch, time: new Date().toISOString(), uri: it.uri, before: r.before, after: r.after})) r.logWarning = true;
      }
      results[at[k]] = r;
    });
    if (!changedRel.length) return cb(200, {ok: true, batch: null, items: results, scan: null});
    if (!scan) return cb(200, {ok: true, batch: batch, items: results, scan: null});
    mpdUpdate(changedRel, function(scanned){ cb(200, {ok: true, batch: batch, items: results, scan: scanned}); });
  });
}

/* POST /scan {uris}: let MPD rescan changed files (after several /write with scan:false);
   POST /scan {hold:true|false}: hold back scans, or scan everything collected now (see mpdUpdate);
   POST /scan {all:true}: scan the whole library now (like "Update library" in Volumio) */
function doScan(body, cb) {
  if (body.all === true) {                                 /* everything collected is covered by this one scan */
    scanAll = true;
    clearTimeout(scanTimer); scanTimer = null;
    scanRun();
    return cb(200, {ok: true, scan: true});
  }
  if (typeof body.hold === 'boolean') { scanSetHold(body.hold); return cb(200, {ok: true, hold: scanHold, pending: scanWaiting()}); }
  var rel = [];
  (Array.isArray(body.uris) ? body.uris : []).forEach(function(u){ var p = resolveUri(u); if (p && !p.missing) rel.push(p.rel); });
  if (!rel.length) return cb(400, {ok: false, error: 'uris missing'});
  mpdUpdate(rel, function(scanned){ cb(200, {ok: true, scan: scanned}); });
}

/* GET /scan: is MPD scanning right now? {ok, updating, pending, building} (progress for the button in the library check,
   symbol in the top bar); building: the album lists are being rebuilt after a scan (Volumio's and ours) */
function doScanGet(cb) {
  libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT}, 'status', function(err, st){
    if (err) return cb(200, {ok: false, error: 'MPD: ' + err.message});
    var out = {ok: true, updating: !!st.updating_db || scanRunning || scanAll, pending: scanWaiting(),
               building: albumBuilding || Date.now() < albumSoonUntil};
    libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT}, 'stats', function(e2, s2){   /* when the library was last read in (ms) */
      if (!e2 && s2 && +s2.db_update) out.updated = +s2.db_update * 1000;
      cb(200, out);
    });
  });
}

/* GET /artist?name=…: all files whose artist or album artist matches the name
   (ignoring case and surrounding whitespace), via MPD.
   With &tracks=1 instead all search hits with title and album (artist page: tracks without their own album). */
function doArtist(query, cb) {
  var name = String(query.name || '').trim();
  if (!name) return cb(400, {ok: false, error: 'name missing'});
  var me = name.toLowerCase(), seen = {}, files = [], tracks = [], withTracks = query.tracks === '1';
  function search(tag, done) {
    mpcList(['-f', '%file%\t[%artist%]\t[%albumartist%]\t[%title%]\t[%album%]', 'search', tag, name], {timeout: 30000, maxBuffer: 32 * 1024 * 1024}, function(e, out){
      if (e) return done(e);
      String(out).split('\n').forEach(function(line){
        var f = line.split('\t');
        if (!f[0] || seen[f[0]]) return;
        if (withTracks) {                                    /* partial matches ("A feat. B") are filtered by the browser */
          seen[f[0]] = true;
          tracks.push({file: f[0], artist: f[1] || '', albumartist: f[2] || '', title: f[3] || '', album: f[4] || ''});
          return;
        }
        if ((f[1] || '').trim().toLowerCase() !== me && (f[2] || '').trim().toLowerCase() !== me) return;
        seen[f[0]] = true;
        files.push(f[0]);
      });
      done();
    });
  }
  search('artist', function(e1){
    search('albumartist', function(e2){
      if (e1 && e2) return cb(500, {ok: false, error: 'MPD search failed: ' + e1.message});
      if (withTracks) return cb(200, {ok: true, tracks: tracks.slice(0, MAX_ARTIST)});
      files = files.filter(function(f){ var p = resolveUri(f); return p && !p.missing; }).sort();
      if (files.length > MAX_ARTIST) return cb(200, {ok: false, error: 'too many files (' + files.length + ', at most ' + MAX_ARTIST + ')'});
      cb(200, {ok: true, files: files});
    });
  });
}

/* ---------- Library check ---------- */
/* POST /check starts the check in the background, GET /check returns progress and the last result.
   The result stays in check.json next to the change log until the next check. */
var libcheck = require('./libcheck.js');
/* "mpc -f FORMAT search|find TAG VALUE ...": Windows has no mpc, there the same over MPD's protocol, the output
   rendered like mpc does (%tag% and [%tag%] -> value or empty) */
function mpcList(args, opts, cb) {
  if (process.platform !== 'win32') return cp.execFile(MPC, args, opts, cb);
  var fmt = args[0] === '-f' ? args[1] : '%file%', rest = args[0] === '-f' ? args.slice(2) : args;
  var cmd = rest[0] + ' ' + rest.slice(1).map(libcheck.mpdQuote).join(' ');
  libcheck.mpdSongs({host: MPD_HOST, port: MPD_PORT, timeout: opts.timeout}, cmd, function(e, songs){
    if (e) return cb(e, '');
    cb(null, songs.map(function(s){
      return fmt.replace(/\[%(\w+)%\]|%(\w+)%/g, function(m, a, b){ return s[(a || b).toLowerCase()] || ''; });
    }).join('\n') + '\n');
  });
}
var batchSeq = 0;
function newBatch() { return Date.now().toString(36) + (++batchSeq % 1296).toString(36); }   /* two jobs in the same ms: different IDs */
var CHECK_FILE = path.join(DATA_DIR, 'check.json');
function writeCheck(obj) { writeAtomic(CHECK_FILE, JSON.stringify(obj)); checkCache = null; }
/* last result (can be several MB): reread only when the file has changed; null = never checked */
var checkCache = null, checkStamp = '', checkUsed = 0;
var CHECK_IDLE_MS = 5 * 60 * 1000;   /* then the parsed result leaves memory again (often 10+ MB on a 1 GB player) */
function checkFileStamp() {
  try { var st = fs.statSync(CHECK_FILE); return st.mtime.getTime() + ':' + st.size; } catch (e) { return ''; }
}
setInterval(function(){ if (checkCache && Date.now() - checkUsed > CHECK_IDLE_MS) checkCache = null; }, 60000).unref();
function readCheck() {
  var stamp = checkFileStamp();
  if (!stamp) return null;
  checkUsed = Date.now();
  if (checkCache && stamp === checkStamp) return checkCache;
  try { checkCache = JSON.parse(fs.readFileSync(CHECK_FILE, 'utf8')); checkStamp = stamp; } catch (e) { checkCache = null; }
  if (checkCache) {                                      /* handled entries of this run (check-done.json) */
    var d = null;
    try { d = JSON.parse(fs.readFileSync(CHECK_DONE_FILE, 'utf8')); } catch (e) { /* none yet */ }
    if (d && d.at === checkCache.at && d.done && typeof d.done === 'object') {
      checkCache.done = checkCache.done || {};
      Object.keys(d.done).forEach(function(k){ checkCache.done[k] = 1; });
    }
  }
  return checkCache;
}
/* remember entries as handled: in a small file of their own, so that a tap on a pen does not rewrite the result (MBs) */
var CHECK_DONE_FILE = path.join(DATA_DIR, 'check-done.json');
function markDone(last, keys) {
  last.done = last.done || {};
  keys.forEach(function(k){ last.done[k] = 1; });
  try { writeAtomic(CHECK_DONE_FILE, JSON.stringify({at: last.at, done: last.done})); return true; }
  catch (e) { console.error('check-done.json: ' + e.message); return false; }
}
var checkRun = null;                                     /* {phase, done, total, started} while checking */
var checkError = null;

function doCheckStart(body, cb) {
  if (checkRun) return cb(200, {ok: true, running: checkRun});
  checkRun = {phase: 'mpd', done: 0, total: 0, started: Date.now()};
  checkError = null;
  cb(200, {ok: true, running: checkRun});
  libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT}, function(err, songs){
    if (err) { checkError = 'MPD: ' + err.message; checkRun = null; return; }
    checkRun.phase = 'cover';
    var cache = new filecheck.Cache(CHECK_FILES).load();
    libcheck.dirsWithoutImage(songs, MUSIC_ROOT, function(cand, images){
      checkFiles(songs, images, cache, function(extra){ checkCovers(songs, cand, cache, extra); });
    });
  }, function(done, total){ checkRun.done = done; checkRun.total = total; });
}
/* what the last check read about each file and folder (check-files.json): unchanged ones are not read again */
var CHECK_FILES = path.join(DATA_DIR, 'check-files.json');
var filecheck = require('./filecheck.js');
/* ID3 block of DSF files and pixel size of the cover images, from the cache when unchanged -> cb({dsfTag, cover}) */
function checkFiles(songs, images, cache, cb) {
  var dsf = {}, covers = {}, jobs = [];
  songs.forEach(function(s){
    if (!/\.dsf$/i.test(s.file)) return;
    var c = cache.get('f', s.file, s['last-modified'], 'dsf');
    if (c) dsf[s.file] = c.v; else jobs.push({kind: 'dsf', s: s});
  });
  Object.keys(images).forEach(function(d){ jobs.push({kind: 'img', d: d, name: images[d]}); });
  checkRun.phase = 'files'; checkRun.done = 0; checkRun.total = jobs.length;
  var i = 0;
  (function next() {
    if (i >= jobs.length) {
      return cb({dsfTag: function(f){ return dsf[f] || 0; }, cover: function(d){ return covers[d] || null; }});
    }
    var j = jobs[i++];
    checkRun.done = i;
    function go() { if (i % 50) next(); else setImmediate(next); }
    if (j.kind === 'dsf') {
      return filecheck.dsfTagSize(path.join(MUSIC_ROOT, j.s.file), function(n){
        dsf[j.s.file] = n; cache.put('f', j.s.file, j.s['last-modified'], 'dsf', n); go();
      });
    }
    var f = path.join(MUSIC_ROOT, j.d, j.name);
    fs.stat(f, function(e, st){
      if (e) return go();
      var stamp = j.name + ':' + st.size + ':' + st.mtime.getTime(), c = cache.get('d', j.d, stamp, 'img');
      if (c) { covers[j.d] = c.v; return go(); }
      filecheck.imageSize(f, function(dim){
        var v = {name: j.name, w: dim ? dim.w : 0, h: dim ? dim.h : 0, bytes: st.size};
        covers[j.d] = v; cache.put('d', j.d, stamp, 'img', v); go();
      });
    });
  })();
}
/* Album artist or date under a name MPD does not read ("ALBUM ARTIST", TXXX, YEAR, ORIGINALDATE; idea from MPDantic):
   only files where MPD has none, and for the album artist only albums the check already reports (album artist missing).
   Read by tags.py (op hidden), cached per file state like the covers. -> res.hiddenKeys: per folder
   {dir, name, artist, count, found: [{field, key, value, n}], fixes: [{uri, tags}], files} */
var HIDDEN_MAX = 5000;                                   /* files per check; the cache makes the next check fast */
function hiddenKeys(songs, res, cache, done) {
  var want = {}, list = [];
  (res.albumArtist || []).forEach(function(it){ if (it.missing) (it.files || []).forEach(function(f){ want[f.uri] = 1; }); });
  songs.forEach(function(s){
    if (list.length < HIDDEN_MAX && ((want[s.file] && !s.albumartist) || !String(s.date || '').trim())) list.push(s);
  });
  res.hiddenKeys = [];
  var found = [], ask = [];
  list.forEach(function(s, k){
    var hit = cache.get('f', s.file, s['last-modified'], 'hidden');
    if (hit) found[k] = hit.v; else ask.push(k);
  });
  var run = checkRun || {};                              /* progress (none in the tests) */
  run.phase = 'hidden'; run.done = 0; run.total = ask.length;
  var i = 0;
  (function step() {
    if (i >= ask.length) return group();
    var part = ask.slice(i, i + PY_BATCH);
    i += part.length;
    runPyMany(part.map(function(k){ return {op: 'hidden', path: path.join(MUSIC_ROOT, list[k].file)}; }), function(r){
      part.forEach(function(k, n){
        if (!r[n] || !r[n].ok) return;
        found[k] = r[n].found || {};
        cache.put('f', list[k].file, list[k]['last-modified'], 'hidden', found[k]);
      });
      run.done = i; step();
    });
  })();
  function group() {
    var by = {}, order = [];
    list.forEach(function(s, k){
      var f = found[k] || {}, tags = {};
      if (f.albumartist && want[s.file] && !s.albumartist) tags.albumartist = f.albumartist;
      if (f.date && !String(s.date || '').trim()) tags.date = f.date;
      if (!Object.keys(tags).length) return;
      var d = path.dirname(s.file);
      if (!by[d]) { by[d] = {dir: d, name: s.album || path.basename(d), artist: s.albumartist || s.artist || '', count: 0, found: {}, fixes: [], files: []}; order.push(d); }
      var a = by[d], out = {};
      a.count++;
      a.files.push({uri: s.file, title: s.title || path.basename(s.file)});
      Object.keys(tags).forEach(function(field){
        var key = field + '\0' + tags[field][0] + '\0' + tags[field][1];
        if (!a.found[key]) a.found[key] = {field: field, key: tags[field][0], value: tags[field][1], n: 0};
        a.found[key].n++;
        out[field] = tags[field][1];
      });
      a.fixes.push({uri: s.file, tags: out});
    });
    res.hiddenKeys = order.sort().map(function(d){
      var a = by[d]; a.found = Object.keys(a.found).map(function(k){ return a.found[k]; }); return a;
    });
    done();
  }
}
/* lossy files of duplicate albums: their size (s.size) for the data rate (duplicates.quality), one stat after another */
function fileSizes(list, cb) {
  var i = 0;
  (function next() {
    if (i >= list.length) return cb();
    var s = list[i++];
    fs.stat(path.join(MUSIC_ROOT, s.file), function(e, st){ if (!e) s.size = st.size; if (i % 200) next(); else setImmediate(next); });
  })();
}
function checkCovers(songs, cand, cache, extra) {
  var noCover = {}, lm = {};
  songs.forEach(function(s){ lm[s.file] = s['last-modified']; });
  checkRun.phase = 'cover'; checkRun.done = 0; checkRun.total = cand.length;
  /* embedded cover of the first track of each folder without an image: from the cache when the file is unchanged */
  var known = [], ask = [];
  cand.forEach(function(c, k){
    var hit = cache.get('f', c.file, lm[c.file], 'cover');
    if (hit) known[k] = {ok: true, has: hit.v}; else ask.push(k);
  });
  var jobs = ask.map(function(k){ return {op: 'cover_has', path: path.join(MUSIC_ROOT, cand[k].file)}; });
  var i = 0, results = [];
  (function step() {                                   /* in parts so that progress keeps updating */
    if (i >= jobs.length) {
      ask.forEach(function(k, n){
        known[k] = results[n];
        if (results[n] && results[n].ok) cache.put('f', cand[k].file, lm[cand[k].file], 'cover', !!results[n].has);
      });
      cand.forEach(function(c, k){ if (!(known[k] && known[k].ok && known[k].has)) noCover[c.dir] = true; });
      /* m4a in duplicate albums: codec and resolution from the file, MPD's format is not reliable there */
      var m4aDirs = {};
      var dups = duplicates.find(songs, libcheck.artistKey);
      dups.forEach(function(g){
        g.versions.forEach(function(v){ if (v.ext === 'm4a' || v.ext === 'mp4') v.dirs.forEach(function(d){ m4aDirs[d] = 1; }); });
      });
      var dupDirs = {}, dupFiles = {};
      dups.forEach(function(g){ g.versions.forEach(function(v){ v.dirs.forEach(function(d){ dupDirs[d] = 1; }); }); });
      return libcheck.dupTrackSongsAsync(songs, function(dupSongs, ctx){   /* duplicate tracks: the same for their files */
        dupSongs.forEach(function(s){
          dupFiles[s.file] = 1;
          if (/\.(m4a|mp4)$/i.test(s.file)) m4aDirs[path.dirname(s.file)] = 1;
        });
        extra.ctx = ctx;                                 /* grouping and duplicate groups: analyze does not build them again */
        m4aprobe.fixFormats(songs, m4aDirs, MUSIC_ROOT, function(){
          fileSizes(songs.filter(function(s){
            return (dupDirs[path.dirname(s.file)] || dupFiles[s.file]) && !/\.(flac|wav|aiff?|ape|wv|dsf|dff)$/i.test(s.file);
          }), finish);
        });
      });
    }
    var part = jobs.slice(i, i + PY_BATCH);
    i += part.length;
    runPyMany(part, function(r){ results = results.concat(r); checkRun.done = cand.length - jobs.length + i; step(); });
  })();
  function finish() {
    /* in portions (libcheck SLICE_MS): the service keeps answering covers, lyrics and history meanwhile */
    extra.hrOf = function(s){ return audioStore.hrFor(s.artist, s.title, s.format, s.file); };   /* real quality (hiresauth.js) */
    extra.cdOf = function(dir, discs){ return cdCheck.state(dir, discs); };          /* checked against CD (cdcheck.js) */
    libcheck.analyze(songs, function(d){ return !noCover[d]; },
      function(s){ return audioStore.get(s.artist, s.title, s.album); }, extra, saved);
  }
  function saved(res) { hiddenKeys(songs, res, cache, function(){ stored(res); }); }
  function stored(res) {
    res.reread = cache.misses; res.cached = cache.hits;  /* how much the cache saved */
    try { cache.save(writeAtomic); } catch (e) { console.error('check-files.json: ' + e.message); }
    res.releaseDate = releasedates.diffs(albums.fromSongs(songs), songs,
      function(d){ var r = releaseDates.by[d]; return (r && r.d) || ''; }, albums.albumDir);   /* Date tag vs. MusicBrainz */
    res.at = Date.now();
    res.seconds = Math.round((res.at - checkRun.started) / 1000);
    try { writeCheck(res); } catch (e) { checkError = 'cannot save result: ' + e.message; }
    checkRun = null;
    integrity.feed(songs);                               /* damaged files: decoded in the background, changed ones only */
  }
}

/* background decoding (damaged files, HDCD) waits while MPD plays (lowprio.whenIdle): next to playback it caused dropouts
   on an old Mac; an unreachable MPD does not hold it up */
function bgHold(cb) { libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT, timeout: 5000}, 'status', function(e, st){ cb(!e && !!st && st.state === 'play'); }); }
/* ---------- Damaged files (integrity.js): flac -t / ffmpeg over every file, low priority, after each check ---------- */
var integrity = new (require('./integrity.js').Integrity)({
  root: MUSIC_ROOT, file: path.join(DATA_DIR, 'integrity.json'), write: writeAtomic,
  pauseMs: function(){ return playerIsMpd() ? 0 : 500; },  /* Volumio (Raspberry Pi): a breath between two files */
  hold: bgHold                                             /* not while music plays */
});
/* a round cut short by a restart goes on a few minutes after the start, with MPD's song list of then */
setTimeout(function(){
  integrity.resume(function(cb){ libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT}, function(err, songs){ cb(err, songs); }); });
}, 3 * 60000).unref();
/* which programs are there: known soon after the start, so the check shows hints and the repair button before a round */
setTimeout(function(){ if (!integrity.have) integrity.probe(function(){}); }, 20000).unref();
/* POST /integrityfix {dir, backup, token}: the damaged MP3 files of an album listed under "Damaged files" through mp3val
   (backup: mp3val keeps "<file>.bak"), each decoded again afterwards; one album at a time, MPD reads the folder again.
   GET /integrityfix?dir=… -> {ok, state: {status: running | done, done, total, results: [{uri, ok, fixed, r, e, error}]}} */
var integFix = {};                                       /* dir -> state; the last finished one per folder stays until the next */
var integFixBusy = null;
function doIntegrityFix(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  var dir = String(body.dir || '');
  var it = integrity.report().list.filter(function(a){ return a.dir === dir; })[0];
  var files = it ? it.files.filter(function(f){ return /\.mp3$/i.test(f.uri); }).map(function(f){ return f.uri; }) : [];
  if (!files.length) return cb(200, {ok: false, error: 'not listed by the check'});
  if (integFixBusy) return cb(200, {ok: false, error: integFixBusy === dir ? 'running' : 'busy'});
  var st = integFix[dir] = {status: 'running', done: 0, total: files.length, results: []};
  integFixBusy = dir;
  cb(200, {ok: true, state: st});
  var i = 0;
  (function next() {
    if (i >= files.length) {
      st.status = 'done'; integFixBusy = null;
      return mpdUpdate(files, function(){});           /* new length and frames: MPD reads the files again */
    }
    var uri = files[i++], full = path.join(MUSIC_ROOT, uri);
    /* Windows: the file MPD plays is locked, MPD lets go of it meanwhile (as for tag writes) */
    winrelease.around({on: process.platform === 'win32', root: MUSIC_ROOT, mpd: function(cmds, done){ mpdPlayer.mpd(cmds, done); }},
      {op: 'write', path: full}, function(done){ integrity.repair(uri, body.backup !== false, done); },
      function(r){ st.results.push(r); st.done = i; next(); });
  })();
}
function doIntegrityFixGet(query, cb) { cb(200, {ok: true, state: integFix[String(query.dir || '')] || null}); }
/* the report for GET /check, with the system for the install hint when flac or ffmpeg is missing */
function integrityReport() {
  var r = integrity.report();
  r.os = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : playerIsMpd() ? 'linux' : 'volumio';
  return r;
}

/* GET /genres?dir=… -> main category and substyles of an album from the audio analysis (as of the last check);
   without dir all albums. The substyles are only stored here; the check writes only the main category into the files. */
function doGenres(query, cb) {
  var last = readCheck();
  var all = (last && last.genreStyles) || {};
  if (query.dir !== undefined) return cb(200, {ok: true, album: all[String(query.dir)] || null});
  cb(200, {ok: true, albums: all, at: last ? last.at : null});
}

/* ?have=<at>: caller already has the result of this state -> progress only, result: 'same' (saves MBs per request) */
/* ?fix=<stamp>: caller already has the suggestion lists of this state (MusicBrainz lookups, kept entries) -> fix: 'same';
   while a check runs the page asks every 2 s, and the lists carry all file names */
function doCheckGet(query, cb) {
  var last = readCheck();
  var same = last && query && query.have && String(last.at) === String(query.have);
  var ok = genreOkLoad(), st = artistNames.status();
  var stamp = [last ? last.at : 0, releaseDates.fetched, st.fetched, genreOkRev].join(':');
  var ys = releaseDates.progress();
  ys.busy = mbgate.shared.congested();                 /* MusicBrainz answered 503 within the last minute */
  var o = {ok: true, running: checkRun, error: checkError, result: same ? 'same' : last, artistStatus: st, yearStatus: ys, fixStamp: stamp,
           integrity: integrityReport()};
  if (same && query.fix && String(query.fix) === stamp) o.fix = 'same';
  else {
    o.genreOk = ok;
    o.artistFix = artistnames.fixes(last && last.names, function(n){ return artistNames.suggest(n); },
      function(n, to){ return ok['artist|' + n] === to; });   /* ignored: genre-ok.json "artist|<name>" = suggestion */
    o.yearFix = yearFix(last); o.nameFix = nameFix(last);
  }
  cb(200, o);
}

/* year not the same in all tracks, or Date tag differs from MusicBrainz: one entry per album with the years found
   ({name, count}), the MusicBrainz date (looked up in the background, see releaseDates.extra) and the suggestion:
   MusicBrainz date, else the most common year (src 'mb' | 'most') */
function yearFix(last) {
  if (!last) return [];
  var out = [], at = {};
  function mbOf(d) { var r = releaseDates.by[d]; return (r && r.d) || ''; }
  /* found | none (looked up, MusicBrainz knows no date) | wait (not looked up yet) | skip (never asked: no album name,
     no artist or a compilation, see releaseDates.next) */
  function mbState(it, mb) {
    if (mb) return 'found';
    if (!it.name || !it.artist || it.artist === 'Verschiedene') return 'skip';
    return releaseDates.lookedUp(it.dir) ? 'none' : 'wait';
  }
  (last.yearMixed || []).forEach(function(it){
    var mb = mbOf(it.dir);
    at[it.dir] = out.length;
    out.push({dir: it.dir, name: it.name, artist: it.artist, count: it.count, years: it.years, mb: mb, missing: !!it.missing,
              mbState: mbState(it, mb), suggest: mb || it.most, src: mb ? 'mb' : 'most', files: it.files});
  });
  (last.releaseDate || []).forEach(function(it){
    if (at.hasOwnProperty(it.dir)) return;
    var mb = mbOf(it.dir) || it.mb;
    out.push({dir: it.dir, name: it.name, artist: it.artist, count: it.count, years: [{name: it.tag, count: it.count}], mb: mb,
              suggest: mb, src: 'mb', files: it.files});
  });
  return out.filter(function(it){ return it.suggest || it.missing; })   /* no year at all: listed even without a suggestion (pen) */
    .sort(function(a, b){ return String(a.artist).localeCompare(b.artist) || String(a.name).localeCompare(b.name); });
}
/* album name not the same in all tracks: suggestion is the MusicBrainz spelling, else the most common name without a disc
   addition; files carry disc where the addition names one and the disc tag is empty */
function nameFix(last) {
  return ((last && last.albumName) || []).map(function(it){
    var r = releaseDates.by[it.dir], t = (r && r.t) || '';
    return {dir: it.dir, name: it.name, artist: it.artist, count: it.count, names: it.names,
            suggest: t || it.bare, src: t ? 'mb' : 'most', files: it.files};
  });
}
/* albums of the check that MusicBrainz is asked about even with a full Date tag (year or album name mixed). Asked at every
   lookup step: kept as a small list per state of check.json, so the big result need not stay in memory */
var releaseExtraList = [], releaseExtraStamp = null;
function releaseExtra() {
  var stamp = checkFileStamp();
  if (stamp === releaseExtraStamp) return releaseExtraList;
  var last = readCheck(), out = [];
  releaseExtraStamp = stamp; releaseExtraList = out;
  if (!last) return out;
  (last.yearMixed || []).forEach(function(it){
    var ys = (it.years || []).map(function(y){ return +y.name; }).filter(Boolean);
    out.push({dir: it.dir, al: it.name, ar: it.artist, y: ys.length ? Math.max.apply(null, ys) : 0});
  });
  (last.albumName || []).forEach(function(it){ out.push({dir: it.dir, al: it.bare, ar: it.artist}); });
  return out;
}

/* Genre contradicts the audio analysis, but is right: POST /genreok {dir, tag, ok} remembers it for good (genre-ok.json,
   {dir: tag}); it counts only as long as the album still has this tag. ok false takes it back. */
var GENRE_OK_FILE = path.join(DATA_DIR, 'genre-ok.json'), genreOk = null, genreOkRev = 0;
var GENRE_OK_MAX = 20000;
function genreOkLoad() {
  if (!genreOk) { try { genreOk = JSON.parse(fs.readFileSync(GENRE_OK_FILE, 'utf8')); } catch (e) { genreOk = {}; } }
  if (!genreOk || typeof genreOk !== 'object' || Array.isArray(genreOk)) genreOk = {};
  return genreOk;
}
/* Patterns of "Split by pattern" that were saved with (bulk editor): GET /patterns -> {ok, patterns: [newest first]};
   POST /patterns {pattern} puts it first (patterns.json, at most PATTERNS_MAX) */
var PATTERNS_FILE = path.join(DATA_DIR, 'patterns.json'), PATTERNS_MAX = 20;
function patternsLoad() {
  try { var l = JSON.parse(fs.readFileSync(PATTERNS_FILE, 'utf8')); return Array.isArray(l) ? l.filter(function(x){ return typeof x === 'string'; }) : []; }
  catch (e) { return []; }
}
function doPatterns(body, cb) {
  var pat = body && typeof body.pattern === 'string' ? body.pattern.trim() : '';
  if (!pat || pat.length > 300 || !/%[a-zA-Z]+%/.test(pat)) return cb(400, {ok: false, error: 'pattern missing'});
  var list = [pat].concat(patternsLoad().filter(function(x){ return x !== pat; })).slice(0, PATTERNS_MAX);
  try { writeAtomic(PATTERNS_FILE, JSON.stringify(list)); }
  catch (e) { return cb(500, {ok: false, error: e.message}); }
  cb(200, {ok: true, patterns: list});
}

function doGenreOk(body, cb) {
  var dir = body && body.dir, tag = body && body.tag;
  if (typeof dir !== 'string' || !dir || dir.length > 1000 || typeof tag !== 'string' || tag.length > 300) return cb(400, {ok: false, error: 'dir or tag missing'});
  var m = genreOkLoad();
  if (body.ok) {
    if (!Object.prototype.hasOwnProperty.call(m, dir) && Object.keys(m).length >= GENRE_OK_MAX) return cb(400, {ok: false, error: 'too many'});
    m[dir] = tag;
  } else delete m[dir];
  genreOkRev++;
  try { writeAtomic(GENRE_OK_FILE, JSON.stringify(m)); }
  catch (e) { return cb(500, {ok: false, error: e.message}); }
  cb(200, {ok: true});
}

/* POST /checkdone {key}: remember an entry as handled (stays greyed out) until the next check.
   Stored in check-done.json with the time of the check; a new check makes the marks obsolete. */
function doCheckDone(body, cb) {
  var key = body && body.key;
  if (typeof key !== 'string' || !key || key.length > 1000) return cb(400, {ok: false, error: 'key missing'});
  var last = readCheck();
  if (!last) return cb(200, {ok: false, error: 'not checked yet'});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  if (!markDone(last, [key])) return cb(500, {ok: false, error: 'cannot save'});
  cb(200, {ok: true});
}

/* POST /dupmove {dirs, token}: move an album aside (a version of a duplicate album as listed by the last check, or any
   album folder of the library, from the album editor) into the folder "Xplorio Trash" on the same drive (duplicates.js); MPD forgets it with the next scan. Nothing is deleted:
   moving it back restores it. Password only if one is set (adminpass.js), like restarting the player. */
var duplicates = require('./duplicates.js');
var drives = require('./drives.js');                    /* which folders are drives: USB/<x>, or USB as one on the Mac */
drives.setup(MUSIC_ROOT, function(){ return onLocal(); });
var m4aprobe = require('./m4aprobe.js');
var dsdprobe = require('./dsdprobe.js');
var mqaprobe = require('./mqaprobe.js');
/* HDCD (hdcdprobe.js): one track per CD-format folder through ffmpeg's hdcd filter, in the background after each album
   list; new results rebuild the album list (badge in versions and lists), GET /hdcd answers for the playing track */
var hdcdScan = new (require('./hdcdprobe.js').HdcdScan)({
  root: MUSIC_ROOT, file: path.join(DATA_DIR, 'hdcd.json'), write: writeAtomic,
  pauseMs: function(){ return playerIsMpd() ? 0 : 2000; },            /* Volumio (Raspberry Pi): a breath between two files */
  hold: bgHold,                                                        /* not while music plays */
  onChange: function(){ albumChecked = 0; albumsEnsure(null, true); if (typeof hdcdSwitchOn === 'function') hdcdSwitchOn(); }
});
/* after a start (update, new MPD, restart of the Mac) the album list is often unchanged and not built again, so the
   probe gets MPD's song list itself a few minutes later: folders not probed yet (a round cut short) go on */
setTimeout(function(){
  if (hdcdScan.run) return;
  libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT}, function(err, songs){ if (!err && songs && songs.length && !hdcdScan.run) hdcdScan.feed(songs); });
}, 3 * 60000).unref();
var trash = require('./trash.js');
/* journal of what went into "Xplorio Trash" (trash.js): from where, when, why; for the Papierkorb view */
var TRASH_FILE = path.join(DATA_DIR, 'trash.json');
function trashJournal() { try { var j = JSON.parse(fs.readFileSync(TRASH_FILE, 'utf8')); return Array.isArray(j) ? j : []; } catch (e) { return []; } }
function trashJournalSave(j) { trashLast = null; try { mkdirs(DATA_DIR); writeAtomic(TRASH_FILE, JSON.stringify(j)); } catch (e) { console.error('cannot write ' + TRASH_FILE + ': ' + e.message); } }
function trashNote(moved, reasonOf) {
  var at = Date.now();
  trashJournalSave(trash.journalAdd(trashJournal(), moved.map(function(m){ return {to: m.to, from: m.from, at: at, reason: reasonOf(m.from)}; }), MUSIC_ROOT));
}
function dupFolder(rel) {
  var p = libPath(rel, drives.driveParts(String(rel).split('/'), MUSIC_ROOT) + 1, true);
  if (!p || p.missing) return null;
  try { if (!fs.statSync(p.full).isDirectory()) return null; } catch (e) { return null; }
  return p.full;
}
/* .mpdignore in the drive folder names the duplicates folder, so a later scan of the drive (or of the whole library) leaves it
   out. true if the file was written now */
function dupIgnore(drive) {
  var f = path.join(MUSIC_ROOT, drive, '.mpdignore'), text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) { /* none yet */ }
  var neu = duplicates.ignoreLine(text);
  if (neu === null) return false;
  try { writeAtomic(f, neu); ignoredCache = null; return true; }
  catch (e) { console.error('cannot write ' + f + ': ' + e.message); return false; }
}
/* .mpdignore in the drive folder gets "._*" (mpdignore.MAC_LINE): MPD leaves the Mac's AppleDouble files out. true if written now */
function macIgnore(drive) {
  var dir = path.join(MUSIC_ROOT, drive), f = path.join(dir, '.mpdignore'), text = '';
  try { if (!fs.statSync(dir).isDirectory()) return false; } catch (e) { return false; }
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) { /* none yet */ }
  var neu = mpdignore.macLine(text);
  if (neu === null) return false;
  try { writeAtomic(f, neu); ignoredCache = null; return true; }
  catch (e) { console.error('cannot write ' + f + ': ' + e.message); return false; }
}
/* at the start: the folder of earlier versions (".duplicates", hidden on the Mac, then "Xplorio Duplicates") gets its
   current name ("Xplorio Trash"), and every such folder its .mpdignore line. MPD forgets the old path when exactly it is updated.
   On a place that is one drive (Mac, drives.js) the trash folders of its folders are gathered into the one of the drive */
function dupMigrate() {
  function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
  var forget = [], macNew = [];
  drives.reset();
  try {
    var g = trash.gatherWhole(MUSIC_ROOT);
    g.errors.forEach(function(e){ console.error('trash not gathered: ' + e); });
    if (g.moves.length) {
      trashJournalSave(trash.journalMove(trashJournal(), g.moves));   /* its .mpdignore line: below, like every trash folder */
      console.log('trash folders gathered: ' + g.moves.map(function(m){ return m.from + ' -> ' + m.to; }).join(', '));
    }
  } catch (e) { console.error('trash not gathered: ' + e.message); }
  drives.all(MUSIC_ROOT).forEach(function(d){
    var neu = path.join(MUSIC_ROOT, d, duplicates.TRASH);
    duplicates.OLD_TRASHES.forEach(function(name){
      var old = path.join(MUSIC_ROOT, d, name);
      if (!isDir(old)) return;
      if (isDir(neu)) return console.error('both ' + old + ' and ' + neu + ' exist: ' + old + ' left as it is');
      try { fs.renameSync(old, neu); forget.push(d + '/' + name); }
      catch (e) { console.error('cannot rename ' + old + ': ' + e.message); }
    });
    if (isDir(neu) && dupIgnore(d)) forget.push(d + '/' + duplicates.TRASH);
    if (macIgnore(d)) macNew.push(d);
  });
  if (!macNew.length) { if (forget.length) mpdForget(forget, function(){}); return; }
  /* "._*" new in a drive folder: MPD drops the files it already knows only when it reads that folder again (the whole drive,
     MPD only compares dates there). Only for drives where MPD knows such files */
  console.log('.mpdignore: "._*" added in ' + macNew.join(', '));
  mpcList(['-f', '%file%', 'search', 'filename', '/._'], {timeout: 60000, maxBuffer: 32 * 1024 * 1024}, function(e, out){
    if (!e) String(out).split('\n').forEach(function(f){
      if (!mpdignore.isMacJunk(f)) return;
      var d = duplicates.driveOf(path.dirname(f));
      if (macNew.indexOf(d) >= 0 && forget.indexOf(d) < 0) forget.push(d);
    });
    if (forget.length) mpdForget(forget, function(){});
  });
}
function doDupMove(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  var dirs = Array.isArray(body.dirs) ? body.dirs.map(String) : [];
  if (!dirs.length || dirs.length > 50) return cb(400, {ok: false, error: 'dirs missing'});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  var last = readCheck(), listed = {};
  if (last && last.duplicates) last.duplicates.forEach(function(g){ g.versions.forEach(function(v){ v.dirs.forEach(function(d){ listed[d] = 1; }); }); });
  albumsEnsure(function(list){
    var known = {};                                      /* album folders of the library (album editor), disc folders included */
    (list || []).forEach(function(a){ known[a.dir] = 1; });
    var bad = dirs.filter(function(d){ return !(listed[d] || known[d] || known[albums.albumDir(d + '/x')]) || !dupFolder(d); });
    if (bad.length) return cb(200, {ok: false, error: list ? 'not an album folder: ' + bad[0] : 'album list not ready yet'});
    var moved = [];
    for (var i = 0; i < dirs.length; i++) {
      var to = duplicates.trashPath(dirs[i]), n = 2;
      while (fs.existsSync(path.join(MUSIC_ROOT, to))) to = duplicates.trashPath(dirs[i]) + ' (' + (n++) + ')';
      try {
        mkdirs(path.dirname(path.join(MUSIC_ROOT, to)));
        fs.renameSync(path.join(MUSIC_ROOT, dirs[i]), path.join(MUSIC_ROOT, to));
      } catch (e) {
        if (moved.length) mpdForget(moved.map(function(m){ return m.from; }), function(){});
        return cb(200, {ok: false, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'no write permission: /mnt/' + dirs[i] : e.message, moved: moved});
      }
      moved.push({from: dirs[i], to: to});
      dupIgnore(duplicates.driveOf(dirs[i]));
      if (last && listed[dirs[i]]) markDone(last, ['duplicates|' + dirs[i]]);
    }
    mpdForget(dirs, function(){});                        /* only these folders: MPD drops them */
    trashNote(moved, function(d){ return listed[d] ? 'dupAlbum' : 'albumEditor'; });
    cb(200, {ok: true, moved: moved});
  });
}

/* GET /tracknums?d=["USB/S/Album", …]: track number tags of the files in these folders (MPD database), for the album view,
   which otherwise only has the position in the list -> {ok, tracks: {file: [track, disc]}} (disc only if tagged). At most 10 folders */
function doTrackNums(query, cb) {
  var dirs;
  try { dirs = JSON.parse(String(query.d || '[]')); } catch (e) { return cb(400, {ok: false, error: 'invalid d'}); }
  if (!Array.isArray(dirs) || !dirs.length || dirs.length > 10) return cb(400, {ok: false, error: 'invalid d'});
  dirs = dirs.map(String);
  if (dirs.some(function(d){ return !d || d.charAt(0) === '/' || d.indexOf('\0') >= 0 || d.split('/').indexOf('..') >= 0; })) return cb(400, {ok: false, error: 'invalid d'});
  libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT, roots: dirs, timeout: 20000}, function(err, songs){
    if (err) return cb(200, {ok: false, error: err.message});
    var out = {};
    songs.forEach(function(s){ if (s.track) out[s.file] = s.disc ? [s.track, s.disc] : [s.track]; });
    cb(200, {ok: true, tracks: out});
  });
}

/* POST /filemove {files, token}: move single tracks aside, only files the last check listed as duplicate tracks
   (dupTracks) or as the worse tracks of an album of mixed quality (mixedQuality), into "Xplorio Trash" on the same drive with the rest of the path (like /dupmove for folders) */
function dupFile(rel) {
  var p = libPath(rel, drives.driveParts(String(rel).split('/'), MUSIC_ROOT) + 1, true);
  if (!p || p.missing) return null;
  try { if (!fs.statSync(p.full).isFile()) return null; } catch (e) { return null; }
  return p.full;
}
/* ---------- Check against CD (library check "Real quality", cdcheck.js): AccurateRip for albums suspected to come from MP3/AAC ---------- */
/* POST /cdcheck {dir}: starts the check of an album listed by the last library check (with its discs, hiresauth.cdDiscs);
   GET /cdcheck?dir=…: {ok, state: {status: queued|running|match|partial|nomatch|notfound|notcd|error, done, total, matched, conf}} */
var cdcheck = require('./cdcheck.js');
var cdCheck = new cdcheck.CdCheck({
  root: MUSIC_ROOT, file: path.join(DATA_DIR, 'cdcheck.json'),
  ffmpeg: cdcheck.findFfmpeg(process.env.FFMPEG, function(f){ try { return fs.statSync(f).isFile(); } catch (e) { return false; } }),
  get: function(u, cb){
    var done = false;
    function end(e, st, buf) { if (!done) { done = true; cb(e, st, buf); } }
    var rq = http.get(u, {headers: {'User-Agent': 'Xplorio'}}, function(r){
      var parts = [], n = 0;
      r.on('data', function(d){ n += d.length; if (n < 1048576) parts.push(d); });
      r.on('end', function(){ end(null, r.statusCode, Buffer.concat(parts)); });
      r.on('error', end);
    });
    rq.setTimeout(20000, function(){ rq.abort(); end(new Error('timeout')); });
    rq.on('error', end);
  }
});
function cdListed(dir) {
  var last = readCheck();
  return ((last && last.hiresAuth) || []).filter(function(a){ return a.dir === dir && a.cd; })[0] || null;
}
function doCdCheck(body, cb) {
  var a = cdListed(String(body.dir || ''));
  if (!a) return cb(200, {ok: false, error: 'not listed by the check'});
  cb(200, {ok: true, state: cdCheck.state(a.dir, a.cd) || cdCheck.start(a.dir, a.cd)});
}
function doCdCheckGet(query, cb) {
  var a = cdListed(String(query.dir || ''));
  if (!a) return cb(200, {ok: false, error: 'not listed by the check'});
  var st = cdCheck.state(a.dir, a.cd);
  if (!st && cdCheck.last && cdCheck.last.dir === a.dir) st = cdCheck.last.res;      /* failed the last time (not kept) */
  cb(200, {ok: true, state: st});
}

function doFileMove(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  var files = Array.isArray(body.files) ? body.files.map(String) : [];
  if (!files.length || files.length > 50) return cb(400, {ok: false, error: 'files missing'});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  var last = readCheck(), listed = {};
  if (!last || !last.dupTracks) return cb(200, {ok: false, error: 'not checked yet'});
  last.dupTracks.forEach(function(a){ a.groups.forEach(function(g){ g.files.forEach(function(f){ listed[f.uri] = 'dupTrack'; }); }); });
  (last.mixedQuality || []).forEach(function(a){ a.worse.forEach(function(f){ listed[f.uri] = listed[f.uri] || 'mixedQuality'; }); });   /* lossy tracks next to lossless ones */
  (last.hiresAuth || []).forEach(function(a){ (a.bad || []).forEach(function(f){ listed[f.uri] = listed[f.uri] || 'hiresAuth'; }); });   /* not the quality the file claims */
  var bad = files.filter(function(f){ return !listed[f] || !dupFile(f); });
  if (bad.length) return cb(200, {ok: false, error: 'not listed by the check: ' + bad[0]});
  var moved = [];
  for (var i = 0; i < files.length; i++) {
    var to = duplicates.trashPath(files[i]), n = 2, ext = path.extname(to);
    while (fs.existsSync(path.join(MUSIC_ROOT, to))) to = duplicates.trashPath(files[i]).slice(0, -ext.length || undefined) + ' (' + (n++) + ')' + ext;
    try {
      mkdirs(path.dirname(path.join(MUSIC_ROOT, to)));
      fs.renameSync(path.join(MUSIC_ROOT, files[i]), path.join(MUSIC_ROOT, to));
    } catch (e) {
      if (moved.length) mpdForget(moved.map(function(m){ return path.dirname(m.from); }), function(){});
      return cb(200, {ok: false, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'no write permission: /mnt/' + files[i] : e.message, moved: moved});
    }
    moved.push({from: files[i], to: to});
    dupIgnore(duplicates.driveOf(files[i]));
    markDone(last, ['dupTracks|' + files[i], 'mixedQuality|' + files[i], 'hiresAuth|' + files[i]]);
  }
  mpdForget(moved.map(function(m){ return path.dirname(m.from); }).filter(function(d, i, all){ return all.indexOf(d) === i; }), function(){});   /* their folders: MPD drops the files */
  trashNote(moved, function(f){ return listed[f]; });
  cb(200, {ok: true, moved: moved});
}

/* ---------- Papierkorb: what is in "Xplorio Trash" on the drives (trash.js) ---------- */
/* GET /trash -> {ok, drives: [{drive, bytes, entries: [{path, kind, from, at, reason, bytes, files}]}], bytes, count} */
/* in its own process (trash-worker.js): measuring large trash folders on slow drives held up every other request.
   Requests at the same time share one run; a result counts for a few seconds */
var trashRun = null, trashLast = null, TRASH_FRESH_MS = 5000;
function doTrashGet(cb) {
  if (trashLast && Date.now() - trashLast.at < TRASH_FRESH_MS) return cb(200, trashLast.r);
  if (trashRun) return trashRun.push(cb);
  trashRun = [cb];
  var done = false, child;
  function finish(r) {
    if (done) return; done = true;
    var waiting = trashRun; trashRun = null;
    if (r.ok) trashLast = {at: Date.now(), r: r};
    waiting.forEach(function(f){ f(200, r); });
  }
  try { child = cp.fork(path.join(__dirname, 'trash-worker.js'), [], {silent: true}); }
  catch (e) { return finish({ok: false, error: e.message}); }
  var timer = setTimeout(function(){ try { child.kill(); } catch (e) { /* gone */ } finish({ok: false, error: 'timeout'}); }, 120000);
  child.on('message', function(r){ clearTimeout(timer); finish(r || {ok: false, error: 'empty'}); });
  child.on('error', function(e){ clearTimeout(timer); finish({ok: false, error: e.message}); });
  child.on('exit', function(){ clearTimeout(timer); finish({ok: false, error: 'worker ended'}); });
  child.send({root: MUSIC_ROOT, journal: trashJournal(), mac: onLocal()});
}
/* GET /trashfiles?p=<entry>: the files of a folder entry, to put back or delete one by one */
function doTrashFiles(query, cb) {
  var r;
  try { r = trash.files(MUSIC_ROOT, String(query.p || '')); }
  catch (e) { return cb(200, {ok: false, error: e.message}); }
  if (!r.ok) return cb(200, r);
  /* track number and title from the tags (the trash is not in MPD's database); without them the list still comes */
  var audio = r.files.filter(function(f){ return /\.(flac|mp3|m4a|ogg|opus|wav|aiff?|dsf|wv|ape)$/i.test(f.name); }).slice(0, 200);
  if (!audio.length) return cb(200, r);
  runPyMany(audio.map(function(f){ return {op: 'read', path: path.join(MUSIC_ROOT, f.path)}; }), function(res){
    res.forEach(function(x, i){
      if (!x || !x.ok || !x.tags) return;
      var m = /^\s*(\d+)/.exec(x.tags.track || '');
      if (m) audio[i].track = +m[1];
      if (x.tags.title) audio[i].title = String(x.tags.title);
    });
    cb(200, r);
  });
}
/* POST /trashrestore {path, token}: back to the old place (never overwrites); MPD reads exactly that folder again */
function doTrashRestore(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  var rel = String(body.path || ''), j = trashJournal();
  var r;
  try { r = trash.restore(MUSIC_ROOT, rel, trash.originOf(j, rel)); }   /* also a single file of a folder entry */
  catch (e) { return cb(200, {ok: false, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'no write permission: /mnt/' + rel : e.message}); }
  if (!r.ok) return cb(200, r);
  trashJournalSave(j.filter(function(x){ return x.to !== rel; }));
  var isFile = false;
  try { isFile = !fs.statSync(path.join(MUSIC_ROOT, r.to)).isDirectory(); } catch (e) { /* gone again */ }
  mpdForget([isFile ? path.dirname(r.to) : r.to], function(){});
  cb(200, r);
}
/* POST /trashdelete {path | drive, token}: delete one entry, or everything in the trash of a drive, for good */
function doTrashDelete(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  var r;
  try { r = body.drive ? trash.empty(MUSIC_ROOT, String(body.drive)) : trash.remove(MUSIC_ROOT, String(body.path || '')); }
  catch (e) { return cb(200, {ok: false, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'no write permission' : e.message}); }
  if (r.ok) trashJournalSave(trash.journalAdd(trashJournal(), [], MUSIC_ROOT));   /* entries of deleted things drop out */
  cb(200, r);
}

/* ---------- Dateimanager: file management (fileops.js, menu "Dateimanager", web/js/files.js) ---------- */
/* Only with the password (System page, adminpass.js): without one set, nothing works, not even the listing.
   POST /files {op, token, …}:
     list {path}              -> the drives (path '') or the folders and files of a folder; audio files with album (al) and
                                 album artist (aa) from MPD's database, if MPD knows them
     image {path}             -> {mime, data}: an image (jpg, png, gif, webp, bmp) as base64, for the preview
     mkdir {dest, name}, rename {path, name}, rmdir {path}, trash {items}: right away
     copy / move {items, dest} -> runs as a job in the background (one at a time)
     job                      -> {ok, job}: the running or last job; cancel: stop it after the current file
     hide / unhide {items}    -> hide from the library or show again: Xplorio's line in the .mpdignore of their folder
                                 (mpdignore.js), then MPD reads that folder (hide) or the entry (unhide) again
     ignored {fresh}          -> {files: [{dir, lines: [{pattern, trash}]}], partial}: every .mpdignore below the drives
                                 (overview "Ausgeblendet"), kept IGNORED_TTL unless changed here
     unignore {dir, pattern}  -> that line removed from the .mpdignore in dir, MPD reads dir again */
var fileops = require('./fileops.js');
var mpdignore = require('./mpdignore.js');
var IGNORED_TTL = 10 * 60000;
var ignoredCache = null;
var filesJob = null, filesJobSeq = 0;
function filesErr(e, rel) {
  if (e && (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EROFS')) return 'no write permission: /mnt/' + rel;
  return (e && e.message) || String(e);
}
function filesJobView() {
  if (!filesJob) return null;
  var j = filesJob;
  return {id: j.id, op: j.op, state: j.state, dest: j.dest, n: j.steps.length, files: j.r.files, filesDone: j.r.filesDone,
          bytes: j.r.bytes, bytesDone: j.r.bytesDone, current: j.r.current, done: j.r.done, errors: j.r.errors, skipped: j.skipped,
          started: j.started, ended: j.ended || 0};
}
/* after moving: Xplorio's own data follows the new paths (ratings, NoMix, "keep" marks of the check, history) */
function filesRelocate(moves) {
  if (!moves.length) return;
  function rename(obj) { return fileops.moveObjectKeys(obj, moves); }
  try { ratingStore.relocate(rename); } catch (e) { console.error('ratings not moved along: ' + e.message); }
  try { nomixStore.relocate(rename); } catch (e) { console.error('nomix not moved along: ' + e.message); }
  try {
    var m = genreOkLoad();
    if (rename(m)) { genreOkRev++; writeAtomic(GENRE_OK_FILE, JSON.stringify(m)); }
  } catch (e) { console.error('genre-ok not moved along: ' + e.message); }
  try { playStore.relocate(function(u){ return fileops.movePartsKey(u, moves); }); } catch (e) { console.error('history not moved along: ' + e.message); }
}
/* MPD reads the old and the new places again (exactly these paths, see mpdForget) */
function filesScan(changes) { if (changes.length) mpdForget(fileops.scanPaths(changes), function(){}); }
function filesTrashNote(moved) {
  if (!moved.length) return;
  moved.forEach(function(m){ dupIgnore(duplicates.driveOf(m.from)); });
  trashNote(moved, function(){ return 'files'; });
}
function doFiles(body, cb) {
  if (!adminAuth.isSet()) return cb(200, {ok: false, error: 'nopw'});
  if (!adminAuth.check(body.token)) return cb(200, {ok: false, error: 'auth'});
  var op = String(body.op || ''), r;
  if (op === 'list') {
    var l = fileops.list(MUSIC_ROOT, String(body.path || ''));
    try { mpdignore.mark(MUSIC_ROOT, l); } catch (e) { console.error('.mpdignore not read: ' + e.message); }
    if (!l.ok || !l.files || !l.files.some(function(f){ return f.audio; })) return cb(200, l);
    /* album and album artist of the audio files from MPD's database (no file is opened), only this folder */
    return libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT, roots: [l.path], flat: true, timeout: 5000}, function(err, songs){
      if (!err) {
        var by = {};
        songs.forEach(function(x){ by[path.basename(x.file)] = x; });
        l.files.forEach(function(f){
          var x = f.audio && by[f.name];
          if (x) { f.al = x.album || ''; f.aa = x.albumartist || x.artist || ''; }
        });
      }
      cb(200, l);
    });
  }
  if (op === 'image') {                                   /* preview: the image as base64 (no token in a URL) */
    var im = fileops.image(MUSIC_ROOT, String(body.path || ''));
    if (!im.ok) return cb(200, im);
    return fs.readFile(im.full, function(e, buf){
      if (e) return cb(200, {ok: false, error: 'not found'});
      cb(200, {ok: true, mime: im.mime, data: buf.toString('base64')});
    });
  }
  if (op === 'job' || op === 'cancel') {
    if (op === 'cancel' && filesJob && filesJob.state === 'running') filesJob.cancel = true;
    return cb(200, {ok: true, job: filesJobView()});
  }
  if (op === 'ignored') {
    if (ignoredCache && !body.fresh && Date.now() - ignoredCache.at < IGNORED_TTL) return cb(200, ignoredCache.r);
    return mpdignore.findAll(MUSIC_ROOT, function(r){ ignoredCache = {at: Date.now(), r: r}; cb(200, r); });
  }
  if (op === 'unignore') {
    try { r = mpdignore.removeLine(MUSIC_ROOT, body.dir, body.pattern); }
    catch (e) { return cb(200, {ok: false, error: filesErr(e, body.dir)}); }
    ignoredCache = null;
    if (r.ok) mpdForget([r.dir], function(){});
    return cb(200, r);
  }
  if (op === 'hide' || op === 'unhide') {
    var hi = Array.isArray(body.items) ? body.items.map(String) : [];
    if (!hi.length || hi.length > fileops.MAX_ITEMS) return cb(400, {ok: false, error: 'items missing or too many'});
    try { r = op === 'hide' ? mpdignore.hide(MUSIC_ROOT, hi) : mpdignore.unhide(MUSIC_ROOT, hi); }
    catch (e) { return cb(200, {ok: false, error: filesErr(e, path.dirname(hi[0]))}); }
    ignoredCache = null;
    var again = op === 'hide' ? mpdignore.scanAfterHide(r.done) : mpdignore.scanAfterUnhide(r.done);
    if (again.length) mpdForget(again, function(){});
    return cb(200, r);
  }
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  if (op === 'rename') {
    if (filesJob && filesJob.state === 'running') return cb(200, {ok: false, error: 'busy'});
    try { r = fileops.rename(MUSIC_ROOT, String(body.path || ''), body.name); }
    catch (e) { return cb(200, {ok: false, error: filesErr(e, body.path)}); }
    if (r.ok) {
      filesScan([{path: r.from, dir: r.dir}, {path: r.to, dir: r.dir}]);
      filesRelocate([{from: r.from, to: r.to}]);                    /* ratings, NoMix, history follow */
    }
    return cb(200, r);
  }
  if (op === 'mkdir') {
    try { r = fileops.mkdir(MUSIC_ROOT, String(body.dest || ''), body.name); }
    catch (e) { return cb(200, {ok: false, error: filesErr(e, body.dest)}); }
    return cb(200, r);
  }
  if (op === 'rmdir') {
    try { r = fileops.rmdir(MUSIC_ROOT, String(body.path || '')); }
    catch (e) { return cb(200, {ok: false, error: filesErr(e, body.path)}); }
    if (r.ok) filesScan([{path: String(body.path), dir: true}]);
    return cb(200, r);
  }
  var items = Array.isArray(body.items) ? body.items.map(String) : [];
  if (!items.length || items.length > fileops.MAX_ITEMS) return cb(400, {ok: false, error: 'items missing or too many'});
  if (filesJob && filesJob.state === 'running') return cb(200, {ok: false, error: 'busy'});
  if (op === 'trash') {
    try { r = fileops.toTrash(MUSIC_ROOT, items); }
    catch (e) { r = {ok: false, error: filesErr(e, items[0]), moved: []}; }
    filesTrashNote(r.moved);
    filesScan(r.moved.map(function(m){ return {path: m.from, dir: m.dir}; }));
    return cb(200, r);
  }
  if (op !== 'copy' && op !== 'move') return cb(400, {ok: false, error: 'unknown op'});
  var p = fileops.plan(MUSIC_ROOT, items, String(body.dest || ''), op);
  if (!p.ok) return cb(200, p);
  var job = filesJob = {id: ++filesJobSeq, op: op, dest: String(body.dest), steps: p.steps, skipped: p.skipped, state: 'running',
                        started: Date.now(), cancel: false, r: {done: [], errors: [], files: 0, filesDone: 0, bytes: 0, bytesDone: 0, current: ''}};
  var trashed = [];
  fileops.run(MUSIC_ROOT, p.steps, op, {
    progress: function(r){ job.r = r; },
    cancelled: function(){ return job.cancel; },
    toTrash: function(rel){ var t = fileops.toTrash(MUSIC_ROOT, [rel]).moved[0]; trashed.push(t); return t; }
  }, function(r){
    job.r = r; job.ended = Date.now();
    job.state = r.cancelled ? 'cancelled' : r.errors.length ? (r.done.length ? 'partly' : 'error') : 'done';
    var changes = [];
    r.done.forEach(function(d){
      changes.push({path: d.to, dir: d.dir});
      if (op === 'move') changes.push({path: d.from, dir: d.dir});
    });
    filesTrashNote(trashed);
    filesScan(changes);
    if (op === 'move') filesRelocate(r.done.filter(function(d){ return !d.copyOnly; }).map(function(d){ return {from: d.from, to: d.to}; }));
  });
  cb(200, {ok: true, job: filesJobView()});
}

/* POST /dupfill {dir, files, token}: duplicate albums: copy the tracks the best version lacks (files: the ones ticked of
   missing in the last check, the group whose best version starts with dir; without files the sure ones) from the other versions into its folders; album, album artist, date and
   genre then come from the best version (written with an undo ID). Never overwrites a file.
   POST /dupfill {undo: batch, token}: delete these copies again, as long as they are unchanged since */
var DUPFILL_FILE = path.join(DATA_DIR, 'dupfill.json');
function dupFillLoad() { try { return JSON.parse(fs.readFileSync(DUPFILL_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function dupFillSave(m) {
  var keys = Object.keys(m).sort(function(a, b){ return m[a].at - m[b].at; });
  while (keys.length > 30) delete m[keys.shift()];                       /* the last copies only */
  try { fs.writeFileSync(DUPFILL_FILE + '.neu', JSON.stringify(m)); fs.renameSync(DUPFILL_FILE + '.neu', DUPFILL_FILE); } catch (e) { /* undo not possible */ }
}
function copyFile(from, to, cb) {
  var tmp = path.join(path.dirname(to), '.xplorio-copy-' + process.pid + '-' + path.basename(to)), done = false;
  function end(e) {
    if (done) return; done = true;
    if (e) { try { fs.unlinkSync(tmp); } catch (x) { /* none */ } return cb(e); }
    try { if (fs.existsSync(to)) throw new Error('exists'); fs.renameSync(tmp, to); } catch (x) { try { fs.unlinkSync(tmp); } catch (y) { /* none */ } return cb(x); }
    cb(null);
  }
  var rd = fs.createReadStream(from), wr = fs.createWriteStream(tmp, {flags: 'wx'});
  rd.on('error', end); wr.on('error', end); wr.on('close', function(){ end(null); });
  rd.pipe(wr);
}
function doDupFill(body, cb) {
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  if (checkRun) return cb(200, {ok: false, error: 'check running'});
  if (body.undo !== undefined) return dupFillUndo(String(body.undo), cb);
  var dir = String(body.dir || ''), last = readCheck();
  var g = last && (last.duplicates || []).filter(function(x){ return x.versions[0].dirs[0] === dir && x.missing; })[0];
  if (!g) return cb(200, {ok: false, error: 'nothing to add for ' + dir});
  var pick = Array.isArray(body.files) ? body.files.map(String) : null;      /* the tracks ticked in the list */
  var todo = pick ? g.missing.filter(function(m){ return pick.indexOf(m.uri) >= 0; }) : g.missing.filter(function(m){ return m.sure !== false; });
  if (!todo.length || (pick && todo.length !== pick.length)) return cb(200, {ok: false, error: 'nothing to add for ' + dir});
  var best = g.versions[0], bestDirs = {};
  best.dirs.forEach(function(d){ bestDirs[d] = 1; });
  /* only into a folder of the best version, or a new disc folder next to them */
  var bad = todo.filter(function(m){
    if (!dupFile(m.uri)) return true;
    if (bestDirs[m.to]) return !dupFolder(m.to);
    var nb = path.basename(m.to);
    if (!nb || nb === '.' || nb === '..' || duplicates.isTrash(nb)) return true;
    return !dupFolder(path.dirname(m.to)) || !bestDirs[best.dirs.filter(function(d){ return path.dirname(d) === path.dirname(m.to); })[0]];
  });
  if (bad.length) return cb(200, {ok: false, error: 'not possible: ' + bad[0].uri});
  var sample = '';
  try { sample = fs.readdirSync(dupFolder(best.dirs[0])).filter(function(f){ return EXT_RE.test(f); }).sort()[0]; } catch (e) { /* no tags to take */ }
  runPyMany(sample ? [{op: 'read', path: path.join(MUSIC_ROOT, best.dirs[0], sample)}] : [], function(rs){
    var t = (rs[0] && rs[0].ok && rs[0].tags) || {}, tags = {};
    ['album', 'albumartist', 'date', 'genre'].forEach(function(k){ if (t[k]) tags[k] = t[k]; });
    var copied = [], skipped = [], made = [], i = 0;
    (function next() {
      if (i >= todo.length) return written();
      var m = todo[i++], toDir = path.join(MUSIC_ROOT, m.to), to = path.join(toDir, path.basename(m.uri));
      if (fs.existsSync(to)) { skipped.push({uri: m.uri, error: 'exists'}); return next(); }
      if (!fs.existsSync(toDir)) { try { mkdirs(toDir); made.push(m.to); } catch (e) { skipped.push({uri: m.uri, error: e.message}); return next(); } }
      copyFile(path.join(MUSIC_ROOT, m.uri), to, function(e){
        if (e) skipped.push({uri: m.uri, error: e.code === 'EACCES' || e.code === 'EPERM' ? 'no write permission: /mnt/' + m.to : e.message});
        else copied.push(m.to + '/' + path.basename(m.uri));
        next();
      });
    })();
    function written() {
      var batch = newBatch(), items = copied.filter(function(f){ return EXT_RE.test(f); }).map(function(f){ return {uri: f, tags: tags}; });
      function finish() {
        var m = dupFillLoad();
        m[batch] = {at: Date.now(), dirs: made, files: copied.map(function(f){
          try { var st = fs.statSync(path.join(MUSIC_ROOT, f)); return {f: f, size: st.size, mtime: st.mtime.getTime()}; } catch (e) { return {f: f}; }
        })};
        if (copied.length) dupFillSave(m);
        if (copied.length) {
          markDone(last, ['dupfill|' + dir]);
          mpdForget(copied.map(function(f){ return path.dirname(f); }).filter(function(d, k, all){ return all.indexOf(d) === k; }), function(){});   /* exactly these folders */
        }
        cb(200, {ok: true, batch: copied.length ? batch : null, copied: copied, skipped: skipped});
      }
      if (!items.length || !Object.keys(tags).length) return finish();
      writeItems(items, batch, false, function(st, r){
        (r && r.items || []).forEach(function(x){ if (!x.ok) skipped.push({uri: x.uri, error: 'tags: ' + x.error}); });
        finish();
      });
    }
  });
}
function dupFillUndo(batch, cb) {
  var m = dupFillLoad(), b = m[batch];
  if (!b) return cb(200, {ok: false, error: 'unknown batch'});
  var removed = [], kept = [], dirs = {};
  b.files.forEach(function(x){
    var full = path.join(MUSIC_ROOT, x.f);
    try {
      var st = fs.statSync(full);
      if (st.size !== x.size || st.mtime.getTime() !== x.mtime || !dupFile(x.f)) { kept.push(x.f); return; }   /* edited since */
      fs.unlinkSync(full); removed.push(x.f); dirs[path.dirname(x.f)] = 1;
    } catch (e) { if (e.code !== 'ENOENT') kept.push(x.f); }
  });
  (b.dirs || []).forEach(function(d){ try { fs.rmdirSync(path.join(MUSIC_ROOT, d)); } catch (e) { /* not empty */ } });
  delete m[batch]; dupFillSave(m);
  mpdForget(Object.keys(dirs), function(){});
  cb(200, {ok: true, removed: removed, kept: kept});
}

/* ---------- Online cover search ---------- */
/* GET /coversearch?artist=…&album=… -> {ok, results:[{id, source}]}; GET /coverimage?id=… returns the image.
   Only addresses found by the search itself are loaded (via the id). Last.fm key from web/config*.js. */
var coversearch = require('./coversearch.js');
var APP_CONFIG_DIR = process.env.APP_CONFIG_DIR || path.join(__dirname, '..', 'web');   /* app/web in the plugin */
var coverHits = Object.create(null), coverHitIds = [], coverHitSeq = 0;   /* no prototype: ?id=constructor and the like match nothing */
/* ids unique beyond a restart of the service: the browser keeps /coverimage?id=… for 10 minutes, with a counter starting
   at 1 again after a restart it showed the cover of an earlier search (another album) */
var coverHitRun = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
var COVER_WAIT_MS = +process.env.COVER_WAIT_MS || 20000;   /* answer at the latest after this, even if MusicBrainz is paused */

/* reread only when one of the two files has changed (asked for very often) */
var appConfigCache = null, appConfigStamp = '';
function appConfig() {
  var files = ['config.js', 'config.local.js'];
  var stamp = files.map(function(f){
    try { var st = fs.statSync(path.join(APP_CONFIG_DIR, f)); return st.mtime.getTime() + ':' + st.size; } catch (e) { return '-'; }
  }).join('|');
  if (appConfigCache && stamp === appConfigStamp) return appConfigCache;
  var ctx = {window: {}};
  files.forEach(function(f){
    try { vm.runInNewContext(fs.readFileSync(path.join(APP_CONFIG_DIR, f), 'utf8'), ctx, {filename: f, timeout: 1000}); }
    catch (e) { /* file missing or broken: defaults */ }
  });
  appConfigCache = ctx.window.APP_CONFIG || {}; appConfigStamp = stamp;
  return appConfigCache;
}

function doCoverSearch(query, cb) {
  var album = String(query.album || '').trim();
  if (!album) return cb(400, {ok: false, error: 'album missing'});
  coversearch.search({artist: query.artist, album: album, lastfmKey: lfmKeys().key, waitMs: COVER_WAIT_MS,
                      mbJson: function(u, done){ mbgate.getJson(u, done, {front: true}); }}, function(list){
    cb(200, {ok: true, results: list.map(function(r){
      var id = coverHitRun + '-' + (++coverHitSeq);
      coverHits[id] = r.url; coverHitIds.push(id);
      if (coverHitIds.length > 100) delete coverHits[coverHitIds.shift()];
      return {id: id, source: r.source};
    })});
  });
}

function doCoverImage(query, res) {
  var u = coverHits[String(query.id || '')];
  if (typeof u !== 'string') return send(res, 404, {ok: false, error: 'unknown'});
  coversearch.image(u, function(e, img){
    if (e) return send(res, 404, {ok: false, error: e.message});
    res.writeHead(200, {'Content-Type': img.mime, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=600'});
    res.end(img.body);
  });
}

/* ---------- Cover suggestions in the check ("Cover quality", image too small) ---------- */
/* POST /coverbest {dirs:[…]} -> {ok, covers: {dir: {state: 'found'|'none'|'wait', src, w, h, bytes}}}: the list asks for
   the entries it shows; unknown ones are searched one after another in the background (coverbest.js), the list asks again.
   GET /coverbestimage?dir=…&which=new|cur: the image found, or the folder's current one. Only folders of the last check */
var coverbest = require('./coverbest.js');
var coverBest = new coverbest.Best({file: path.join(DATA_DIR, 'cover-best.json'),
  search: function(q, cb){ coversearch.search({artist: q.artist, album: q.album, lastfmKey: lfmKeys().key, mbJson: mbgate.getJson}, cb); },
  load: coversearch.image, dims: filecheck.imageDims});
function coverSmall(dir, any) {                             /* any: also a cover that is too big (only its current image) */
  var last = readCheck();
  return ((last && last.coverQuality) || []).filter(function(it){ return it.dir === dir && (any || it.why === 'small'); })[0] || null;
}
function doCoverBest(body, cb) {
  if (!Array.isArray(body.dirs) || body.dirs.length > 200) return cb(400, {ok: false, error: 'dirs missing or too many'});
  var items = {}, dirs = body.dirs.map(String);
  dirs.forEach(function(d){
    var it = coverSmall(d);
    if (!it) return;
    var cur = {w: it.w, h: it.h};
    items[d] = coverBest.state(d, cur);
    if (items[d].state === 'wait') coverBest.ask({dir: d, artist: it.artist === 'Verschiedene' ? '' : it.artist, album: it.name, cur: cur});
  });
  coverBest.only(dirs);
  cb(200, {ok: true, covers: items});
}
function doCoverBestImage(query, res) {
  var d = String(query.dir || ''), it = coverSmall(d, query.which === 'cur');
  function none(code) { send(res, code || 404, {ok: false, error: 'unknown'}); }
  if (!it) return none();
  if (query.which === 'cur') {
    var f = path.join(MUSIC_ROOT, d, String(it.image || ''));
    if (path.dirname(f) !== path.join(MUSIC_ROOT, d) || !/\.(jpe?g|png)$/i.test(f)) return none(400);
    return fs.lstat(f, function(e, st){
      if (e || !st.isFile()) return none();
      fs.readFile(f, function(e2, buf){
        if (e2) return none();
        res.writeHead(200, {'Content-Type': /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'});
        res.end(buf);
      });
    });
  }
  var e = coverBest.get(d, {w: it.w, h: it.h});
  if (!e || e.none) return none();
  coversearch.image(e.url, function(err, img){
    if (err) return send(res, 502, {ok: false, error: err.message});
    res.writeHead(200, {'Content-Type': img.mime, 'Cache-Control': 'max-age=86400', 'Access-Control-Allow-Origin': '*'});
    res.end(img.body);
  });
}

/* ---------- History and Last.fm ---------- */
/* The service asks Volumio for the playback state every few seconds and writes counted plays
   to plays.jsonl. GET /plays?view=recent|top|stats returns lists and statistics, /lastfm connects and syncs. */
var plays  = require('./plays.js');
var lastfm = require('./lastfm.js');
var VOLUMIO_URL = process.env.VOLUMIO_URL || 'http://localhost:3000';
var playStore = new plays.Store(path.join(DATA_DIR, 'plays.jsonl'));
var keys = new appdata.Keys(DATA_DIR);                   /* Last.fm key and secret (keys.json) */
/* the Last.fm key as far as it works: one Last.fm rejects (invalid, suspended, no Pro subscription) counts as missing
   for a while, so everything uses the free alternatives (Deezer, ListenBrainz, Wikipedia, MusicBrainz) instead */
function lfmKeys() {
  var c = keys.lastfm();
  return c.key && lastfm.rejected(c.key) ? {key: '', secret: '', rejected: true} : c;
}
var lfm = new lastfm.Sync(path.join(DATA_DIR, 'lastfm.json'), playStore, lfmKeys);
var listenbrainz = require('./listenbrainz.js');       /* scrobbling without Last.fm: the user's ListenBrainz token */
var lbz = new listenbrainz.Sync(path.join(DATA_DIR, 'listenbrainz.json'), function(){ return keys.listenbrainz(); }, playStore);
var tracker = new plays.Tracker(function(e){ playStore.add([e]); lfm.played(e); lbz.played(e); }, function(e){ lfm.nowPlaying(e); lbz.nowPlaying(e); });
var recording = false;

/* who plays: Volumio (default) or MPD alone (APP_CONFIG.PLAYER = 'mpd' or XPLORIO_PLAYER=mpd, e.g. on a Mac; mpdplayer.js) */
var mpdplayer = require('./mpdplayer.js');
var mpdPlayer = new mpdplayer.Player({host: MPD_HOST, port: MPD_PORT});
var mpdlibrary = require('./mpdlibrary.js');
function playerIsMpd() { return String(process.env.XPLORIO_PLAYER || appConfig().PLAYER || 'volumio').toLowerCase() === 'mpd'; }
function playerState(cb) {
  if (playerIsMpd()) return mpdPlayer.state(cb);
  volumioGet('/api/v1/getState', 1024 * 1024, cb);
}
function playerQueue(cb) {
  if (playerIsMpd()) return mpdPlayer.queue(cb);
  volumioGet('/api/v1/getQueue', 16 * 1024 * 1024, cb);
}
function volumioGet(route, max, cb) {
  var done = false;
  function finish(e, st) { if (!done) { done = true; cb(e, st); } }
  var req = http.get(VOLUMIO_URL + route, function(res){
    var data = '';
    res.setEncoding('utf8');
    res.on('data', function(d){ data += d; if (data.length > max) { req.abort(); finish(new Error('response too large')); } });
    res.on('aborted', function(){ finish(new Error('aborted')); });
    res.on('end', function(){ try { finish(null, JSON.parse(data)); } catch (e) { finish(e); } });
  });
  req.setTimeout(5000, function(){ req.abort(); finish(new Error('timeout')); });
  req.on('error', finish);
}

/* history: Volumio's state on every MPD change (idle, see rgAuto below) and otherwise every 25 s while local files
   play. Other sources (Spotify and the like) may report nothing to MPD: every 5 s as before. Stopped: every 15 s */
var watchTimer = null, watchBusy = false, watchAgain = false, watchSoon = null;
function watchPlayer() {
  if (watchBusy) { watchAgain = true; return; }
  watchBusy = true; clearTimeout(watchTimer);
  playerState(function(e, st){
    watchBusy = false;
    if (!e && st) tracker.update(st, Date.now());
    if (watchAgain) { watchAgain = false; return watchPlayer(); }
    var playing = tracker.cur && tracker.cur.playing, viaMpd = !e && st && /^(mpd|webradio|)$/.test(st.service || '');
    watchTimer = setTimeout(watchPlayer, playing ? (viaMpd ? 25000 : 5000) : 15000);
  });
}
/* MPD reports a change: Volumio updates its state a moment later */
function watchPlayerSoon() {
  if (!recording || watchSoon) return;                  /* several changes in a row: one query */
  watchSoon = setTimeout(function(){ watchSoon = null; watchPlayer(); }, 1000);
}

/* Volumio uri -> path relative to the music folder ("USB/…"), otherwise '' */
function relUri(u) {
  u = String(u || '');
  if (/^([a-z]+:\/\/|(tidal|qobuz|hra|highresaudio|hi_res_audio)[\/:]|spotify:)/i.test(u)) return '';
  return u.replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, '');
}

/* history: false if an album folder no longer exists (moved or renamed); unknown (drive missing, not allowed): true */
function playsDirOk(dir) {
  var p = libPath(relUri(dir));
  return !p || !p.missing;
}

function doPlays(query, cb) {
  var list = playStore.load(), now = Math.floor(Date.now() / 1000), view = query.view;
  var limit = Math.min(parseInt(query.limit, 10) || 100, 500);
  if (view === 'recent') return cb(200, {ok: true, recording: recording, items: plays.recent(list, parseInt(query.before, 10) || 0, limit)});
  if (view === 'top' && query.kind === 'genre') {
    return albumsEnsure(function(al){
      var fn = al && albumGenreFn();
      if (!fn) return cb(200, {ok: true, building: true, items: []});
      var items = plays.topGenre(list, fn, plays.rangeStart(query.range, now), limit, null, true);
      items.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; });
      cb(200, {ok: true, items: items});
    });
  }
  if (view === 'top') {
    var kind = ['track', 'album', 'artist'].indexOf(query.kind) >= 0 ? query.kind : 'track';
    /* albums and artists by listening time (s), tracks by plays */
    var items = plays.top(list, kind, plays.rangeStart(query.range, now), limit, null, kind !== 'track', kind === 'album' ? playsDirOk : null);
    if (kind === 'album') items.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; });
    return cb(200, {ok: true, items: items});
  }
  var tz = {w: parseInt(query.tzw, 10) || 0, s: parseInt(query.tzs, 10) || 0};
  if (view === 'stats') {
    albumsEnsure();                                      /* genres come from the album list */
    var st = plays.stats(list, query.range, now, tz, albumGenreFn(), playsDirOk);
    if (st.topAlbum && st.topAlbum.u) st.topAlbum.u = relUri(st.topAlbum.u);
    return cb(200, {ok: true, recording: recording, stats: st});
  }
  if (view === 'year') {
    var ys = plays.years(list, tz), y = parseInt(query.y, 10) || ys[0] || plays.local(now, tz).getUTCFullYear();
    albumsEnsure();                                      /* genres come from the album list */
    var gi = albumIdx && albumIdx.list;
    albumGenreFn();
    var m = parseInt(query.m, 10);
    var yr = plays.year(list, y, tz, now, 10, gi ? albumGenre.fn : null, m >= 1 && m <= 12 ? m - 1 : -1, playsDirOk);
    yr.albums_top.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; });
    return cb(200, {ok: true, years: ys, review: yr});
  }
  if (view === 'album') {                               /* album page: how often played, last played */
    var dir = relUri(query.u).replace(/\/+$/, '');
    return cb(200, {ok: true, stats: plays.albumStats(list, relUri, dir, query.al, query.ar)});
  }
  if (view === 'ago') {
    var ak = ['artist', 'track'].indexOf(query.kind) >= 0 ? query.kind : 'album';
    var ag = plays.ago(list, now, tz, 12, ak);
    ag.items.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; });
    return cb(200, {ok: true, ago: ag});
  }
  cb(400, {ok: false, error: 'view missing'});
}

/* ---------- Random album ---------- */
/* GET /random[?kind=artist|track] -> {ok, album: {dir, al, ar, last}} (artist: {ar, n, dir, last}; track: {ar, ti, al, f, d, last}) or {ok: false, building: true} while the album list is being built.
   The list comes from MPD (as in the library check), is stored in albums.json and is reread
   when MPD's database has changed (checked at most once a minute, just a short "stats"). */
var albums = require('./albums.js');
var genres = require('./genres.js');
var versions = require('./versions.js');
var ALBUMS_FILE = path.join(DATA_DIR, 'albums.json');
var albumIdx = null, albumBuilding = false, albumSoonUntil = 0, albumChecked = 0, albumPicks = [], albumLast = null, albumGenre = null;
var ALBUMS_CHECK_MS = 60000;                             /* ask MPD at most this often whether the database has changed */
var ALBUMS_QUIET_MS = parseInt(process.env.ALBUMS_QUIET_MS || '300000', 10);   /* database changed: rebuild only after it stayed unchanged this long */
var albumQuiet = null, albumQuietTimer = null;
var ALBUMS_AFTER_SCAN_MS = 90000;                        /* after our own scan: update the album list once MPD and Volumio are done */
var ALBUMS_VERSION = 17;                                 /* 2: with genre, 3: plus library-tracks.json, 4: with duration and album, 5: tracks with genre, 6: albums with year, 7: with modification date, 8: with full date, 9: with album versions, 10: more additions ignored, 11: version name without additions, 12: MQA as addition, 13: file info (fi) per album, 14: channels (ch) in file info and versions, 15: DSD channels from the file header, 16: MQA from the FLAC tags (mq: probe cache), 17: HDCD (hd: stamp of hdcdprobe.js) */
var TRACKS_FILE = path.join(DATA_DIR, 'library-tracks.json');   /* [[artist, title, file, seconds, album, album genre], …] */

function albumsEnsure(cb, now) {
  cb = cb || function(){};
  if (!albumIdx) { try { albumIdx = JSON.parse(fs.readFileSync(ALBUMS_FILE, 'utf8')); } catch (e) { /* never read yet */ } }
  if (albumBuilding || (albumIdx && Date.now() - albumChecked < ALBUMS_CHECK_MS)) return cb(albumIdx && albumIdx.list);
  albumChecked = Date.now();
  libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT}, 'stats', function(err, st){
    var stamp = !err && st.db_update;
    var hdNew = albumIdx && albumIdx.v === ALBUMS_VERSION && albumIdx.hd !== hdcdScan.stamp();   /* new HDCD results */
    if (albumIdx && (err || stamp === albumIdx.db) && albumIdx.v === ALBUMS_VERSION && !hdNew) return cb(albumIdx.list);
    if (hdNew && (err || stamp === albumIdx.db)) now = true;  /* only the HDCD results changed: no need to wait */
    if (albumIdx && albumIdx.v === ALBUMS_VERSION && !now) {     /* changed: wait until the database is quiet (imports) */
      var q = albums.settled(albumQuiet, stamp, Date.now(), ALBUMS_QUIET_MS);
      albumQuiet = q.state;
      if (!q.ready) {
        clearTimeout(albumQuietTimer);                   /* check again once it may be quiet, even without a request */
        albumQuietTimer = setTimeout(function(){ albumChecked = 0; albumsEnsure(); }, ALBUMS_QUIET_MS + 5000);
        if (albumQuietTimer.unref) albumQuietTimer.unref();
        return cb(albumIdx.list);
      }
    }
    albumQuiet = null;
    albumBuilding = true;
    if (albumIdx) cb(albumIdx.list);                     /* old list until the new one is ready */
    libcheck.mpdWalk({host: MPD_HOST, port: MPD_PORT}, function(e2, songs){
      if (e2 || !songs.length) { albumBuilding = false; return; }
      dsdprobe.fixChannels(songs, MUSIC_ROOT, function(){         /* DSD: channels from the file, MPD often has no format */
       mqaprobe.fixMqa(songs, MUSIC_ROOT, albumIdx && albumIdx.mq, function(mq){   /* MQA: MPD does not pass on its tags */
        albumBuilding = false;
        var hd = hdcdScan.stamp();
        hdcdScan.apply(songs);                           /* HDCD: from the background probe (s.hdcd) */
        albumIdx = {v: ALBUMS_VERSION, db: stamp || null, at: Date.now(), list: albums.fromSongs(songs), versions: versions.build(songs, libcheck.artistKey), mq: mq, hd: hd};
        try { writeAtomic(ALBUMS_FILE, JSON.stringify(albumIdx)); } catch (x) { /* next time */ }
        var ge = {};                                     /* album genre (most common in the folder) for each track */
        albumIdx.list.forEach(function(a){ if (a.ge) ge[a.dir] = a.ge; });
        var tl = songs.filter(function(s){ return s.artist && s.title; }).map(function(s){
          return [s.artist, s.title, s.file, parseInt(s.time, 10) || 0, s.album, ge[albums.albumDir(s.file)] || ''];
        });
        try { fs.writeFileSync(TRACKS_FILE + '.neu', JSON.stringify(tl)); fs.renameSync(TRACKS_FILE + '.neu', TRACKS_FILE); } catch (x) { /* next time */ }
        hdcdScan.feed(songs);                            /* new or changed CD-format folders: probed in the background */
       });
      });
    });
    if (!albumIdx) cb(null);
  });
}

/* ---------- Mood tags ---------- */
/* Collect Last.fm tags per track, only while nothing is playing (pause and stop count as quiet).
   GET /moodtags -> {ok, status, summary}; GET /moodtags?artist=…&title=… -> raw tags and result for one track */
var moodtags = require('./moodtags.js');
var essentia = require('./essentia.js');
var ESSENTIA_FILE = path.join(DATA_DIR, 'essentia.jsonl');      /* audio analysis from the Mac (tools/essentia), via POST /essentia or scp */
var ESSENTIA_MAX = 100 * 1024 * 1024;             /* about 1 kB per track: enough for well over 50,000 tracks */
var essentiaBusy = false;
var audioStore = new essentia.Store(ESSENTIA_FILE);
var moodCollector = new moodtags.Collector({
  dir: path.join(DATA_DIR, 'moodtags'), libFile: TRACKS_FILE, audio: audioStore,
  libRaw: function(){ return libTracksLoad() ? libTracks : null; },     /* same track list as random and genres */
  libStamp: function(){ try { return +fs.statSync(TRACKS_FILE).mtime; } catch (e) { return 0; } },   /* changed? without reading it */
  getCfg: function(){ return {key: lfmKeys().key}; },       /* without a (working) key: MusicBrainz */
  mbBusy: function(){ return (releaseDates.running && !!releaseDates.next(Math.floor(Date.now() / 1000))); },
  playing: function(cb){ playerState(function(e, st){ cb(!!(e || (st && st.status === 'play'))); }); }   /* when in doubt: playing */
});

/* ---------- Library genres (genre tag, the most common per album) ---------- */
/* GET /genrelist[?q=] -> {ok, genres:[{g, n, dir, al, ar}], subs:[{g, s, n, dir, al, ar}] (only with q)};
   GET /genrealbums?g= -> {ok, albums:[{dir, al, ar, st:[substyles]}], subs:[{g, s, n, dir, al, ar}]};
   GET /albumgenre?q=[[uri, album, artist], …] -> {ok, genres:[…], years:[…]} (empty = unknown). building: album list still being built.
   GET /decades -> {ok, decades:[{d, n, dir, al, ar}]}; GET /decadealbums?d=1990 -> {ok, albums:[{dir, al, ar, y}]} (year from the Date tag).
   GET /yearalbums?y=1984 -> {ok, albums}; GET /decadeprofile?d=1980 -> {ok, n, artists, moods, styles, decades} (Discover).
   /albumgenre also returns years:[…] (0 = unknown), with st=1 styles:[…] (strongest style of the album, '' = none),
   with fi=1 infos:[{dir, fi: {ext, bits, rate, codec, n, s}} or 0] (file type, tracks, duration for the album lists).
   Substyles come from the audio analysis (tools/essentia), per album within its genre */
var albumYear = null;
function albumGenreFn() {
  var gi = albumIdx && albumIdx.list;
  if (gi && (!albumGenre || albumGenre.list !== gi)) albumGenre = {list: gi, fn: albums.genreIndex(gi)};
  return gi ? albumGenre.fn : null;
}
var genreSubs = null;
function genreSubsIdx(list) {
  var tl = libTracksLoad() || [], st = audioStore.status();
  if (!genreSubs || genreSubs.list !== list || genreSubs.tl !== tl || genreSubs.at !== st.at) {
    var shares = {};
    genreSubs = {list: list, tl: tl, at: st.at, shares: shares,
                 idx: st.tracks ? genres.subsIndex(list, tl, function(ar, ti, al){ return audioStore.get(ar, ti, al); }, albums.albumDir, shares) : {}};
  }
  return genreSubs.idx;
}
/* GET /versions?u=<folder or Volumio address>&al=&ar= -> {ok, versions: [{dir, al, ext, bits, rate, codec, tracks, seconds, best, y}]}
   (tags/versions.js); empty if the album exists only once */
var versionsIdx = null;
function versionsFind(list) {
  var groups = (albumIdx && albumIdx.versions) || [];
  if (!versionsIdx || versionsIdx.groups !== groups || versionsIdx.list !== list) {
    var years = {};
    list.forEach(function(a){ if (a.y) years[a.dir] = a.y; });
    versionsIdx = {groups: groups, list: list, find: versions.index(groups, libcheck.artistKey), year: function(d){ return years[d] || 0; }};
  }
  return versionsIdx;
}
function histRelDir(u) { return /^[a-z]+:\/\//i.test(u || '') ? '' : String(u || '').replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, ''); }
/* album lists (genre, decade, year): each album once, with the number of versions (nv) */
function versionsCollapse(list, al) { return versions.collapse(al, versionsFind(list).find); }
function versionsAnswer(list, query) {
  versionsFind(list);
  var g = versionsIdx.find(query.u, String(query.al || ''), String(query.ar || ''));
  if (!g) return {ok: true, versions: []};
  var r = versions.answer(g, versionsIdx.year);
  r.ok = true;
  return r;
}
function doGenreLib(route, query, cb) {
  albumsEnsure(function(list){
    if (!list) return cb(200, {ok: false, building: true});
    if (route === '/genrelist') {
      var q = String(query.q || '').trim();
      return cb(200, {ok: true, genres: albums.genreList(list, q), subs: q ? genres.subList(list, genreSubsIdx(list), '', q) : []});
    }
    if (route === '/decades') return cb(200, {ok: true, decades: albums.decadeList(list)});
    if (route === '/decadealbums') return cb(200, {ok: true, albums: versionsCollapse(list, albums.decadeAlbums(list, query.d))});
    if (route === '/yearalbums') return cb(200, {ok: true, albums: versionsCollapse(list, albums.yearAlbums(list, query.y))});
    if (route === '/decadeprofile') {
      var d = parseInt(query.d, 10);
      if (!(d >= 1900 && d < 2100) || d % 10) return cb(400, {ok: false, error: 'invalid d'});
      var pr = moodalbums.decadeProfile(moodmix.index(moodCollector), list, d, albums.albumDir);
      pr.ok = true;
      return cb(200, pr);
    }
    if (route === '/versions') return cb(200, versionsAnswer(list, query));
    if (route === '/genrealbums') {
      var idx = genreSubsIdx(list);
      var al = versionsCollapse(list, albums.genreAlbums(list, query.g));
      al.forEach(function(a){ if (idx[a.dir]) { a.st = idx[a.dir]; a.sp = genreSubs.shares[a.dir]; } });   /* substyles and their share in % */
      return cb(200, {ok: true, albums: al, subs: genres.subList(list, idx, query.g)});
    }
    q = [];
    try { q = JSON.parse(String(query.q || '[]')); } catch (e) { return cb(400, {ok: false, error: 'invalid q'}); }
    if (!Array.isArray(q) || q.length > 500) return cb(400, {ok: false, error: 'invalid q'});
    var fn = albumGenreFn();
    if (!albumYear || albumYear.list !== list || !albumYear.dir) {   /* /decadeprofile builds it without dir */
      var byDir = {};
      list.forEach(function(a){ byDir[a.dir] = a; });
      albumYear = {list: list, fn: albums.yearIndex(list), dir: albums.dirIndex(list), byDir: byDir};
    }
    var es = q.map(function(x){ x = Array.isArray(x) ? x : []; return {u: String(x[0] || ''), al: String(x[1] || ''), ar: String(x[2] || '')}; });
    var subs = query.st === '1' ? genreSubsIdx(list) : null;   /* strongest style of the album (player view) */
    var vf = versionsFind(list).find;                 /* album versions: [best folder, number, place of this one] or 0 */
    cb(200, {ok: true, genres: es.map(fn), years: es.map(albumYear.fn),
             versions: es.map(function(e){ var d = albumYear.dir(e) || histRelDir(e.u); return versions.mark(vf(d, e.al, e.ar), d); }),
             styles: subs ? es.map(function(e){ var d = albumYear.dir(e); return (d && subs[d] && subs[d][0]) || ''; }) : undefined,
             infos: query.fi === '1' ? es.map(function(e){ var d = albumYear.dir(e), a = d && albumYear.byDir[d]; return a && a.fi ? {dir: d, fi: a.fi} : 0; }) : undefined});
  });
}

function doMoodtags(query, cb) {
  if (query.artist || query.title) {
    var ar = String(query.artist || ''), ti = String(query.title || ''), k = moodtags.trackKey(ar, ti);
    var t = moodCollector.tracks[k], a = moodCollector.artists[moodtags.artistKey(ar)], au = audioStore.get(ar, ti, query.album);
    return cb(200, {ok: true, track: t ? t.g : null, artist: a ? a.g : null, audio: au ? strip(au) : null,
                    sound: au ? audioStore.classify(au) : null,          /* what the analysis alone says (soundinfo.js) */
                    result: moodCollector.moodOf(ar, ti, query.album)});
  }
  cb(200, {ok: true, enabled: moodCollector.running, status: moodCollector.status(), summary: moodCollector.summary(),
           audio: audioStore.status()});
}
function strip(o) { var r = {}; Object.keys(o).forEach(function(k){ if (k.charAt(0) !== '_') r[k] = o[k]; }); return r; }

/* POST /essentia: the analysis script's result file (JSON Lines) replaces the current one.
   With a password for the services (adminpass.js) only with it, in the header X-Xplorio-Password */
function doEssentiaUpload(req, res) {
  if (essentiaBusy) { req.resume(); return send(res, 409, {ok: false, error: 'an upload is already running'}); }
  if (Number(req.headers['content-length']) > ESSENTIA_MAX) { req.resume(); return send(res, 413, {ok: false, error: 'file too large'}); }
  if (!adminAuth.isSet()) return essentiaReceive(req, res);
  req.pause();
  adminAuth.verify(String(req.headers['x-xplorio-password'] || ''), 0, function(r){
    if (!r.ok) { req.resume(); return send(res, 200, {ok: false, error: r.error === 'locked' ? 'locked' : 'auth', wait: r.wait || 0}); }
    if (req.aborted || req.destroyed) return;                 /* gone while checking */
    if (essentiaBusy) { req.resume(); return send(res, 409, {ok: false, error: 'an upload is already running'}); }
    essentiaReceive(req, res);
    req.resume();
  });
}
function essentiaReceive(req, res) {
  try { mkdirs(DATA_DIR); } catch (e) { /* exists */ }
  essentiaBusy = true;
  var tmp = ESSENTIA_FILE + '.neu', out = fs.createWriteStream(tmp), size = 0, failed = false, ended = false;
  function fail(code, msg) {
    if (failed) return; failed = true; essentiaBusy = false;
    req.unpipe(out); out.destroy(); try { fs.unlinkSync(tmp); } catch (e) { /* already gone */ }
    if (!res.headersSent) send(res, code, {ok: false, error: msg});
  }
  req.on('data', function(d){ size += d.length; if (size > ESSENTIA_MAX) { fail(413, 'file too large'); req.destroy(); } });
  req.on('end', function(){ ended = true; });
  req.on('error', function(){ fail(400, 'transfer aborted'); });
  req.on('aborted', function(){ fail(400, 'transfer aborted'); });
  req.on('close', function(){ if (!ended) fail(400, 'transfer aborted'); });     /* connection lost: do not leave the file open */
  out.on('error', function(e){ fail(500, 'write failed: ' + e.message); });
  out.on('finish', function(){
    if (failed) return;
    essentiaBusy = false;
    try { fs.renameSync(tmp, ESSENTIA_FILE); } catch (e) { return fail(500, 'saving failed'); }
    audioStore.reload(true);
    var st = audioStore.status(), lib = moodCollector.loadLib(), matched = 0;
    lib.forEach(function(it){ if (audioStore.get(it.ar, it.ti, it.al)) matched++; });
    send(res, 200, {ok: true, tracks: st.tracks, library: lib.length, matched: matched, full: !!audioStore.full});
  });
  req.pipe(out);
}

/* GET /moodmix?moods=a,b&emin=&emax=&styles=&match=any|all&genres=&n=&disc=0..1 -> {ok, level, matches, tracks}
   with count=1 only {ok, count, rated, styles, genres} (hit count, style and genre chips) */
var moodmix = require('./moodmix.js');
var mixPlays = null;
/* GET /moodalbums?moods=a,b | styles=a,b | emin=&emax= -> {ok, albums:[{dir, al, ar, y}]}: albums whose classified tracks
   mostly carry this mood or style, or whose average energy lies in the range (moodalbums.js) */
var moodalbums = require('./moodalbums.js'), moodAlbumSums = null;
function doMoodAlbums(query, cb) {
  albumsEnsure(function(list){
    if (!list || !list.length) return cb(200, {ok: false, building: albumBuilding});
    var c = moodmix.parse(query), idx = moodmix.index(moodCollector);
    if (!moodAlbumSums || moodAlbumSums.idx !== idx) moodAlbumSums = {idx: idx, sums: moodalbums.summarize(idx)};
    var q = {moods: c.moods, styles: c.styles, emin: query.emin ? c.emin : 0, emax: query.emax ? c.emax : 0};
    var d = parseInt(query.d, 10);                       /* only albums of this decade (Discover on the year/decade page) */
    if (d >= 1900 && d <= 2090 && d % 10 === 0) list = list.filter(function(a){ return a.y && a.y - a.y % 10 === d; });
    cb(200, {ok: true, albums: moodalbums.list(moodAlbumSums.sums, list, q)});
  });
}

/* ---------- Library overview (libstats.js) ---------- */
/* GET /libstats?f={json filter} -> {ok, total, library, done, dims} (the "Library" page next to the statistics);
   &list=albums -> {ok, albums, total}, &list=tracks -> {ok, tracks, total} (what lies behind a bar).
   The index is rebuilt when the track list, the album list or the mood index changes */
var libstats = require('./libstats.js'), libStatIdx = null;
function libStatIndex(list) {
  var tl = libTracksLoad(), idx = moodmix.index(moodCollector);
  if (!tl) return null;
  if (!libStatIdx || libStatIdx.tl !== tl || libStatIdx.list !== list || libStatIdx.mood !== idx) {
    var byKey = {};
    idx.forEach(function(x){ byKey[x.it.k || moodtags.trackKey(x.it.ar, x.it.ti)] = x.r; });
    libStatIdx = {tl: tl, list: list, mood: idx,
                  idx: libstats.build(tl, list, function(ar, ti){ return byKey[moodtags.trackKey(ar, ti)] || null; }, albums.albumDir)};
  }
  return libStatIdx.idx;
}
function doLibStats(query, cb) {
  var f = libstats.parse(query.f);
  if (!f) return cb(400, {ok: false, error: 'invalid f'});
  albumsEnsure(function(list){
    if (!list) return cb(200, {ok: false, building: true});
    var idx = libStatIndex(list);
    if (!idx) return cb(200, {ok: false, building: albumBuilding});
    var r = query.list === 'albums' ? libstats.albumList(idx, f, 1000) : query.list === 'tracks' ? libstats.trackList(idx, f, 500) : libstats.overview(idx, f);
    if (r.tracks) r.tracks.forEach(function(t){ t.f = relUri(t.f) || t.f; });
    r.ok = true;
    r.audio = audioStore.status().tracks > 0;
    cb(200, r);
  });
}

/* GET /artistprofile?artist=… -> {ok, n, moods, styles, energy, decades} ("Discover more" on the artist page) */
function doArtistProfile(query, cb) {
  var artist = String(query.artist || '').trim();
  if (!artist) return cb(400, {ok: false, error: 'artist missing'});
  albumsEnsure(function(list){
    var r = moodalbums.artistProfile(moodmix.index(moodCollector), list || [], plays.norm(artist), plays.norm);
    r.ok = true;
    cb(200, r);
  });
}

/* GET /albumprofile?artist=…&album=…[&dir=…] -> Discover on the album page (moodalbums.albumProfile) */
function doAlbumProfile(query, cb) {
  var artist = String(query.artist || '').trim(), album = String(query.album || '').trim(), dir = relUri(query.dir || '').replace(/\/+$/, '');
  if (!album && !dir) return cb(400, {ok: false, error: 'album missing'});
  albumsEnsure(function(list){
    if (!list) return cb(200, {ok: false, building: true});              /* album list is being built for the first time */
    var r = moodalbums.albumProfile(moodmix.index(moodCollector), list, {dir: dir, artist: artist, album: album}, plays.norm);
    r.ok = true;
    cb(200, r);
  });
}

/* GET /similar?file=…&artist=…&title=…&album=…[&shuffle=1] -> {ok, seed: {mood, energy, bpm, style}, items: [{f, ar, ti, al, d, why}]}
   (More like this track); without mood data for the track {ok: false, nodata: true} */
var similar = require('./similar.js');
function doSimilar(query, cb) {
  albumsEnsure();
  var idx = moodmix.index(moodCollector), bad = mixExcluded();
  var seed = similar.seedOf(idx, {f: relUri(query.file), ar: String(query.artist || ''), ti: String(query.title || ''), al: String(query.album || '')},
    function(ar, ti, al){ return moodCollector.moodOf(ar, ti, al); });
  if (!seed) return cb(200, {ok: false, nodata: true, items: []});
  var recent = query.shuffle === '1' ? discover.recentFn(discoverStats(playStore.load()), Math.floor(Date.now() / 1000)) : null;
  var list = similar.pick(idx, seed, {n: 25, shuffle: query.shuffle === '1', skip: function(it){ return !!bad[ratings.trackKey(it.f)]; },
    recent: recent && function(it){ return recent([it.ar, it.ti]); }});
  if (query.shuffle === '1') list = discover.mix(list.map(function(x){ return [x.it.ar, x.it.ti, x.it.f, x.it.d, x.it.al, x]; }), list.length).map(function(t){ return t[5]; });
  cb(200, {ok: true, seed: {mood: seed.r.mood || [], energy: seed.r.energy, bpm: seed.r.bpm || null, style: seed.r.style || []},
    items: list.map(function(x){ return {f: relUri(x.it.f) || x.it.f, ar: x.it.ar, ti: x.it.ti, al: x.it.al || '', d: x.it.d || 0, why: similar.why(seed.r, x.r)}; })});
}

/* album year per track (albums.json, most common Date tag in the folder); range of known years for the slider */
var mixYears = null;
function mixYearsOf(list) {
  if (!mixYears || mixYears.list !== list) {
    var by = {}, lo = 0, hi = 0;
    (list || []).forEach(function(a){
      if (!a.y) return;
      by[a.dir] = a.y;
      if (!lo || a.y < lo) lo = a.y;
      if (a.y > hi) hi = a.y;
    });
    mixYears = {list: list, by: by, span: lo ? [lo, hi] : null};
  }
  return mixYears;
}
function doMoodmix(query, cb) {
  albumsEnsure();                                        /* keeps library-tracks.json (with genre) and albums.json current */
  var c = moodmix.parse(query), yrs = mixYearsOf(albumIdx && albumIdx.list);   /* do not wait: no years until the first album list exists */
  var bad = mixExcluded();
  c.skip = function(it){ return !!bad[ratings.trackKey(it.f)]; };
  c.yearOf = function(it){ return yrs.by[albums.albumDir(relUri(it.f) || it.f)] || 0; };
  if (query.count) { var r = moodmix.count(moodCollector, c); r.ok = true; r.years = yrs.span; return cb(200, r); }
  var pl = playStore.load();
  if (!mixPlays || mixPlays.n !== pl.length) mixPlays = {n: pl.length, pc: moodmix.playCounts(pl)};
  var m = moodmix.build(moodCollector, mixPlays.pc, c);
  m.ok = true;
  m.tracks.forEach(function(t){ t.y = c.yearOf(t) || null; t.f = relUri(t.f) || t.f; });
  cb(200, m);
}

/* GET /moodmix/text?q=ruhiger Jazz für abends -> {ok, crit, found, skipped, unknown}: the description as Mood Mix
   criteria from the word list (mixtext.js, no language model). Genres and styles from the library */
var mixtext = require('./mixtext.js'), mixVocab = null;
function doMoodmixText(query, cb) {
  var q = String(query.q || '').slice(0, 300).trim();
  if (!q) return cb(400, {ok: false, error: 'text missing'});
  var idx = moodmix.index(moodCollector);
  if (!mixVocab || mixVocab.idx !== idx) mixVocab = {idx: idx, v: mixtext.vocabOf(idx)};
  var r = mixtext.parse(q, mixVocab.v);
  r.ok = true;
  cb(200, r);
}

var artistPicks = [], trackPicks = [], libTracks = null, artistList = null, libTracksUsed = 0;
/* library track list (library-tracks.json), reread when the file has changed */
function libTracksLoad() {
  var st;
  try { st = fs.statSync(TRACKS_FILE); } catch (e) { return null; }
  libTracksUsed = Date.now();
  if (!libTracks || libTracks.m !== +st.mtime) {
    try { libTracks = {m: +st.mtime, list: JSON.parse(fs.readFileSync(TRACKS_FILE, 'utf8'))}; } catch (e) { return libTracks && libTracks.list; }
  }
  return libTracks.list;
}

function doRandom(query, cb) {
  var kind = query.kind === 'artist' || query.kind === 'track' ? query.kind : 'album';
  albumsEnsure(function(list){
    if (!list || !list.length) return cb(200, {ok: false, building: albumBuilding, error: albumBuilding ? null : 'no albums found'});
    var pl = playStore.load(), now = Math.floor(Date.now() / 1000);
    if (kind === 'artist') {
      if (!artistList || artistList.src !== list) artistList = {src: list, list: albums.artists(list)};
      var ar = albums.pickArtist(artistList.list, albums.lastArtistIndex(pl), now, artistPicks);
      return cb(200, ar ? {ok: true, artist: ar} : {ok: false, error: 'no artists found'});
    }
    if (kind === 'track') {
      var tl = libTracksLoad();
      if (!tl || !tl.length) return cb(200, {ok: false, building: albumBuilding, error: 'no tracks found'});
      return cb(200, {ok: true, track: albums.pickTrack(tl, albums.lastTrackIndex(pl), now, trackPicks)});
    }
    if (!albumLast || albumLast.n !== pl.length) albumLast = {n: pl.length, fn: albums.lastIndex(pl)};
    cb(200, {ok: true, album: albums.pick(list, albumLast.fn, now, albumPicks)});
  });
}

/* ---------- Discover and random mix (discover.js) ---------- */
/* GET /discover?kind=artist|album|track -> {ok, shelves: [{id: random|forgotten|never|oldfav, items}]}
   POST /randommix {artist}, {artists: [...]}, {dirs: [...]} or {shelf: random|gems|ago|forgotten|never|oldfav[, tzw, tzs]}
   -> {ok, items: [{f, ar, ti, al, d}]} (25 tracks, dice next to "Play all" or on the Discover rows) */
var discover = require('./discover.js');
var ratings  = require('./ratings.js');
var discStats = null;
function discoverStats(pl) {
  if (!discStats || discStats.n !== pl.length || discStats.first !== (pl[0] && pl[0].t)) discStats = {n: pl.length, first: pl[0] && pl[0].t, idx: discover.statIndex(pl)};
  return discStats.idx;
}
function doDiscover(query, cb) {
  var kind = query.kind === 'artist' || query.kind === 'track' ? query.kind : 'album';
  albumsEnsure(function(list){
    if (!list || !list.length) return cb(200, {ok: false, building: albumBuilding});
    var ents = list;
    if (kind === 'artist') {
      if (!artistList || artistList.src !== list) artistList = {src: list, list: albums.artists(list)};
      ents = artistList.list;
    }
    if (kind === 'track') { var bad = ratingStore.disliked(); ents = (libTracksLoad() || []).filter(function(t){ return !bad[t[2]]; }); }
    if (!ents.length) return cb(200, {ok: false, building: albumBuilding});
    var now = Math.floor(Date.now() / 1000);
    cb(200, {ok: true, shelves: discover.shelves(kind, ents, discoverStats(playStore.load()), now)});
  });
}
/* ---------- Welcome ---------- */
/* GET /welcome?day=2026-10-09 (listener's local date) -> {ok, day: {dir, al, ar, y, last}, recent: [{ti, ar, u, y, last}], fresh: [{dir, al, ar, y, m}],
   birthdays: {today, week, month: [{dir, al, ar, y, date, years, mark}]}, dates: {albums, dated, fetched, running}}.
   The album of the day stays the same all day, even if it has been played meanwhile (welcome.json) */
var WELCOME_FILE = path.join(DATA_DIR, 'welcome.json');
var mbgate = require('./mbgate.js');                   /* shared MusicBrainz queue (one request per second, pause on 503) */
var releasedates = require('./releasedates.js');          /* release dates (Date tag, otherwise MusicBrainz) for the birthdays */
var releaseDates = new releasedates.Collector({file: path.join(DATA_DIR, 'releasedates.jsonl'), list: function(){ return albumIdx && albumIdx.list; },
  extra: releaseExtra, more: function(){ return vinylOnly(); }});   /* records only on vinyl (vinyl.js): birthdays too */
/* usual spelling of the artists (MusicBrainz, Last.fm) for the library check; slower while the release dates are looked up */
var artistnames = require('./artistnames.js');
var artistNames = new artistnames.Collector({file: path.join(DATA_DIR, 'artistnames.jsonl'),
  names: function(){
    var tl = libTracksLoad(), seen = {}, out = [];
    function add(n) { if (n && !seen[n]) { seen[n] = 1; out.push(n); } }
    ((albumIdx && albumIdx.list) || []).forEach(function(a){ if (a.ar !== 'Verschiedene') add(a.ar); });
    (tl || []).forEach(function(t){ add(t[0]); });
    return out;
  },
  lastfmKey: function(){ return lfmKeys().key || ''; },
  busy: function(){ return releaseDates.running && !!releaseDates.next(Math.floor(Date.now() / 1000)); }});
var welcomeDay = null;
function doWelcome(query, cb) {
  var day = /^\d{4}-\d\d-\d\d$/.test(query.day || '') ? query.day : new Date().toISOString().slice(0, 10);
  albumsEnsure(function(list){
    if (!list || !list.length) return cb(200, {ok: false, building: albumBuilding});
    var pl = playStore.load(), now = Math.floor(Date.now() / 1000);
    if (!albumYear || albumYear.list !== list) albumYear = {list: list, fn: albums.yearIndex(list)};
    if (!albumLast || albumLast.n !== pl.length) albumLast = {n: pl.length, fn: albums.lastIndex(pl)};
    var yearOf = albumYear.fn, last = albumLast.fn;
    if (!welcomeDay) { try { welcomeDay = JSON.parse(fs.readFileSync(WELCOME_FILE, 'utf8')); } catch (e) { welcomeDay = {}; } }
    var pick = null;
    if (welcomeDay.day === day) list.some(function(a){ return a.dir === welcomeDay.dir && (pick = a); });
    if (pick) pick = {dir: pick.dir, al: pick.al, ar: pick.ar, y: pick.y, last: last(pick)};
    else {
      pick = albums.dayAlbum(list, day, last, now);
      welcomeDay = {day: day, dir: pick && pick.dir};
      try { writeAtomic(WELCOME_FILE, JSON.stringify(welcomeDay)); } catch (e) { /* then it is simply picked again */ }
    }
    var recent = plays.recentAlbums(pl, 8);
    recent.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; var y = yearOf({u: it.u, al: it.ti, ar: it.ar}); if (y) it.y = y; });
    var tz = {w: parseInt(query.tzw, 10) || 0, s: parseInt(query.tzs, 10) || 0};
    var ago = plays.ago(pl, now, tz, 8, 'album');        /* played around this time X years ago (like the row in Discover) */
    ago.items.forEach(function(it){ if (it.u) it.u = relUri(it.u); if (!it.u) delete it.u; var y = yearOf({u: it.u, al: it.ti, ar: it.ar}); if (y) it.y = y; });
    var bdays = releasedates.birthdays(list.concat(vinylOnly()), function(a){ return releaseDates.dateOf(a); }, day);
    vinylMarkBirthdays(bdays);
    cb(200, {ok: true, day: pick, recent: recent, fresh: albums.freshAlbums(list, now, 8), ago: ago.items.length ? ago : null,
             birthdays: bdays, dates: releaseDates.status()});
  });
}

/* ---------- Own records from Discogs (vinyl.js) ---------- */
/* GET /vinyl -> {ok, status, labels: {folderId: label}, items: [{id, f, ar, al, y, fmt, th, img, dir?, n}]} (dir: the same album
   in the library); ?q=… -> {ok, artists, albums, songs} (search); ?ar=&al= -> {ok, items} (this album on vinyl);
   ?artist=… -> {ok, items} (the artist's records); ?id=… -> {ok, item, tracks}; ?now -> {ok, now: {item, tracks, at} | null}
   (record on the turntable).
   POST /vinyl {action: 'folders', user} -> {ok, user, folders: [{id, name, count}]}; {action: 'save', user, folders: [{id,
   name, label}]} -> {ok, status}; {action: 'refresh'} -> {ok}; {action: 'now', id} -> {ok, now} (id empty: end it; with at:
   only if it is still that one); {action: 'scrobble', id, tracks: [index]} -> {ok, sent, skipped, lastfm, listenbrainz}
   (the chosen tracks as played just now: history, Last.fm, ListenBrainz) */
var vinyl = require('./vinyl.js');
var vinylColl = new vinyl.Collection({file: path.join(DATA_DIR, 'vinyl.json'), token: function(){ return keys.discogs(); },
  getJson: function(u, headers, cb){
    coversearch.fetchUrl(u, 8 * 1024 * 1024, function(e, r){
      if (e) return cb(e);
      try { cb(null, JSON.parse(r.body.toString('utf8'))); } catch (x) { cb(new Error('no JSON response')); }
    }, {headers: headers, timeout: 20000});
  }});
var vinylIdx = null;   /* {list, rev, matcher, dirs: {releaseId: dir}, only: [albums for the birthdays]} */
function vinylIndex() {
  var list = (albumIdx && albumIdx.list) || [];
  if (vinylIdx && vinylIdx.list === list && vinylIdx.rev === vinylColl.rev) return vinylIdx;
  var m = new vinyl.Matcher(list), dirs = {}, all = {}, only = [], seenOnly = {};
  vinylColl.data.items.forEach(function(it){
    var ds = vinylBestFirst(m.matchAll(it.ar, it.al));
    if (ds.length) { dirs[it.id] = ds[0]; all[it.id] = ds; return; }
    var k = vinyl.akey(it.ar) + '|' + vinyl.tkey(it.al);
    if (seenOnly[k]) return;
    seenOnly[k] = 1;
    only.push({dir: 'discogs:' + it.id, al: it.al, ar: /^various$/i.test(it.ar) ? 'Verschiedene' : it.ar, y: it.y, vinyl: it});
  });
  vinylIdx = {list: list, rev: vinylColl.rev, matcher: m, dirs: dirs, all: all, only: only};
  return vinylIdx;
}
/* own versions of an album, best first as on the album page (albumIdx.versions, versions.js) */
function vinylVersion(dir) {
  var groups = (albumIdx && albumIdx.versions) || [];
  for (var i = 0; i < groups.length; i++)
    for (var j = 0; j < groups[i].v.length; j++) if (groups[i].v[j].dir === dir) return {v: groups[i].v[j], rank: j};
  return null;
}
function vinylBestFirst(ds) {
  if (ds.length < 2) return ds;
  return ds.map(function(d, i){ var x = vinylVersion(d); return {d: d, r: x ? x.rank : 99, i: i}; })
    .sort(function(a, b){ return a.r - b.r || a.i - b.i; }).map(function(x){ return x.d; });
}
/* [{dir, al, ext, bits, rate, codec, ch, mqa, hdcd, tracks, seconds, best}] for the record page */
function vinylLocal(ds) {
  var list = (albumIdx && albumIdx.list) || [];
  return ds.map(function(d, i){
    var x = vinylVersion(d), a = list.filter(function(l){ return l.dir === d; })[0] || {}, o = {dir: d};
    if (x) ['al', 'ext', 'bits', 'rate', 'codec', 'ch', 'mqa', 'hdcd', 'tracks', 'seconds'].forEach(function(k){ if (x.v[k] !== undefined) o[k] = x.v[k]; });
    else { o.al = a.al || ''; if (a.fi) { o.ext = a.fi.ext; o.tracks = a.fi.n; if (a.fi.ch) o.ch = a.fi.ch; if (a.fi.mqa) o.mqa = a.fi.mqa; if (a.fi.hdcd) o.hdcd = a.fi.hdcd; } }
    if (a.y) o.y = a.y;
    if (i === 0 && ds.length > 1) o.best = true;
    return o;
  });
}
function vinylOnly() { return vinylColl.configured() && albumIdx ? vinylIndex().only : []; }
function vinylOut(it) {
  var o = {}, idx = vinylIndex();
  Object.keys(it).forEach(function(k){ o[k] = it[k]; });
  o.lbl = vinylColl.label(it.f);
  if (idx.dirs[it.id]) o.dir = idx.dirs[it.id];
  var tr = vinylColl.data.tracks[it.id];
  if (tr) o.n = tr.length;
  return o;
}
/* birthdays: records only on vinyl get their cover and id; albums also on vinyl a mark */
function vinylMarkBirthdays(b) {
  if (!vinylColl.configured()) return;
  var idx = vinylIndex(), onVinyl = {};
  Object.keys(idx.dirs).forEach(function(id){ onVinyl[idx.dirs[id]] = 1; });
  ['today', 'week', 'month'].forEach(function(k){
    (b[k] || []).forEach(function(o){
      var m = /^discogs:(\d+)$/.exec(o.dir);
      if (m) {
        var it = vinylColl.data.items.filter(function(x){ return x.id === +m[1]; })[0];
        o.vinyl = it ? vinylOut(it) : {id: +m[1]};
        delete o.dir;
      } else if (onVinyl[o.dir]) o.onVinyl = true;
    });
  });
}
/* record on the turntable ("Läuft auf dem Plattenspieler"): shown in the player of every device; only in memory, ends
   after VINYL_NOW_MS (a forgotten display does not stay for days) -> {item, tracks, at} or null */
var vinylNow = null, VINYL_NOW_MS = 3 * 3600 * 1000;
function vinylNowOut() {
  if (vinylNow && Date.now() - vinylNow.at > VINYL_NOW_MS) vinylNow = null;
  if (!vinylNow) return null;
  var it = vinylColl.data.items.filter(function(x){ return x.id === vinylNow.id; })[0];
  if (!it) { vinylNow = null; return null; }
  return {item: vinylOut(it), tracks: vinylColl.data.tracks[it.id] || null, at: vinylNow.at};
}
/* GET /vinyl/cover?id=: the Discogs cover of one record through the tag service, so Xplorio Art may read it (the
   Discogs image server does not allow that to other pages). Kept in memory, the last 20 */
var vinylCovers = {}, vinylCoverOrder = [];
function doVinylCover(query, res) {
  var id = +query.id || 0, it = vinylColl.data.items.filter(function(x){ return x.id === id; })[0];
  var u = it && (it.img || it.th);
  if (!u || !/^https:\/\/[^/]*discogs\.com\//.test(u)) return sendImage(res, null);
  if (vinylCovers[u]) return sendImage(res, vinylCovers[u]);
  coversearch.fetchUrl(u, 8 * 1024 * 1024, function(e, r){
    if (e || !r || !radio.mime(r.body)) return sendImage(res, null);
    vinylCovers[u] = r.body; vinylCoverOrder.push(u);
    if (vinylCoverOrder.length > 20) delete vinylCovers[vinylCoverOrder.shift()];
    sendImage(res, r.body);
  }, {headers: vinylColl.headers(), timeout: 15000});
}
function doVinylGet(query, cb) {
  albumsEnsure(function(){
    var items = vinylColl.data.items, st = vinylColl.status();
    if (query.q !== undefined) {
      var r = vinyl.search(items, vinylColl.data.tracks, String(query.q).slice(0, 100), 50);
      return cb(200, {ok: true, artists: r.artists, albums: r.albums.map(vinylOut),
                      songs: r.songs.map(function(x){ return {t: x.t, p: x.p, d: x.d, ar: x.ar, item: vinylOut(x.item)}; })});
    }
    if (query.now !== undefined) return cb(200, {ok: true, now: vinylNowOut()});
    if (query.id !== undefined) {
      var it = items.filter(function(x){ return x.id === +query.id; })[0];
      if (!it) return cb(200, {ok: false, error: 'not found'});
      return cb(200, {ok: true, item: vinylOut(it), tracks: vinylColl.data.tracks[it.id] || null, status: st,
                      local: vinylLocal(vinylIndex().all[it.id] || []),
                      also: items.filter(function(x){ return x !== it && vinyl.sameAlbum(x.ar, x.al, it.ar, it.al); }).map(vinylOut)});
    }
    if (query.al !== undefined) {
      return cb(200, {ok: true, items: items.filter(function(x){ return vinyl.sameAlbum(x.ar, x.al, query.ar || '', query.al); }).map(vinylOut)});
    }
    if (query.artist !== undefined) {
      var a = vinyl.akey(query.artist);
      return cb(200, {ok: true, items: !a ? [] : items.filter(function(x){
        return vinyl.akey(x.ar) === a || x.ar.split(/\s*(?:,|&|\band\b|\bfeat\.?|\bwith\b|\bund\b)\s*/i).some(function(n){ return vinyl.akey(n) === a; });
      }).map(vinylOut)});
    }
    cb(200, {ok: true, status: st, items: items.map(vinylOut)});
  });
}
function doVinylPost(body, cb) {
  if (body.action === 'folders') {
    return vinylColl.folders(body.user, function(e, r){
      if (e) return cb(200, {ok: false, error: /404/.test(e.message) ? 'user' : /401|403/.test(e.message) ? 'private' : e.message === 'no user' ? 'nouser' : e.message});
      cb(200, {ok: true, user: r.user, folders: r.folders});
    });
  }
  if (body.action === 'save') {
    return vinylColl.setConfig({user: body.user, folders: body.folders}, function(e){
      if (e) return cb(200, {ok: false, error: e.message});
      vinylIdx = null;
      cb(200, {ok: true, status: vinylColl.status()});
    });
  }
  if (body.action === 'now') {                           /* record on the turntable: set (id) or end (no id) */
    var id = +body.id || 0;
    if (id && !vinylColl.data.items.some(function(x){ return x.id === id; })) return cb(200, {ok: false, error: 'not found'});
    if (!id && body.at && vinylNow && vinylNow.at !== +body.at) return albumsEnsure(function(){ cb(200, {ok: true, now: vinylNowOut()}); });   /* another record meanwhile */
    vinylNow = id ? {id: id, at: Date.now()} : null;
    return albumsEnsure(function(){ cb(200, {ok: true, now: vinylNowOut()}); });
  }
  if (body.action === 'scrobble') {                      /* record played on the turntable: chosen tracks into the history and to Last.fm/ListenBrainz */
    var sid = +body.id || 0, sit = vinylColl.data.items.filter(function(x){ return x.id === sid; })[0];
    if (!sit) return cb(200, {ok: false, error: 'not found'});
    var all = vinyl.scrobbleEntries(sit, vinylColl.data.tracks[sid], body.tracks, Date.now() / 1000);
    if (!all.length) return cb(200, {ok: false, error: 'no tracks'});
    var fresh = playStore.fresh(all);                    /* tapped twice: the same tracks within 5 min are not sent again */
    playStore.add(fresh);
    fresh.forEach(function(e){ lfm.played(e); lbz.played(e); });
    return cb(200, {ok: true, sent: fresh.length, skipped: all.length - fresh.length,
                    lastfm: lfm.connected(), listenbrainz: !!lbz.token()});
  }
  if (body.action === 'refresh') {
    if (!vinylColl.configured()) return cb(200, {ok: false, error: 'not configured'});
    vinylColl.refresh(function(e){ vinylIdx = null; if (e) console.error('vinyl: ' + e.message); });
    return cb(200, {ok: true, status: vinylColl.status()});
  }
  cb(400, {ok: false, error: 'unknown action'});
}

/* ---------- "Did you mean …?" (suggest.js) ---------- */
/* GET /suggest?q=motorhed -> {ok, items: [{kind: artist|album, name, ar}]}; only asked when the local search found nothing */
var suggest = require('./suggest.js'), suggestIdx = null;
function doSuggest(query, cb) {
  albumsEnsure(function(list){
    if (!list || !list.length) return cb(200, {ok: false, building: albumBuilding});
    if (!suggestIdx || suggestIdx.list !== list) suggestIdx = {list: list, idx: suggest.index(list)};
    cb(200, {ok: true, items: suggest.suggest(suggestIdx.idx, String(query.q || '').slice(0, 100))});
  });
}

/* ---------- Hidden gems (gems.js) ---------- */
/* GET /gems?kind=artist|album|track -> {ok, items: [{…, why: {why: artist|like|tags, ar, mood, ge}}]} */
var gems = require('./gems.js'), gemState = null, favState = {at: 0, map: {}, rev: 0, loading: false};
/* Volumio favourites (thumbs up) -> {file: true}; asked at most once a minute, last known state on errors */
function volumioFavs(cb) {
  if (Date.now() - favState.at < 60000 || favState.loading) return cb(favState);
  favState.loading = true;
  var finished = false;
  function done(map) {
    if (finished) return;
    finished = true;
    favState.loading = false; favState.at = Date.now();
    if (map && Object.keys(map).sort().join('\n') !== Object.keys(favState.map).sort().join('\n')) { favState.map = map; favState.rev++; }
    cb(favState);
  }
  var req = http.get(VOLUMIO_URL + '/api/v1/browse?uri=favourites', function(res){
    var data = '';
    res.setEncoding('utf8');
    res.on('data', function(d){ data += d; if (data.length > 20 * 1024 * 1024) { req.abort(); done(null); } });
    res.on('aborted', function(){ done(null); });
    res.on('end', function(){
      if (finished) return;
      var map = {};
      try {
        ((JSON.parse(data).navigation || {}).lists || []).forEach(function(l){
          (l.items || []).forEach(function(it){ var f = relUri(it.uri); if (f) map[f] = true; });
        });
      } catch (e) { return done(null); }
      done(map);
    });
  });
  req.setTimeout(5000, function(){ req.abort(); done(null); });
  req.on('error', function(){ done(null); });
}
/* unused for LIB_IDLE_MS: the track list and everything built from it leave memory (20-30 MB with 50,000 tracks);
   the next dice mix, gems or mood request reads it again (a second or two on the player) */
var LIB_IDLE_MS = +process.env.LIB_IDLE_MS || 30 * 60000;
function libRelease(now) {
  if (!libTracks || now - libTracksUsed < LIB_IDLE_MS) return false;
  libTracks = null; genreSubs = null; mixEx = null; gemState = null;
  moodCollector.release();
  return true;
}
setInterval(function(){ libRelease(Date.now()); }, Math.min(60000, LIB_IDLE_MS)).unref();

/* prepared taste for the gems (gems.prepare), rebuilt only when library, history, ratings or favourites change */
function gemsReady(cb) {
  albumsEnsure(function(list){
    var tl = libTracksLoad();
    if (!list || !list.length || !tl || !tl.length) return cb(null);
    volumioFavs(function(fs_){
      var pl = playStore.load(), idx = moodmix.index(moodCollector);
      var stamp = [libTracks.m, list.length, pl.length, ratingStore.rev, fs_.rev].join(':');
      if (!gemState || gemState.stamp !== stamp || gemState.idx !== idx || gemState.list !== list) {
        var moods = {};
        idx.forEach(function(x){ moods[x.it.f] = x.r; });
        if (!artistList || artistList.src !== list) artistList = {src: list, list: albums.artists(list)};
        gemState = {stamp: stamp, idx: idx, list: list, g: gems.prepare({
          lib: tl, moodOf: function(f){ return moods[f] || null; }, albums: list, artists: artistList.list,
          rated: ratingStore.load(), favs: fs_.map, stats: discoverStats(pl)})};
      }
      cb(gemState.g);
    });
  });
}
function doGems(query, cb) {
  var kind = query.kind === 'artist' || query.kind === 'track' ? query.kind : 'album';
  gemsReady(function(g){
    if (!g) return cb(200, {ok: false, building: albumBuilding, items: []});
    cb(200, {ok: true, items: gems.pick(g, kind)});
  });
}

/* ---------- Goes together (together.js) ---------- */
/* GET /together?day=YYYY-MM-DD[&reroll=1]: mixes of the day from 2–3 matching artists; the anchors' Last.fm
   "similar artists" count too (if a key is set). together.json remembers shown pairings for 7 days so they do not
   repeat right away. GET /togethermix?ar=…&ar=…[&day=…][&shuffle=1]: the tracks of a mix. */
var together = require('./together.js');
var TOGETHER_FILE = path.join(DATA_DIR, 'together.json'), TOGETHER_KEEP = 7;
function togetherLoad() { try { return JSON.parse(fs.readFileSync(TOGETHER_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function togetherSave(all) {
  var out = {};
  Object.keys(all).sort().slice(-TOGETHER_KEEP).forEach(function(d){ out[d] = all[d]; });
  try { mkdirs(DATA_DIR); fs.writeFileSync(TOGETHER_FILE + '.neu', JSON.stringify(out)); fs.renameSync(TOGETHER_FILE + '.neu', TOGETHER_FILE); }
  catch (e) { console.error('together.json: ' + e.message); }
}
/* similar artists of the anchors as {ak: {ak: true}} (Last.fm, otherwise Deezer/ListenBrainz); doLastfmApi caches them */
function togetherSimilar(g, cb) {
  var list = together.anchors(g), map = {}, left = list.length, done = false;
  function fin() { if (!done) { done = true; cb(map); } }
  if (!left) return fin();
  var timer = setTimeout(fin, 8000);                     /* a slow Last.fm does not hold up the page */
  list.forEach(function(a){
    doLastfmApi({method: 'artist.getsimilar', artist: a.ar, limit: 100}, function(c, d){
      var sim = d && d.similarartists && d.similarartists.artist;
      if (Array.isArray(sim)) {
        var m = map[a.ak] = {};
        sim.forEach(function(s){ if (s && s.name) m[plays.norm(s.name)] = true; });
      }
      if (--left === 0) { clearTimeout(timer); fin(); }
    });
  });
}
/* together.json: {day: {items: [mixes], seen: [keys of all pairings shown on that day]}};
   a day's mixes stay the same until you reroll */
function doTogether(query, cb) {
  var day = /^\d{4}-\d\d-\d\d$/.test(query.day || '') ? query.day : new Date().toISOString().slice(0, 10);
  var reroll = query.reroll === '1', all = togetherLoad(), today = all[day];
  if (today && !Array.isArray(today.items)) today = null;
  if (today && !reroll && today.items.length) return cb(200, {ok: true, items: today.items});
  gemsReady(function(g){
    if (!g) return cb(200, {ok: false, building: albumBuilding, items: []});
    togetherSimilar(g, function(sim){
      var avoid = {};
      Object.keys(all).forEach(function(d){ ((all[d] && all[d].seen) || []).forEach(function(k){ avoid[k] = true; }); });
      var rnd = together.seeded(day + (reroll ? ':' + Date.now() : ''));
      var items = together.build(g, {rnd: rnd, similar: sim, avoid: avoid});
      if (!items.length) items = together.build(g, {rnd: rnd, similar: sim});   /* everything shown already: then repeat */
      var seen = ((today && today.seen) || []).concat(items.map(function(it){ return it.key; }));
      all[day] = {items: items, seen: seen.filter(function(k, i){ return seen.indexOf(k) === i; }).slice(-60)};
      togetherSave(all);
      cb(200, {ok: true, items: items});
    });
  });
}
function doTogetherMix(query, cb) {
  var names = [].concat(query.ar || []).slice(0, 3).map(String);
  if (names.length < 2) return cb(400, {ok: false, error: 'at least two artists (ar) required'});
  var day = /^\d{4}-\d\d-\d\d$/.test(query.day || '') ? query.day : new Date().toISOString().slice(0, 10);
  gemsReady(function(g){
    if (!g) return cb(200, {ok: false, building: albumBuilding, items: []});
    var rnd = query.shuffle === '1' ? Math.random : together.seeded(day + '|' + names.map(plays.norm).sort().join('+'));
    cb(200, {ok: true, items: together.mix(g, names, {rnd: rnd, bad: mixExcluded()})});
  });
}

/* ---------- Ratings (ratings.js) ---------- */
/* POST /ratings {artist, album, tracks: [uri, …]} -> {ok, artist, album, tracks}; POST /rate {kind, v, name | uri, ar, al, ti} */
var ratingStore = new ratings.Store(path.join(DATA_DIR, 'ratings.json'));
/* never in a mix: "don't like" and NoMix in the comment (nomix.js); cached until ratings, list, tracks or analysis change */
var nomix = require('./nomix.js'), nomixStore = new nomix.Store(path.join(DATA_DIR, 'nomix.json')), mixEx = null;
/* album versions: only the version with the most stars (else the best quality) plays in a mix (versions.js) */
function mixExcluded() {
  var tl = libTracksLoad() || [], stamp = ratingStore.rev + ':' + nomixStore.rev + ':' + audioStore.status().at;
  var vg = (albumIdx && albumIdx.versions) || [];
  if (!mixEx || mixEx.tl !== tl || mixEx.stamp !== stamp || mixEx.vg !== vg) {
    var map = nomixStore.excluded(ratingStore.disliked(), tl, function(ar, ti, al){ return audioStore.get(ar, ti, al); });
    var rated = ratingStore.load().albums;
    var ver = versions.excluded(vg, tl, function(dir){ var r = Object.prototype.hasOwnProperty.call(rated, dir) && rated[dir]; return r ? r.v : 0; },
                                function(ti){ return duplicates.albumKey(ti, libcheck.artistKey); });
    var all = {};
    Object.keys(map).forEach(function(f){ all[f] = true; });
    Object.keys(ver).forEach(function(f){ all[f] = true; });
    mixEx = {tl: tl, stamp: stamp, vg: vg, map: all, base: map};
  }
  return mixEx.map;
}
/* the same without the album versions (e.g. a mix from given album folders) */
function mixExcludedBase() {
  mixExcluded();
  return mixEx.base;
}
function doRatings(body, cb) {
  if (Array.isArray(body.tracks) && body.tracks.length > MAX_ITEMS) return cb(400, {ok: false, error: 'too many tracks'});
  var out = ratingStore.get(body);
  out.ok = true;
  cb(200, out);
}
function doRate(body, cb) {
  var v;
  try { v = ratingStore.set(body); } catch (e) { return cb(500, {ok: false, error: 'saving failed'}); }
  if (v === null) return cb(400, {ok: false, error: 'invalid rating'});
  cb(200, {ok: true, v: v});
}

var SHELF_MIX = ['random', 'gems', 'ago', 'forgotten', 'never', 'oldfav'];
function doRandomMix(body, cb) {
  var many = Array.isArray(body.artists) ? body.artists.slice(0, 50).map(String) : [];
  var shelf = SHELF_MIX.indexOf(body.shelf) >= 0 ? body.shelf : '';
  var libF = body.lib !== undefined ? libstats.parse(body.lib) : null;     /* library page: tracks of the view (libstats.js) */
  if (body.lib !== undefined && !libF) return cb(400, {ok: false, error: 'invalid lib'});
  if (!shelf && !libF && !body.artist && !many.length && !(body.dirs && body.dirs.length)) return cb(400, {ok: false, error: 'artist, artists, dirs, lib or shelf missing'});
  albumsEnsure(function(list){
    var tl = libTracksLoad();
    if (!tl || !tl.length) return cb(200, {ok: false, building: albumBuilding, items: []});
    var n = Math.min(parseInt(body.n, 10) || 25, 100), bad = mixExcluded(), base = mixExcludedBase(), asked = {};
    [].concat(body.dirs || []).slice(0, 5000).forEach(function(d){ asked[String(d)] = true; });
    tl = tl.filter(function(t){                                        /* never "don't like" or NoMix in the dice mix */
      return !bad[t[2]] || (!base[t[2]] && asked[albums.albumDir(t[2])]);   /* another album version asked for by its folder */
    });
    function send(picked) {
      cb(200, {ok: true, items: picked.map(function(t){ return {f: t[2], ar: t[0], ti: t[1], al: t[4] || '', d: t[3] || 0}; })});
    }
    /* dice rules: at most 3 per artist (not on the artist page) and 2 per album (artist page 3),
       tracks played in the last 14 days only if there is too little otherwise */
    var pl = playStore.load(), now = Math.floor(Date.now() / 1000);
    var rules = {artist: body.artist ? 0 : 3, album: body.artist ? 3 : 2, recent: discover.recentFn(discoverStats(pl), now)};
    if (libF) {
      var li = list && libStatIndex(list);
      if (!li) return cb(200, {ok: false, building: true, items: []});
      return send(discover.mixCapped(libstats.select(li, libF).filter(function(r){ return !bad[r.t[2]]; }).map(function(r){ return r.t; }), n, rules));
    }
    if (shelf) {                                                        /* Discover row: tracks of the whole row */
      var extra = {};
      if (shelf === 'ago') {
        var tz = {w: parseInt(body.tzw, 10) || 0, s: parseInt(body.tzs, 10) || 0};
        extra.keys = {};
        plays.ago(pl, now, tz, 500, 'track').items.forEach(function(it){ extra.keys[plays.norm(it.ar) + '|' + plays.norm(it.ti)] = true; });
      }
      var kind = body.kind === 'artist' || body.kind === 'album' ? body.kind : '';
      if (kind && shelf !== 'random' && shelf !== 'ago') {           /* artists/albums tab: tracks of the row's artists or albums */
        if (shelf !== 'gems') {
          var shKeys = discover.shelfKeys(shelf, kind, kind === 'artist' ? albums.artists(list || []) : list || [], discoverStats(pl), now);
          var gp = discover.groupPool(tl, list, kind, shKeys);
          if (gp.length) return send(discover.mixCapped(gp, n, rules));   /* otherwise (album list still being built) as in the tracks tab */
        } else return gemsReady(function(g){
          if (!g) return cb(200, {ok: false, building: albumBuilding, items: []});
          var gk = {};
          gems.pick(g, kind, 100).forEach(function(it){ gk[kind === 'artist' ? plays.norm(it.ar) : it.dir] = true; });
          send(discover.mixCapped(discover.groupPool(tl, list, kind, gk), n, rules));
        });
      }
      if (shelf !== 'gems') return send(discover.mixCapped(discover.shelfPool(shelf, tl, discoverStats(pl), now, extra), n, rules));
      return gemsReady(function(g){
        if (!g) return cb(200, {ok: false, building: albumBuilding, items: []});
        extra.files = {};
        gems.pick(g, 'track', 100).forEach(function(it){ extra.files[it.f] = true; });
        send(discover.mixCapped(discover.shelfPool('gems', tl, null, now, extra), n, rules));
      });
    }
    var pool = discover.mixPool(tl, list, {artist: body.artist, artists: many, dirs: [].concat(body.dirs || []).slice(0, 5000)});
    if (body.match) {                                                   /* mood/style page: only tracks that match themselves */
      var mq = url.parse('?' + String(body.match).slice(0, 1000), true).query, mc = moodmix.parse(mq);
      var mIdx = moodmix.index(moodCollector), mQ = {moods: mc.moods, styles: mc.styles, emin: mq.emin ? mc.emin : 0, emax: mq.emax ? mc.emax : 0};
      /* tracks where the chosen mood/style is the strongest one; too few for the mix: all of them, filled up with
         tracks that carry it further back in their list */
      var hits = moodalbums.tracksMatching(mIdx, mQ, true), main = pool.filter(function(t){ return hits[relUri(t[2])]; });
      if (main.length < n) {
        var anyHits = moodalbums.tracksMatching(mIdx, mQ), rest = pool.filter(function(t){ return anyHits[relUri(t[2])] && !hits[relUri(t[2])]; });
        if (rest.length) {
          var first = discover.mixCapped(main, main.length, rules);
          return send(discover.sample(first.concat(discover.mixCapped(rest, n - first.length, rules)), n));
        }
      }
      if (main.length) pool = main;
    }
    send(many.length ? discover.mixBalanced(pool, n, list, null, rules.recent) : discover.mixCapped(pool, n, rules));   /* similar artists: evenly */
  });
}

/* GET /plays/resolve?artist=…&title=…: local file for a track from the history (e.g. imported from Last.fm) */
function doResolve(query, cb) {
  var artist = String(query.artist || '').trim(), title = String(query.title || '').trim();
  if (!artist || !title) return cb(400, {ok: false, error: 'artist and title required'});
  function find(how, done) {
    mpcList(['-f', '%file%', how, 'artist', artist, 'title', title], {timeout: 15000, maxBuffer: 4 * 1024 * 1024}, function(e, out){
      done(e ? [] : String(out).split('\n').filter(Boolean));
    });
  }
  find('find', function(hits){
    if (hits.length) return cb(200, {ok: true, file: hits[0]});
    find('search', function(more){
      var want = plays.norm(title);
      var exact = more.filter(function(f){ return plays.norm(path.basename(f).replace(/\.[^.]+$/, '')).indexOf(want) >= 0; });
      cb(200, {ok: true, file: exact[0] || more[0] || null});
    });
  });
}

function doLastfm(body, cb) {
  var a = body.action;
  if (a === 'connect') return lfm.connect(function(e, u){ cb(200, e ? {ok: false, error: e} : {ok: true, url: u}); });
  if (a === 'finish') return lfm.finish(function(e){
    if (e) return cb(200, {ok: false, error: e});
    if (!lfm.state.importedTo) lfm.importAll();          /* fetch the history right away on first connect */
    cb(200, {ok: true, status: lfm.status()});
  });
  if (a === 'disconnect') { lfm.disconnect(); return cb(200, {ok: true, status: lfm.status()}); }
  if (a === 'import') {
    if (!lfm.state.user) return cb(200, {ok: false, error: 'Connect to Last.fm first'});
    lfm.importAll();
    return cb(200, {ok: true, status: lfm.status()});
  }
  if (a === 'send') { lfm.flush(); return cb(200, {ok: true, status: lfm.status()}); }
  if (a === 'lbSend') { lbz.flush(); return cb(200, {ok: true, listenbrainz: lbz.status()}); }
  if (a === 'lbImport') {                                 /* history from ListenBrainz (e.g. Apple Music plays uploaded there) */
    if (!lbz.importRun && !lbz.importAll()) return cb(200, {ok: false, error: 'ListenBrainz token missing or not valid', listenbrainz: lbz.status()});
    return cb(200, {ok: true, listenbrainz: lbz.status()});
  }
  if (a === 'lbCheck') return lbz.check(function(){ lbz.flush(); cb(200, {ok: true, listenbrainz: lbz.status()}); }, true);
  cb(400, {ok: false, error: 'unknown action'});
}

/* GET /artistimage?name=…: artist photo (Deezer, stored on the player under artists/); 404 without photo */
var artistimg = require('./artistimg.js');
/* at most 10,000 photos (usually about 300 MB, never more than 500 MB): older ones are deleted and loaded again when needed */
var artistImages = new artistimg.Store(path.join(DATA_DIR, 'artists'), {max: 10000, maxBytes: 500 * 1024 * 1024});
function sendBusy(res) { res.writeHead(503, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Retry-After': '5'}); res.end(); }

/* with a Wikipedia article chosen by hand (/wikilink) the photo from that article, not Deezer's (which may show another
   band of the same name); stored under artists-wiki/ per link. WIKI_URL: other address in place of https://xx.wikipedia.org (tests) */
var wikiImages = new artistimg.Store(path.join(DATA_DIR, 'artists-wiki'), {lookup: wikiImageLookup, noneTtl: 7 * 86400000, max: 2000, maxBytes: 200 * 1024 * 1024});
function wikiImageLookup(u, cb) {
  var m = /^https:\/\/([a-z0-9-]+)\.wikipedia\.org\/wiki\/(.+)$/.exec(String(u));
  if (!m) return cb(null);
  var base = process.env.WIKI_URL || 'https://' + m[1] + '.wikipedia.org';
  coversearch.fetchUrl(base + '/api/rest_v1/page/summary/' + encodeURIComponent(decodeURIComponentSafe(m[2])), 256 * 1024, function(e, r){
    if (e) return cb(null, !/^HTTP 404$/.test(e.message));
    var j;
    try { j = JSON.parse(r.body.toString('utf8')); } catch (x) { return cb(null, true); }
    var o = j && j.originalimage, th = j && j.thumbnail;
    /* large originals (several MB): the 960 px thumbnail instead */
    var img = o && o.source && (!o.width || o.width <= 1600) ? o.source
            : th && th.source ? String(th.source).replace(/\/\d+px-([^/]+)$/, '/960px-$1') : '';
    if (!img || !/\.(jpe?g|png)$/i.test(img.split('?')[0])) return cb(null);          /* SVG logos and the like: no photo */
    coversearch.image(img, function(e2, im){ cb(e2 ? null : im.body, !!e2); });
  });
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

function doArtistImage(query, res) {
  var name = String(query.name || '').trim();
  if (!name || name.length > 200) return send(res, 400, {ok: false, error: 'name missing'});
  var all = readWikiLinks(), own = Object.prototype.hasOwnProperty.call(all, wikiKey(name)) ? String(all[wikiKey(name)]) : '';
  (own ? wikiImages : artistImages).get(own || name, function(e, buf){
    if (e === 'busy') return sendBusy(res);
    if (!buf) { res.writeHead(404, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=3600'}); return res.end(); }
    res.writeHead(200, {'Content-Type': buf[0] === 0x89 ? 'image/png' : 'image/jpeg', 'Content-Length': buf.length,
                        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=2592000'});
    res.end(buf);
  });
}

/* Web radio: GET /radiocover?artist=…&title=… (cover for the current track) and GET /stationlogo?name=…[&url=…] (station logo);
   both stored on the player under radio-covers/ and stations/; 404 without image */
var radio = require('./radio.js');
var radioCovers = new artistimg.Store(path.join(DATA_DIR, 'radio-covers'), {lookup: radio.songLookup, noneTtl: 7 * 86400000, max: 3000, maxBytes: 300 * 1024 * 1024});
var stationLogos = new artistimg.Store(path.join(DATA_DIR, 'stations'), {lookup: radio.logoLookup, noneAfter: radio.LOGO_SEARCH_SINCE, max: 1000, maxBytes: 100 * 1024 * 1024});

function sendImage(res, buf) {
  var type = buf && radio.mime(buf);
  if (!type) { res.writeHead(404, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}); return res.end(); }   /* may be learned right afterwards */
  res.writeHead(200, {'Content-Type': type, 'Content-Length': buf.length, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=2592000'});
  res.end(buf);
}
function doRadioCover(query, res) {
  var artist = String(query.artist || '').trim(), title = String(query.title || '').trim();
  if (!artist || !title || artist.length + title.length > 300) return send(res, 400, {ok: false, error: 'artist and title required'});
  radioCovers.get(artist + '\n' + title, function(e, buf){ if (e === 'busy') sendBusy(res); else sendImage(res, buf); });
}
/* GET /albumcover?artist=…&album=…: cover of an album outside the library (history from Last.fm/ListenBrainz/Apple Music,
   imported plays under another album name); stored under album-covers/, 404 without image (the interface then shows a plain record) */
var albumCovers = new artistimg.Store(path.join(DATA_DIR, 'album-covers'), {lookup: radio.albumLookup, noneTtl: 7 * 86400000, max: 5000, maxBytes: 300 * 1024 * 1024});
function doAlbumCover(query, res) {
  var artist = String(query.artist || '').trim(), album = String(query.album || '').trim();
  if (artist === 'Verschiedene' || /^various( artists)?$/i.test(artist)) artist = '';
  if (!album || artist.length + album.length > 300) return send(res, 400, {ok: false, error: 'album required'});
  albumCovers.get(artist + '\n' + album, function(e, buf){ if (e === 'busy') sendBusy(res); else sendImage(res, buf); });
}
function doStationLogo(query, res) {
  var name = String(query.name || '').trim(), u = String(query.url || '').trim();
  if (!name || name.length > 200 || u.length > 1000) return send(res, 400, {ok: false, error: 'name missing'});
  stationLogos.get(name, function(e, buf){ if (e === 'busy') sendBusy(res); else sendImage(res, buf); }, u);
}

/* GET /sysinfo[?full=1]: system values for the "System" page (sysinfo.js) */
var sysinfo = require('./sysinfo.js');
var sysInfo = new sysinfo.Sysinfo({file: path.join(DATA_DIR, 'sysinfo.json')});
/* GET /playback: crossfade, ReplayGain, normalization, AutoDJ automation; POST /playback {crossfade?, replaygain?} */
var playback = require('./playback.js');
function mpdOne(cmd, cb) { libcheck.mpdCommand({host: MPD_HOST, port: MPD_PORT, timeout: 5000}, cmd, cb); }
var rgauto = require('./rgauto.js');                    /* ReplayGain "Automatic": album or track gain depending on the queue */
/* Volumio's queue and position for "Automatic" (Volumio 2 gives MPD only the current track) */
function volumioQueue(cb) {
  playerState(function(e, st){
    if (e || !st || typeof st.position !== 'number') return cb(e || new Error('no position'));
    playerQueue(function(e2, q){
      if (e2 || !q || !Array.isArray(q.queue)) return cb(e2 || new Error('no queue'));
      cb(null, {pos: st.position, random: !!st.random, items: q.queue});
    });
  });
}
var rgAuto = new rgauto.RgAuto({file: path.join(DATA_DIR, 'replaygain.json'), mpd: mpdOne, queue: volumioQueue,
  restore: playerIsMpd(),                               /* Mac: MPD forgets the mode on every start (Volumio keeps its own) */
  idle: function(onChange){ return rgauto.mpdIdle(MPD_HOST, MPD_PORT, function(connected){ onChange(connected); xfAuto.check(); if (hdcdAuto) hdcdAuto.check(); watchPlayerSoon(); }); }});
var xfauto = require('./xfauto.js');                    /* crossfade "Automatic": off inside an album, on for mixes */
var xfAuto = new xfauto.XfAuto({file: path.join(DATA_DIR, 'crossfade.json'), mpd: mpdOne,
  edges: function(s){ var e = audioStore.get(s.artist, s.title, s.album); return e && e.ed; }});   /* length per transition from the analysis */
var playCtl = new playback.Playback({mpd: mpdOne, rg: rgAuto, xf: xfAuto});
/* gain for radio, streaming and files without ReplayGain tags (replaygain_missing_preamp), in every answer.
   On the Mac in its own mpd.conf (macaudio.js). With Volumio through the Xplorio plugin (XPLORIO_PLUGIN, set by the
   plugin): it adds the line to Volumio's mpd.conf by Volumio's interface for plugins (plugin/index.js, restApi);
   without the plugin (installed by hand, old plugin) the choice is not offered */
function preampViaPlugin() { return !playerIsMpd() && !!process.env.XPLORIO_PLUGIN; }
function volumioPlugin(data, ms, cb) {
  var done = false, body = JSON.stringify({endpoint: 'xplorio', data: data});
  function finish(e, j) { if (!done) { done = true; cb(e, j); } }
  var opts = url.parse(VOLUMIO_URL + '/api/v1/pluginEndpoint');
  opts.method = 'POST'; opts.headers = {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)};
  var req = http.request(opts, function(res){
    var text = '';
    res.setEncoding('utf8');
    res.on('data', function(d){ text += d; if (text.length > 65536) { req.abort(); finish(new Error('response too large')); } });
    res.on('end', function(){
      var j = null;
      try { j = JSON.parse(text); } catch (e) { return finish(e); }
      var r = j && j.data && typeof j.data.ok === 'boolean' ? j.data : null;
      finish(r ? null : new Error('noplugin'), r);
    });
  });
  req.setTimeout(ms, function(){ req.abort(); finish(new Error('timeout')); });
  req.on('error', finish);
  req.end(body);
}
function withPreamp(r, cb) {
  if (r && r.ok && onLocal() && MAC_MPD_CONF) { r.missingPreamp = macaudio.missingPreamp(macAudio.conf()); r.missingPreamps = macaudio.PREAMPS; }
  if (!r || !r.ok || !preampViaPlugin()) return cb(r);
  volumioPlugin({action: 'preamp'}, 5000, function(e, p){
    if (!e && p.ok && p.hook) { r.missingPreamp = p.missingPreamp; r.missingPreamps = p.missingPreamps; r.preampByHand = !!p.byHand; }
    cb(r);
  });
}
function doPlaybackGet(query, cb) {
  playCtl.read(function(r){ withPreamp(r, function(r2){ cb(r.ok ? 200 : 503, r2); }); });
}
function doPlaybackSet(body, cb) {
  if (!body || body.missingPreamp === undefined) return playCtl.set(body, function(c, r){ withPreamp(r, function(r2){ cb(c, r2); }); });
  var mac = onLocal() && MAC_MPD_CONF;
  if (!mac && !preampViaPlugin()) return cb(400, {ok: false, error: 'conf'});
  var bad = authFail(body);
  if (bad) return cb(200, {ok: false, error: bad});
  var db = parseInt(body.missingPreamp, 10) || 0;
  if (!mac) {                       /* Volumio: the plugin rebuilds mpd.conf, restarts MPD and sets the ReplayGain mode again */
    return volumioPlugin({action: 'preamp', db: db}, 60000, function(e, p){
      if (e) return cb(200, {ok: false, error: 'mpd'});
      if (!p.ok) return cb(200, {ok: false, error: /^(value|restart|busy|byhand)$/.test(p.error) ? p.error : 'mpd'});
      doPlaybackGet({}, cb);
    });
  }
  /* MPD restarts with the new mpd.conf; the ReplayGain mode set at runtime is set again afterwards */
  mpdOne('replay_gain_status', function(e, rg){
    var mode = !e && rg && rg.replay_gain_mode;
    macAudio.setMissingPreamp(db, function(err){
      if (err) return cb(200, {ok: false, error: /^(value|restart|busy)$/.test(err.message) ? err.message : 'mpd'});
      if (!mode) return doPlaybackGet({}, cb);
      mpdOne('replay_gain_mode ' + mode, function(){ doPlaybackGet({}, cb); });
    });
  });
}
/* ReplayGain and MQA tags of the playing file: one Python call per file and change, shared by /replaygain and /mqa and by
   all devices (each asks at every track change). Key: path, stamp: size and modification time (saved tags count as new) */
var rgTags = new Map(), RG_TAGS_MAX = 200, rgWaiting = {};
function fileRgTags(full, cb) {
  fs.stat(full, function(e, st){
    if (e) return cb({ok: false, error: e.code});
    var stamp = st.size + ':' + st.mtime.getTime(), hit = rgTags.get(full);
    if (hit && hit.stamp === stamp) return cb(hit.p);
    var key = full + '|' + stamp;
    if (rgWaiting[key]) return rgWaiting[key].push(cb);   /* the same file asked at the same time: one Python call */
    rgWaiting[key] = [cb];
    runPy({op: 'replaygain', path: full}, function(p){
      if (p.ok) {
        rgTags.delete(full);
        if (rgTags.size >= RG_TAGS_MAX) rgTags.delete(rgTags.keys().next().value);
        rgTags.set(full, {stamp: stamp, p: p});
      }
      var list = rgWaiting[key]; delete rgWaiting[key];
      list.forEach(function(f){ f(p); });
    });
  });
}
/* GET /replaygain?uri=: gain MPD applies to this file (player view), {ok, mode, gain: {mode, db} | null, unused (off: the gain
   "Automatic" would apply, VU meter)} */
function doReplayGain(query, cb) {
  var r = resolveUri(query.uri);
  if (!r || r.missing) return cb(200, {ok: true, mode: null, gain: null});
  playCtl.gain(function(done){
    fileRgTags(r.full, function(p){ done(p.ok ? null : new Error(p.error), p); });
  }, function(o){ cb(o.ok ? 200 : 503, o); }, true);
}
/* GET /signalpath?uri=: what happens to the music between the file and the sound output (player view, badge
   "Bit-perfect"): MPD status, outputs and mpd.conf, ReplayGain of this file (tags/signalpath.js; judged in the browser) */
var signalpath = require('./signalpath.js'), hiresauth = require('./hiresauth.js');
function doSignalPath(query, cb) {
  var r = resolveUri(query.uri);
  signalpath.collect({
    fields: mpdOne,
    lines: function(cmds, done){ remote.mpd(MPD_HOST, MPD_PORT, cmds, done); },
    confText: function(){ try { return fs.readFileSync(MPD_CONF, 'utf8'); } catch (e) { return null; } },
    normalization: function(){ return playback.normalization({mpdConf: MPD_CONF, volumioMpd: '/data/configuration/music_service/mpd/config.json'}); },
    hw: function(){ return process.platform === 'linux' ? signalpath.hwStreams() : null; },   /* Linux, Volumio: what the card gets */
    hr: function(song, st){ try { return hiresauth.forSong(audioStore, song, st); } catch (e) { return null; } },   /* quality panel */
    hrWhy: function(song){ try { return hiresauth.whyForSong(audioStore, song); } catch (e) { return ''; } },
    gain: r && !r.missing ? function(done){
      playCtl.gain(function(fin){ fileRgTags(r.full, function(p){ fin(p.ok ? null : new Error(p.error), p); }); }, done);
    } : null
  }, function(o){ cb(o.ok ? 200 : 503, o); });
}
/* POST /applemusic {tracks: [{artist, title, album}]} or {items: [Xplorio items]} -> {ok, tracks: [{id, artist, title, album}], of}: Apple Music entries
   via the iTunes search (hidden test, tags/applemusic.js) */
var applemusic = require('./applemusic.js');
var AM_FILE = path.join(DATA_DIR, 'applemusic-ids.json'), AM_MAX_ENTRIES = 50000, amData = null, amDirty = false;
function amCache() {                                     /* found Apple Music IDs (and misses), kept for good */
  if (!amData) { try { amData = JSON.parse(fs.readFileSync(AM_FILE, 'utf8')); } catch (e) { amData = {}; } }
  if (!amData || typeof amData !== 'object' || Array.isArray(amData)) amData = {};
  return {
    get: function(k){ return Object.prototype.hasOwnProperty.call(amData, k) ? amData[k] : null; },
    set: function(k, v){ if (Object.keys(amData).length < AM_MAX_ENTRIES || Object.prototype.hasOwnProperty.call(amData, k)) { amData[k] = v; amDirty = true; } }
  };
}
function amCacheSave() {
  if (!amDirty) return;
  amDirty = false;
  var tmp = AM_FILE + '.tmp';
  fs.writeFile(tmp, JSON.stringify(amData), function(e){ if (!e) fs.rename(tmp, AM_FILE, function(){}); });
}
function doAppleMusic(body, cb) {
  function go(tracks) { applemusic.resolve(tracks, function(list){ amCacheSave(); cb(200, {ok: true, tracks: list, of: tracks.length}); }, amCache()); }
  if (Array.isArray(body && body.items)) {               /* "Apple Music" mode: Xplorio items (albums, folders, …) */
    return applemusic.expand(body.items, function(cmds, done){ remote.mpd(MPD_HOST, MPD_PORT, cmds, done); }, go);
  }
  go(Array.isArray(body && body.tracks) ? body.tracks : []);
}

/* GET /mqa?uri=: is this FLAC an MQA file (its tags), {ok, mqa: {orig: 192000|null} | null}; same cache as /replaygain */
function doMqa(query, cb) {
  var r = resolveUri(query.uri);
  if (!r || r.missing || !/\.flac$/i.test(r.full)) return cb(200, {ok: true, mqa: null});
  fileRgTags(r.full, function(p){
    if (!p.ok) return cb(200, {ok: false, mqa: null});
    cb(200, {ok: true, mqa: p.mqa || null});
  });
}

/* GET /hdcd?uri=: does the folder of this file carry HDCD codes (hdcdprobe.js, background probe)?
   {ok, hdcd: {r: 1 (no effect) | 2 (peak extend or gain adjustment), pe, gain} | null, probed: false while not probed yet,
    dec: true while MPD decodes it (Mac: hdcdauto.js)} */
function doHdcd(query, cb) {
  var rel = String(query.uri || '').replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, '');
  var info = rel ? hdcdScan.info(path.dirname(rel)) : null;
  cb(200, {ok: true, hdcd: info && info.r > 0 ? info : null, probed: !!info, dec: hdcdDecoding(rel)});
}
function hdcdDecoding(rel) { return typeof hdcdAuto !== 'undefined' && !!hdcdAuto && hdcdAuto.decoding(rel); }

/* GET /bitrate?uri=: average bitrate of a lossy file for the player view, {ok, kbps: 320|null, vbr: bool}.
   Read from the file (MP3 Xing header, Ogg nominal, …): Volumio's getState has none for files, MPD's status only the
   bitrate of the moment. One Python call per file, cached like the ReplayGain tags (key: path, size, modification time) */
var LOSSY_EXT_RE = /\.(mp3|mp2|m4a|mp4|m4b|aac|ogg|oga|opus|wma)$/i;
var brCache = new Map(), BR_CACHE_MAX = 200, brWaiting = {};
/* GET /m4acodec?uri=… -> {ok, codec: 'alac'|'aac'|…|null, bits, rate}: codec of an m4a read on the player itself
   (tags/m4aprobe.js). The browser's own probe needs the file under /music/…, which only Volumio's web server offers;
   on the Mac, Linux and Windows the page asks here first. */
var M4A_EXT_RE = /\.(m4a|mp4|m4b)$/i;
function doM4aCodec(query, cb) {
  var r = resolveUri(query.uri, M4A_EXT_RE);
  if (!r || r.missing) return cb(200, {ok: true, codec: null});
  m4aprobe.probe(r.full, function(c){
    cb(200, c ? {ok: true, codec: c.codec, bits: c.bits || 0, rate: c.rate || 0} : {ok: true, codec: null});
  });
}
function doBitrate(query, cb) {
  var r = resolveUri(query.uri, LOSSY_EXT_RE);
  if (!r || r.missing) return cb(200, {ok: true, kbps: null, vbr: false});
  fs.stat(r.full, function(e, st){
    if (e) return cb(200, {ok: false, kbps: null, vbr: false});
    var stamp = st.size + ':' + st.mtime.getTime(), hit = brCache.get(r.full);
    if (hit && hit.stamp === stamp) return cb(200, hit.o);
    var key = r.full + '|' + stamp;
    if (brWaiting[key]) return brWaiting[key].push(cb);
    brWaiting[key] = [cb];
    runPy({op: 'bitrate', path: r.full}, function(p){
      var o = {ok: !!p.ok, kbps: p.ok && p.kbps > 0 ? p.kbps : null, vbr: !!(p.ok && p.vbr)};
      if (p.ok) {
        brCache.delete(r.full);
        if (brCache.size >= BR_CACHE_MAX) brCache.delete(brCache.keys().next().value);
        brCache.set(r.full, {stamp: stamp, o: o});
      }
      var list = brWaiting[key]; delete brWaiting[key];
      list.forEach(function(f){ f(200, o); });
    });
  });
}

function doSysinfo(query, res) {
  sysInfo.report(query.full === '1', function(r){ send(res, 200, r); });
}
/* GET /warnings: drive errors, drive gone, memory, drive space (syswarn.js); POST /warnings {read: [id …] | 'all'} */
var syswarn = require('./syswarn.js');
var sysWarn = new syswarn.Warnings({file: path.join(DATA_DIR, 'syswarn.json'), sys: sysInfo});
function doWarningsRead(body, cb) {
  var ids = body && body.read;
  if (ids !== 'all' && !(Array.isArray(ids) && ids.length <= 100)) return cb(400, {ok: false, error: 'read missing'});
  sysWarn.markRead(ids);
  cb(200, sysWarn.list());
}

/* GET /services: state of the player services; POST /service {unit, action}: restart */
/* actions only with password (adminpass.js): POST /servicelogin {password} -> {token}, the device sends the token along */
var servicesMod = require('./services.js'), svc = new servicesMod.Services();   /* not "services": that name is the function below */
var SELF_UNIT = 'xplorio-tags';                                 /* the plugin's unit of this service */
var adminpass = require('./adminpass.js'), adminAuth = new adminpass.Auth(DATA_DIR);
/* on the Mac (Xplorio.app) the program's own services instead (macservices.js); password only if one is set */
var macservices = require('./macservices.js'), macSvc = null, TAGS_STARTED = Date.now();
function onMac() { return process.platform === 'darwin' && playerIsMpd(); }
function onWin() { return process.platform === 'win32' && playerIsMpd(); }   /* Xplorio4Win (tools/win/xplorio-start.ps1) */
/* Xplorio4Linux (tools/linux/install.sh): only with XPLORIO_LINUX from its systemd services, so Volumio (also Linux) and
   setups made by hand stay as they are */
function onLinux() { return process.platform === 'linux' && !!process.env.XPLORIO_LINUX && playerIsMpd(); }
/* systemctl, or without systemd (Alpine with OpenRC …) its stand-in tools/linux/xplorio-svc.sh that install.sh names */
var SYSTEMCTL = process.env.XPLORIO_SYSTEMCTL || 'systemctl';
function onLocal() { return onMac() || onWin() || onLinux(); }   /* Xplorio as a program on this computer, without Volumio */
var linuxservices = require('./linuxservices.js'), linuxSvc = null;
var winservices = require('./winservices.js'), winSvc = null;
function services() {
  if (onWin()) {                                         /* Xplorio4Win: MPD, tag service, web server, bridge */
    if (!winSvc) winSvc = new winservices.WinServices({
      mpdPort: MPD_PORT, webPort: parseInt(process.env.XPLORIO_WEB_PORT, 10) || 4040, tagsStarted: TAGS_STARTED,
      runDir: process.env.XPLORIO_RUN || '', appDir: process.env.XPLORIO_APP || path.join(__dirname, '..'),
      logDir: process.env.XPLORIO_SUPPORT ? path.join(process.env.XPLORIO_SUPPORT, 'logs') : '',
      mpdRestart: function(cb){ macAudio.o.restart(cb); },
      rotel: {on: function(){ return rotelWanted() || marantzBridge.wanted(); }, since: function(){ return rotelBridge.since || marantzBridge.since; },
              restart: function(){ rotelBridge.restart(); marantzBridge.restart(); }}
    });
    return winSvc;
  }
  if (onLinux()) {                                       /* Xplorio4Linux: systemd services of the user */
    if (!linuxSvc) linuxSvc = new linuxservices.LinuxServices({
      tagsStarted: TAGS_STARTED, mpdPort: MPD_PORT, webPort: parseInt(process.env.XPLORIO_WEB_PORT, 10) || 4040, systemctl: SYSTEMCTL,
      noSystemd: !!process.env.XPLORIO_SYSTEMCTL, mpdRestart: function(cb){ macAudio.o.restart(cb); },
      rotel: {on: function(){ return rotelWanted() || marantzBridge.wanted(); }, since: function(){ return rotelBridge.since || marantzBridge.since; },
              restart: function(){ rotelBridge.restart(); marantzBridge.restart(); }}
    });
    return linuxSvc;
  }
  if (!onMac()) return svc;
  if (!macSvc) macSvc = new macservices.MacServices({
    mpdPort: MPD_PORT, webPort: parseInt(process.env.XPLORIO_WEB_PORT, 10) || 4040, tagsStarted: TAGS_STARTED,
    runDir: process.env.XPLORIO_RUN || '', script: path.join(__dirname, '..', 'mac', 'xplorio-services.sh'),
    mpdRestart: function(cb){ macAudio.o.restart(cb); },
    rotel: {on: function(){ return rotelWanted(); }, since: function(){ return rotelBridge.since; }, restart: function(){ rotelBridge.restart(); }}
  });
  return macSvc;
}
function doServices(query, cb) { services().status(function(r){ r.pw = adminAuth.isSet(); cb(r.ok ? 200 : 500, r); }); }
function doService(body, cb) {
  if (onLocal()) {
    if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
    return services().act(String(body.unit || ''), String(body.action || ''), SELF_UNIT, cb);
  }
  if (!adminAuth.isSet()) return cb(200, {ok: false, error: 'unset'});
  if (!adminAuth.check(body.token)) return cb(200, {ok: false, error: 'auth'});
  svc.act(String(body.unit || ''), String(body.action || ''), SELF_UNIT, cb);
}
/* POST /power {action: reboot|poweroff, token}: password only if one is set (Volumio itself never asks).
   Xplorio4Linux: {action: 'quit'} ends Xplorio (MPD, tag service, web server: systemctl --user stop xplorio.target);
   reboot and poweroff switch the computer off through linuxservices.js (sudo/doas rule of install.sh --power) */
function doPower(body, cb) {
  if (onLinux() && (body.action === 'poweroff' || body.action === 'reboot')) {
    if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
    return services().power(String(body.action), cb);
  }
  if (onLinux() && body.action === 'quit') {
    if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
    cb(200, {ok: true});
    console.error('Xplorio: quit from the System page');
    return setTimeout(function(){
      cp.execFile(SYSTEMCTL, ['--user', '--no-block', 'stop', 'xplorio.target'], {timeout: 10000}, function(e){ if (e) console.error('quit failed: ' + e.message); });
    }, 500);
  }
  if (onLocal()) return cb(400, {ok: false, error: 'not allowed'});   /* the Mac is not switched off from here */
  if (authFail(body)) return cb(200, {ok: false, error: authFail(body)});
  svc.power(String(body.action || ''), cb);
}
/* POST /logs {source, lines: 50|100|300, token}: last lines of a log (tags/logs.js), without source only the sources;
   password only if one is set */
var logs = require('./logs.js'), CRASH_LOG = path.join(DATA_DIR, 'crash.log'), logReader = new logs.Logs({files: {crashes: CRASH_LOG}, mac: macLogFiles()});
/* Xplorio4Mac (XPLORIO_RUN from xplorio-services.sh): no journal, the log files in ~/Library/Logs/Xplorio instead, and MPD's
   own log (log_file in its mpd.conf); mpd.log there only holds what MPD prints while starting */
function macLogFiles() {
  if (!process.env.XPLORIO_RUN) return null;
  var win = process.platform === 'win32' && process.env.XPLORIO_SUPPORT;   /* Xplorio4Win: logs\ next to its data */
  var dir = process.env.XPLORIO_LOG || (win ? path.join(process.env.XPLORIO_SUPPORT, 'logs') : path.join(process.env.HOME || require('os').homedir(), 'Library', 'Logs', 'Xplorio'));
  var conf = process.env.MPD_CONF || '', own = '';
  if (conf) {
    try {
      var m = /^\s*log_file\s+"([^"]+)"/m.exec(fs.readFileSync(conf, 'utf8'));
      if (m && m[1] !== 'syslog') own = m[1].replace(/^~(?=\/)/, process.env.HOME || '');
    } catch (e) { /* no mpd.conf: only the start output */ }
  }
  return {web: path.join(dir, 'web.log'), mpd: own || path.join(dir, 'mpd.log'), mpdstart: win ? path.join(dir, 'mpd-start.log') : own ? path.join(dir, 'mpd.log') : '', 'tag-service': path.join(dir, 'tags.log')};
}
function doLogs(body, cb) {
  if (body.source && authFail(body)) return cb(200, {ok: false, error: authFail(body), sources: logReader.sources()});
  logReader.read(String(body.source || ''), body.lines, cb);
}
function doServiceLogin(body, cb) {
  adminAuth.login(String(body.password || '').slice(0, 200), Date.now(), function(r){ cb(200, r); });
}

/* GET /lyricsoffset?key=… -> {ok, ms}; POST /lyricsoffset {key, ms}: offset of the synced lyrics per track
   (in ms, positive = text comes later), shared by all devices in lyrics-offsets.json */
var OFFSET_FILE = path.join(DATA_DIR, 'lyrics-offsets.json');
var OFFSET_MAX = 10000;          /* tracks with their own lyrics offset; more are refused */
function readOffsets() { try { return JSON.parse(fs.readFileSync(OFFSET_FILE, 'utf8')) || {}; } catch (e) { return {}; } }

/* "No Sync" per file (uri, e.g. a live or maxi version with other timing than the lyrics from LRCLIB): the lines are
   shown as plain text, Art shows none; in lyrics-nosync.json as {uri: 1}. GET ?…&uri=… also answers nosync. */
var NOSYNC_FILE = path.join(DATA_DIR, 'lyrics-nosync.json');
function readNoSync() { try { return JSON.parse(fs.readFileSync(NOSYNC_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function doNoSyncSet(body, cb) {
  var uri = String(body.uri || ''), on = !!body.nosync;
  if (!uri || uri.length > 1000) return cb(400, {ok: false, error: 'invalid uri'});
  var all = readNoSync();
  if (on && !Object.prototype.hasOwnProperty.call(all, uri) && Object.keys(all).length >= OFFSET_MAX) return cb(400, {ok: false, error: 'too many files'});
  if (on) all[uri] = 1; else delete all[uri];
  try { mkdirs(DATA_DIR); fs.writeFileSync(NOSYNC_FILE + '.neu', JSON.stringify(all)); fs.renameSync(NOSYNC_FILE + '.neu', NOSYNC_FILE); }
  catch (e) { return cb(500, {ok: false, error: e.message}); }
  cb(200, {ok: true, nosync: on});
}

function doOffsetGet(query, cb) {
  var key = String(query.key || ''), uri = String(query.uri || '');
  if ((!key && !uri) || key.length > 400 || uri.length > 1000) return cb(400, {ok: false, error: 'key missing'});
  var all = key ? readOffsets() : {};
  cb(200, {ok: true, ms: Object.prototype.hasOwnProperty.call(all, key) ? Number(all[key]) || 0 : 0,
           nosync: !!uri && Object.prototype.hasOwnProperty.call(readNoSync(), uri)});
}
function doOffsetSet(body, cb) {
  if (body.nosync !== undefined) return doNoSyncSet(body, cb);
  var key = String(body.key || ''), ms = Math.round(Number(body.ms) || 0);
  if (!key || key.length > 400 || Math.abs(ms) > 600000) return cb(400, {ok: false, error: 'invalid key or ms'});
  var all = readOffsets();
  if (ms && !Object.prototype.hasOwnProperty.call(all, key) && Object.keys(all).length >= OFFSET_MAX) return cb(400, {ok: false, error: 'too many offsets'});
  if (ms) all[key] = ms; else delete all[key];
  try { mkdirs(DATA_DIR); fs.writeFileSync(OFFSET_FILE + '.neu', JSON.stringify(all)); fs.renameSync(OFFSET_FILE + '.neu', OFFSET_FILE); }
  catch (e) { return cb(500, {ok: false, error: e.message}); }
  cb(200, {ok: true, ms: ms});
}

/* GET /wikilink?artist=… -> {ok, url}; POST /wikilink {artist, url}: the Wikipedia article chosen by hand for an artist
   (when the search finds the wrong one, e.g. the Argentine instead of the Norwegian band "Airbag"); url '' removes it.
   Shared by all devices in wiki-links.json, key: the artist name in lower case */
var WIKILINK_FILE = path.join(DATA_DIR, 'wiki-links.json');
var WIKILINK_MAX = 5000;
var WIKILINK_RE = /^https:\/\/[a-z]{2,3}(-[a-z0-9]+)*\.wikipedia\.org\/wiki\/[^\s?#<>]+$/;
function readWikiLinks() { try { return JSON.parse(fs.readFileSync(WIKILINK_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function wikiKey(a) { return String(a || '').trim().toLowerCase(); }
function doWikiLinkGet(query, cb) {
  var key = wikiKey(query.artist);
  if (!key || key.length > 300) return cb(400, {ok: false, error: 'artist missing'});
  var all = readWikiLinks();
  cb(200, {ok: true, url: Object.prototype.hasOwnProperty.call(all, key) ? String(all[key]) : ''});
}
function doWikiLinkSet(body, cb) {
  var key = wikiKey(body.artist), u = String(body.url || '').trim();
  if (!key || key.length > 300) return cb(400, {ok: false, error: 'artist missing'});
  if (u && (u.length > 600 || !WIKILINK_RE.test(u))) return cb(400, {ok: false, error: 'no wikipedia link'});
  var all = readWikiLinks();
  if (u && !Object.prototype.hasOwnProperty.call(all, key) && Object.keys(all).length >= WIKILINK_MAX) return cb(400, {ok: false, error: 'too many links'});
  if (u) all[key] = u; else delete all[key];
  try { mkdirs(DATA_DIR); fs.writeFileSync(WIKILINK_FILE + '.neu', JSON.stringify(all)); fs.renameSync(WIKILINK_FILE + '.neu', WIKILINK_FILE); }
  catch (e) { return cb(500, {ok: false, error: e.message}); }
  cb(200, {ok: true, url: u});
}

/* ---------- Cover ---------- */

function mkdirs(dir) {
  var parts = path.resolve(dir).split(path.sep), cur = '';
  parts.forEach(function(p, i){
    cur = i ? path.join(cur, p) : (p || path.sep);
    try { fs.mkdirSync(cur); } catch (e) { /* already exists */ }
  });
}

/* write folder.jpg: follow no link (it could point out of the music folder), and atomically
   (power loss: old or new image, never half of one) */
function writeFolderJpg(target, buf) {
  var st = null;
  try { st = fs.lstatSync(target); } catch (e) { /* none yet */ }
  if (st && !st.isFile()) throw new Error(FOLDER_JPG + ' is a link or folder');
  fs.writeFileSync(target + '.neu', buf);
  fs.renameSync(target + '.neu', target);
}

/* folders of the files (no duplicates), as {rel, full} */
function dirsOf(paths) {
  var seen = {}, out = [];
  paths.forEach(function(p){
    var rel = path.dirname(p.rel);
    if (!seen[rel]) { seen[rel] = true; out.push({rel: rel, full: path.dirname(p.full)}); }
  });
  return out;
}

/* the folder's image file the player shows instead of the embedded cover (cover.jpg, folder.jpg, …), or null */
function folderCoverName(dirFull) {
  try { return coverfresh.folderCover(fs.readdirSync(dirFull), playerIsMpd()); } catch (e) { return null; }
}
/* the file a new folder image goes to (coverfresh.coverTarget) */
function folderCoverTarget(dirFull) {
  try { return coverfresh.coverTarget(fs.readdirSync(dirFull), playerIsMpd()); } catch (e) { return FOLDER_JPG; }
}
/* GET /folderimage?uri=…: {name: image file in the folder, hides: the player shows it instead of the embedded cover,
   target: the file a new folder image goes to} */
function doFolderImage(query, cb) {
  var p = resolveUri(query.uri);
  if (!p || p.missing) return cb(404, {ok: false, error: 'file not found'});
  var names = [];
  try { names = fs.readdirSync(path.dirname(p.full)); } catch (e) { /* folder unreadable */ }
  var mpd = playerIsMpd();
  cb(200, {ok: true, name: coverfresh.folderCover(names, mpd), hides: coverfresh.hidingCover(names, mpd),
           target: coverfresh.coverTarget(names, mpd)});
}
/* stamps of the last cover change per folder (the interface puts them into cover addresses) */
var coverStamps = new coverfresh.Stamps(path.join(DATA_DIR, 'cover-stamps.json'));
/* covers of these folders (relative) changed: Volumio forgets its copies, the stamp changes */
function coverChanged(relDirs) {
  if (!relDirs.length) return;
  coverStamps.touch(relDirs);
  if (!playerIsMpd()) coverfresh.clearVolumio(relDirs, process.env.VOLUMIO_ALBUMART || '/data/albumart', MUSIC_ROOT);
}
/* does the player show embedded covers at all? MPD alone: yes (readpicture). Volumio only with its setting "metadataimage"
   (default off): otherwise only image files in the folder, else a cover from the internet */
var VOLUMIO_ALBUMART_CONF = process.env.VOLUMIO_ALBUMART_CONF || '/data/configuration/miscellanea/albumart/config.json';
function embeddedShown() {
  if (playerIsMpd()) return true;
  try {
    var c = JSON.parse(fs.readFileSync(VOLUMIO_ALBUMART_CONF, 'utf8'));
    var v = c && c.metadataimage;
    if (v && typeof v === 'object') v = v.value;
    return v === true || v === 'true';
  } catch (e) { return false; }
}
function relDirOf(rel) { return path.dirname(rel).split(path.sep).join('/'); }

/* GET /image?uri=…&src=embedded|folder: embedded cover of the file, or the image file of its folder the player shows
   (cover.jpg, folder.jpg, …) */
function doImage(query, res) {
  var p = resolveUri(query.uri);
  function none(code) { res.writeHead(code || 404, {'Access-Control-Allow-Origin': '*'}); res.end(); }
  if (!p || p.missing) return none(p ? 404 : 400);
  function img(mime, buf) {
    res.writeHead(200, {'Content-Type': mime, 'Content-Length': buf.length, 'Cache-Control': 'no-store',
                        'Access-Control-Allow-Origin': '*'});
    res.end(buf);
  }
  if (query.src === 'folder') {
    var name = folderCoverName(path.dirname(p.full));
    if (!name) return none();
    fs.readFile(path.join(path.dirname(p.full), name), function(e, buf){
      if (e) return none();
      img(/\.png$/i.test(name) ? 'image/png' : 'image/jpeg', buf);
    });
    return;
  }
  runPy({op: 'cover_get', path: p.full}, function(r){
    if (!r.ok || !r.data) return none();
    img(r.mime || 'image/jpeg', Buffer.from(r.data, 'base64'));
  });
}

/* POST /cover {uris, image:<base64 JPEG>, embed:bool, folder:bool, overwrite:bool}
   embed: image as front cover into all files; folder: image as folder.jpg into their folders.
   An existing folder.jpg is only replaced with overwrite (otherwise {ok:false, exists:[folders]}).
   batch: pass an ID so that several requests (large albums in parts) are undone together. */
function doCover(body, cb) {
  if (body.strip) return doCoverStrip(body, cb);
  var uris = body.uris;
  if (body.batch !== undefined && !BATCH_RE.test(String(body.batch))) return cb(400, {ok: false, error: 'invalid batch'});
  if (!Array.isArray(uris) || !uris.length || uris.length > MAX_ITEMS) return cb(400, {ok: false, error: 'uris missing or too many'});
  if (typeof body.image !== 'string' || !body.image) return cb(400, {ok: false, error: 'image missing'});
  if (!body.embed && !body.folder) return cb(400, {ok: false, error: 'nothing to do'});
  var buf = Buffer.from(body.image, 'base64');
  if (buf.length < 100 || !(buf[0] === 0xff && buf[1] === 0xd8)) return cb(400, {ok: false, error: 'image is not a JPEG'});

  var paths = [], bad = [];
  uris.forEach(function(u){ var p = resolveUri(u); if (p && !p.missing) { p.uri = u; paths.push(p); } else bad.push(u); });
  if (!paths.length) return cb(400, {ok: false, error: 'no valid files'});
  var dirs = body.folder ? dirsOf(paths) : [];
  dirs.forEach(function(d){ d.name = folderCoverTarget(d.full); });   /* cover.jpg if the player shows that one, else folder.jpg */
  var exists = dirs.filter(function(d){ return fs.existsSync(path.join(d.full, d.name)); });
  if (exists.length && !body.overwrite) return cb(200, {ok: false, exists: exists.map(function(d){ return d.rel; })});

  var batch = body.batch ? String(body.batch) : newBatch(), bdir = path.join(COVER_DIR, batch), tmp = path.join(bdir, 'neu.jpg');
  var part = newBatch();                                        /* backups of this request: own names, also within a shared batch */
  try { mkdirs(bdir); fs.writeFileSync(tmp, buf); } catch (e) { return cb(500, {ok: false, error: 'backup folder not writable: ' + e.message}); }

  var results = bad.map(function(u){ return {uri: u, ok: false, error: 'path not allowed or file missing'}; });
  var changedRel = [], folders = [];
  dirs.forEach(function(d, i){                                  /* folder.jpg first (fast, no Python) */
    var target = path.join(d.full, d.name), backup = null;
    try {
      var lst = null;
      try { lst = fs.lstatSync(target); } catch (e) { /* none yet */ }
      if (lst && !lst.isFile()) throw new Error(d.name + ' is a link or folder');
      if (lst) { backup = path.join(bdir, 'folder-' + part + '-' + i + '.jpg'); fs.writeFileSync(backup, fs.readFileSync(target)); }
      writeFolderJpg(target, buf);
      logEntry({batch: batch, time: new Date().toISOString(), folder: d.rel, file: d.name, cover: {backup: backup}});
      folders.push({dir: d.rel, file: d.name, ok: true});
    } catch (e) { folders.push({dir: d.rel, ok: false, error: e.message}); }
  });
  if (!body.embed) return finish();
  var i = 0;
  mapSeq(paths, function(p, done){
    runPyPaced({op: 'cover_set', path: p.full, image: tmp, mime: 'image/jpeg', backup: path.join(bdir, part + '-' + (i++))}, function(r){
      r.uri = p.uri;
      if (r.ok && r.changed) {
        changedRel.push(p.rel);
        logEntry({batch: batch, time: new Date().toISOString(), uri: p.uri, cover: {backup: r.backup}});
      }
      done(r);
    });
  }, function(rs){ results = results.concat(rs); finish(); });

  function finish() {
    var okDirs = folders.filter(function(f){ return f.ok; }).map(function(f){ return f.dir; });
    var changed = changedRel.length + okDirs.length;
    coverChanged(okDirs.concat(changedRel.map(relDirOf)));
    var out = {ok: true, batch: changed ? batch : null, items: results, folders: folders};
    if (!changedRel.length) return cb(200, out);
    mpdUpdate(changedRel, function(scanned){ out.scan = scanned; cb(200, out); });
  }
}

/* POST /cover {uris, strip: true, batch}: all embedded images out of the files (tags.py images_strip). Each image is
   saved into the file's folder first (folder.jpg, back.jpg, …; never overwritten, the same image only once) and kept
   for undo. For DSF: MPD 0.20 drops all tags of a file whose ID3 block is larger than 1 MB, which big covers cause. */
function doCoverStrip(body, cb) {
  var uris = body.uris;
  if (body.batch !== undefined && !BATCH_RE.test(String(body.batch))) return cb(400, {ok: false, error: 'invalid batch'});
  if (!Array.isArray(uris) || !uris.length || uris.length > MAX_ITEMS) return cb(400, {ok: false, error: 'uris missing or too many'});
  var paths = [], bad = [];
  uris.forEach(function(u){ var p = resolveUri(u); if (p && !p.missing) { p.uri = u; paths.push(p); } else bad.push(u); });
  if (!paths.length) return cb(400, {ok: false, error: 'no valid files'});
  var batch = body.batch ? String(body.batch) : newBatch(), bdir = path.join(COVER_DIR, batch), part = newBatch();
  try { mkdirs(bdir); } catch (e) { return cb(500, {ok: false, error: 'backup folder not writable: ' + e.message}); }
  var results = bad.map(function(u){ return {uri: u, ok: false, error: 'path not allowed or file missing'}; });
  var changedRel = [], saved = [], i = 0;
  mapSeq(paths, function(p, done){
    runPyPaced({op: 'images_strip', path: p.full, backup: path.join(bdir, 'img-' + part + '-' + (i++))}, function(r){
      r.uri = p.uri;
      if (r.ok && r.changed) {
        changedRel.push(p.rel);
        var mine = (r.saved || []).map(function(f){ return path.relative(MUSIC_ROOT, f); });
        saved = saved.concat(mine);
        logEntry({batch: batch, time: new Date().toISOString(), uri: p.uri, images: {manifest: r.manifest, saved: mine}});
      }
      delete r.manifest;
      done(r);
    });
  }, function(rs){
    results = results.concat(rs);
    coverChanged(changedRel.map(relDirOf));
    var out = {ok: true, batch: changedRel.length ? batch : null, items: results, saved: saved};
    if (!changedRel.length) return cb(200, out);
    mpdUpdate(changedRel, function(scanned){ out.scan = scanned; cb(200, out); });
  });
}

/* undo: restore text tags (before), embedded covers and folder.jpg of a job */
function doUndo(body, cb) {
  var entries = readLog().filter(function(e){ return e.batch === body.batch; });
  if (!entries.length) return cb(404, {ok: false, error: 'change not found'});
  var textEntries = entries.filter(function(e){ return e.before; });
  var coverEntries = entries.filter(function(e){ return (e.cover || e.images) && e.uri; });
  var folderEntries = entries.filter(function(e){ return e.cover && e.folder; });
  var results = [], changedRel = [];

  folderEntries.forEach(function(e){
    var name = typeof e.file === 'string' && /^[^\/\\]+\.(jpe?g|png)$/i.test(e.file) ? e.file : FOLDER_JPG;
    var dir = path.join(MUSIC_ROOT, e.folder), target = path.join(dir, name);
    try {
      if (e.folder.split('/').indexOf('..') >= 0) throw new Error('path not allowed');
      if (e.cover.backup) writeFolderJpg(target, fs.readFileSync(e.cover.backup)); else fs.unlinkSync(target);
      results.push({folder: e.folder, ok: true, changed: true});
      coverChanged([e.folder]);
    } catch (err) { results.push({folder: e.folder, ok: false, error: err.message}); }
  });
  mapSeq(coverEntries, function(e, done){
    var p = resolveUri(e.uri);
    if (!p || p.missing) return done({uri: e.uri, ok: false, error: 'file not found'});
    var job = e.images ? {op: 'images_restore', path: p.full, manifest: e.images.manifest}
                       : {op: 'cover_set', path: p.full, image: e.cover.backup || null};
    runPyPaced(job, function(r){
      r.uri = e.uri;
      if (r.ok && r.changed) changedRel.push(p.rel);
      if (r.ok && e.images) (e.images.saved || []).forEach(function(rel){   /* the images it saved into the folder */
        var f = rel.split('/').indexOf('..') < 0 && path.join(MUSIC_ROOT, rel);
        try { if (f) fs.unlinkSync(f); } catch (err) { /* gone already */ }
      });
      done(r);
    });
  }, function(rs){
    results = results.concat(rs);
    coverChanged(changedRel.map(relDirOf));
    if (!textEntries.length) {
      if (!changedRel.length) return cb(200, {ok: true, batch: null, items: results, undone: body.batch});
      return mpdUpdate(changedRel, function(scanned){ cb(200, {ok: true, batch: null, items: results, scan: scanned, undone: body.batch}); });
    }
    writeItems(textEntries.map(function(e){ return {uri: e.uri, tags: e.before}; }), newBatch(), true, function(code, res){
      res.items = results.concat(res.items || []);
      if (changedRel.length) mpdUpdate(changedRel, function(){});
      res.undone = body.batch; cb(code, res);
    });
  });
}

function doHistory(cb) {
  var seen = {}, list = [];
  readLog().reverse().forEach(function(e){
    if (!e.uri) return;                                   /* folder.jpg entries do not count as files */
    if (!seen[e.batch]) { seen[e.batch] = {batch: e.batch, time: e.time, files: 0}; list.push(seen[e.batch]); }
    seen[e.batch].files++;
  });
  cb(200, {ok: true, batches: list.slice(0, 20)});
}

/* ---------- Last.fm for the UI ---------- */
/* GET /lastfmapi?method=…&artist=…: UI queries (texts, similar artists) with the service's key,
   so that the key is not kept in the browser. Read-only methods only; responses cached in memory for 6 h. */
var LFM_METHODS = ['artist.getinfo', 'album.getinfo', 'track.getinfo', 'artist.getsimilar'];
var LFM_PARAMS  = ['artist', 'album', 'track', 'lang', 'limit', 'autocorrect'];
var LFM_TTL = 6 * 3600000, LFM_MAX = 300;
var lfmCache = {}, lfmCacheKeys = [];
var similarartists = require('./similarartists.js');
/* artist.getsimilar without a (working) key: Deezer or ListenBrainz, answered in Last.fm's format */
function similarFree(query, cb) {
  similarartists.find(query.artist, query.limit || 20, function(e, names){
    if (e) return cb(200, {});
    cb(200, {similarartists: {artist: names.map(function(n){ return {name: n}; }), '@attr': {source: 'free'}}});
  });
}
function doLastfmApi(query, cb) {
  var method = String(query.method || '').toLowerCase();
  if (LFM_METHODS.indexOf(method) < 0) return cb(400, {ok: false, error: 'method not allowed'});
  var key = lfmKeys().key;
  if (!key) return method === 'artist.getsimilar' ? similarFree(query, cb) : cb(503, {ok: false, error: 'LASTFM_KEY missing'});
  var qs = 'method=' + method;
  LFM_PARAMS.forEach(function(p){ if (query[p]) qs += '&' + p + '=' + encodeURIComponent(String(query[p]).slice(0, 300)); });
  var hit = lfmCache[qs];
  if (hit && Date.now() - hit.at < LFM_TTL) return cb(200, hit.data);
  var params = {};
  LFM_PARAMS.forEach(function(p){ if (query[p]) params[p] = String(query[p]).slice(0, 300); });
  lastfm.call({key: key}, method, params, false, false, function(e, data){    /* reads Last.fm's error also with HTTP 403 */
    if (e && e.code && lastfm.rejected(key)) return method === 'artist.getsimilar' ? similarFree(query, cb) : cb(503, {ok: false, error: 'Last.fm key rejected'});
    if (e) return cb(200, e.code ? {error: e.code, message: e.message} : {});   /* like "nothing found"; do not cache */
    if (!lfmCache[qs]) { lfmCacheKeys.push(qs); if (lfmCacheKeys.length > LFM_MAX) delete lfmCache[lfmCacheKeys.shift()]; }
    lfmCache[qs] = {at: Date.now(), data: data};
    cb(200, data);
  });
}

/* ---------- Playback on this device (headphones button, ?player=remote|both|lokal, tags/remote.js) ---------- */
/* GET /remote -> {ok, available, mode}; POST /remote {mode}: switch MPD's outputs; GET /stream: MPD's stream output for
   the browser (Safari needs answers to range requests). If the amplifier output is off and nobody has listened for
   REMOTE_IDLE_MS, the outputs go back to "lokal" by themselves, so the system is never left silent; likewise when amplifier
   and stream are both on without anyone choosing it (after MPD restarts), see remote.idleReset. */
var remote = require('./remote.js');
var MPD_CONF = process.env.MPD_CONF || '/etc/mpd.conf';
var REMOTE_IDLE_MS = 180000;                            /* long enough for a dead spot on the go: the device reconnects by itself */
var STREAM_DEAD_MS = 60000;                            /* a connection that takes nothing for this long is gone (phone left the network) */
var STREAM_CUSHION_MS = 6000;                          /* head start for the browser's buffer (remote.cushion) */
var remoteListeners = 0, remoteLastListen = Date.now(), remoteChosen = '';   /* last mode set here (POST /remote) */
var remoteMacOn = [];                                    /* Mac: names of the sound outputs playing before "remote" (back on for "lokal") */
function remoteCommands(f, mode) {
  if (mode === 'remote' && f.osx) { var on = f.osx.filter(function(x){ return x.enabled; }).map(function(x){ return x.name; }); if (on.length) remoteMacOn = on; }
  var last = remoteMacOn;
  if (!last.length && MAC_MPD_CONF && macAudio.pref()) {     /* after a restart: the device chosen last, not the first output (Systemausgabe) */
    last = macaudio.blocks(macAudio.conf()).filter(function(b){ return b.device === macAudio.pref(); }).map(function(b){ return b.name; });
  }
  return remote.commands(f, mode, last);
}
function remoteState(cb) {
  var conf = [];
  try { conf = remote.confOutputs(fs.readFileSync(MPD_CONF, 'utf8')); } catch (e) { /* not readable: plugin field only */ }
  remote.mpd(MPD_HOST, MPD_PORT, ['outputs'], function(err, lines){
    if (err) return cb(err);
    cb(null, remote.find(remote.parseOutputs(lines), conf));
  });
}
function doRemoteGet(cb) {
  remoteState(function(err, f){
    if (err) return cb(200, {ok: false, error: err.message});
    cb(200, {ok: true, available: !!f, mode: f ? remote.modeOf(f) : 'lokal', listeners: remoteListeners, ffmpeg: !tripNoFf,
             encoder: f ? f.stream.encoder : '', bitrate: f ? f.stream.bitrate : 0});   /* for the quality display while listening */
  });
}
function doRemoteSet(body, cb) {
  var mode = body && body.mode;
  if (['lokal', 'remote', 'both'].indexOf(mode) < 0) return cb(400, {ok: false, error: 'invalid mode'});
  remoteState(function(err, f){
    if (err) return cb(200, {ok: false, error: err.message});
    if (!f) return cb(200, {ok: false, available: false, error: 'no stream output in MPD'});
    var cmds = remoteCommands(f, mode);
    if (!cmds) return cb(200, {ok: false, available: true, error: 'no amplifier output'});
    remoteLastListen = Date.now();                       /* time to connect before the safety check counts */
    remote.mpd(MPD_HOST, MPD_PORT, cmds, function(e2){
      if (e2) return cb(200, {ok: false, error: e2.message});
      remoteChosen = mode;
      cb(200, {ok: true, available: true, mode: mode});
    });
  });
}
function doStream(req, res) {
  remoteState(function(err, f){
    if (err || !f) { res.writeHead(404, {'Cache-Control': 'no-store'}); return res.end(); }
    var a = remote.rangeAnswer(req.headers.range, f.stream.encoder), left = a.limit, closed = false;
    var hold = remote.cushion(!left || left > 1048576 ? STREAM_CUSHION_MS : 0);   /* not for short probes (bytes=0-1) */
    var up = http.get({host: '127.0.0.1', port: f.stream.port, path: '/'}, function(u){
      if (closed) return u.destroy();
      res.writeHead(a.status, a.headers);
      remoteListeners++;                                 /* every connection counts: Safari asks "bytes=0-" for the live stream too */
      u.on('close', function(){ remoteListeners--; remoteLastListen = Date.now(); });
      /* a phone that vanished (dead spot, network change) never says goodbye: do not pile up music for it in memory
         (wait while it takes nothing) and drop the connection after STREAM_DEAD_MS, so MPD's stream and the
         listener count stay right; the device reconnects on its own */
      var dead = null;
      if (res.socket) { res.socket.setKeepAlive(true, 15000); res.socket.setNoDelay(true); }
      res.on('drain', function(){ clearTimeout(dead); dead = null; u.resume(); });
      res.on('close', function(){ clearTimeout(dead); u.destroy(); });
      u.on('data', function(chunk){
        remoteLastListen = Date.now();
        var full = false;
        hold.push(chunk, Date.now()).forEach(function(c){
          if (!left) { if (!res.write(c)) full = true; return; }
          if (left === -1) return;
          if (c.length > left) c = c.slice(0, left);
          left -= c.length;
          if (!res.write(c)) full = true;
          if (!left) { left = -1; res.end(); u.destroy(); }
        });
        if (full && left !== -1) {
          u.pause();
          if (!dead) dead = setTimeout(function(){ u.destroy(); res.destroy(); }, STREAM_DEAD_MS);
        }
      });
      u.on('end', function(){ res.end(); });
    });
    up.on('error', function(){ if (!res.headersSent) res.writeHead(502, {'Cache-Control': 'no-store'}); res.end(); });
    req.on('close', function(){ closed = true; up.abort(); });
  });
}
/* "On the go" (web/js/trip.js): GET /track?uri=…&q=orig|128|192|256|320[&t=s] sends a whole track of the library, the file
   itself (with ranges, for Safari) or converted to MP3 by ffmpeg (t: from this second on). The device then holds the
   whole track and plays on through dead spots. Its requests and GET /remote?trip=1 (every 30 s while it plays) count as
   listening, for TRIP_HOLD_MS, so the safety switch does not turn the amplifier on while the device plays from its memory. */
var trip = require('./trip.js');
var TRIP_HOLD_MS = 600000, TRIP_FF_MAX = 3;
var tripUntil = 0, tripNoFf = false;                     /* tripNoFf: ffmpeg missing on this player (found out at the first try) */
/* diagnosis "Ganze Titel": what the device did (web/js/trip.js tripLog), the last 400 lines in memory and in the
   tag service's log; GET /trip/log?m=… adds a line, GET /trip/log without m shows them as text */
var tripLogLines = [];
function doTripLog(req, res) {
  var m = String(url.parse(req.url, true).query.m || '').replace(/[\r\n]+/g, ' ').slice(0, 600);
  if (m) {
    var line = new Date().toISOString().slice(11, 23) + ' ' + m;
    tripLogLines.push(line); if (tripLogLines.length > 400) tripLogLines.shift();
    console.log('[trip] ' + m);
    res.writeHead(204, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}); return res.end();
  }
  res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'});
  res.end(tripLogLines.join('\n') + '\n');
}
function tripListen() { tripUntil = Date.now() + TRIP_HOLD_MS; remoteLastListen = Date.now(); }
function doTrack(req, res) {
  var q = url.parse(req.url, true).query, t = Math.max(0, Number(q.t) || 0);
  var p = resolveUri(String(q.uri || ''), trip.AUDIO_RE);
  if (!p || p.missing) { res.writeHead(p ? 404 : 400, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}); return res.end(); }
  var how = trip.plan(p.full, tripNoFf ? 'orig' : q.q, tripNoFf ? 0 : t);   /* without ffmpeg: the file, as far as the browser plays it */
  tripListen();
  fs.stat(p.full, function(e, st){
    if (e || !st.isFile()) { res.writeHead(404, {'Cache-Control': 'no-store'}); return res.end(); }
    if (how.direct) {
      var r = trip.fileRange(st.size, req.headers.range, trip.mime(p.full));
      r.headers['Access-Control-Allow-Origin'] = '*';
      res.writeHead(r.status, r.headers);
      if (r.status === 416 || req.method === 'HEAD') return res.end();
      var rd = fs.createReadStream(p.full, {start: r.start, end: r.end});
      rd.on('data', function(){ remoteLastListen = Date.now(); });
      rd.on('error', function(){ res.destroy(); });
      res.on('close', function(){ rd.destroy(); });
      return rd.pipe(res);
    }
    tripConverted(req, res, p.full, how.kbps, t);
  });
}
/* converted track (tags/trip.js Conversions): without Range (the device fetching it whole) as it comes; with Range
   (Safari's <audio>) once the conversion is done, from its bytes with the real size */
var tripConvs = new trip.Conversions({max: 4, spawn: function(file, kbps, t){
  return cp.spawn(cdCheck.o.ffmpeg, trip.ffArgs(file, kbps, t), {stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true});
}});
var TRIP_CONV_WAIT_MS = 60000;
function tripConverted(req, res, full, kbps, t) {
  var key = full + '|' + kbps + '|' + (Math.floor(t) || 0), known = tripConvs.list.some(function(c){ return c.key === key && !c.failed; });
  if (!known && tripConvs.running() >= TRIP_FF_MAX) { res.writeHead(503, {'Retry-After': '2', 'Cache-Control': 'no-store'}); return res.end(); }
  var c = tripConvs.get(full, kbps, t);
  if (!c) { res.writeHead(503, {'Cache-Control': 'no-store'}); return res.end(); }
  var head = {'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'};
  var unfollow = function(){}, closed = false, timer = null;
  res.on('close', function(){ closed = true; unfollow(); if (timer) clearTimeout(timer); });
  function failed() {
    if (c.error && c.error.code === 'ENOENT') tripNoFf = true;   /* no ffmpeg on this player */
    res.writeHead(c.error ? 503 : 500, {'Cache-Control': 'no-store', 'X-Xplorio-Error': c.error ? 'ffmpeg' : 'convert'});
    res.end();
  }
  var range = req.headers.range;
  if (!range) {                                          /* whole, as it comes */
    var sent = 0, idx = 0, started = false;
    var pump = function() {
      if (closed) return;
      if (c.failed && !started) { unfollow(); return failed(); }
      if (!started) {
        if (!c.size && !c.done) return;
        started = true;
        if (c.done) head['Content-Length'] = String(c.size);
        res.writeHead(200, head);
        if (req.method === 'HEAD') { unfollow(); return res.end(); }
      }
      while (idx < c.chunks.length) {
        var ch = c.chunks[idx++];
        remoteLastListen = Date.now();
        res.write(ch); sent += ch.length;
      }
      if (c.done) { unfollow(); res.end(); }
    };
    unfollow = trip.convFollow(c, pump);
    return pump();
  }
  var answer = function() {                              /* ranges: from the finished conversion */
    if (closed) return;
    unfollow(); if (timer) clearTimeout(timer);
    if (c.failed) return failed();
    var r = trip.fileRange(c.size, range, 'audio/mpeg');
    r.headers['Access-Control-Allow-Origin'] = '*';
    res.writeHead(r.status, r.headers);
    if (r.status === 416 || req.method === 'HEAD') return res.end();
    remoteLastListen = Date.now();
    res.end(trip.convBytes(c, r.start, r.end));
  };
  if (c.done) return answer();
  unfollow = trip.convFollow(c, function(){ if (c.done) answer(); });
  timer = setTimeout(function(){ if (!c.done && !closed) { unfollow(); res.writeHead(503, {'Retry-After': '2', 'Cache-Control': 'no-store'}); res.end(); } }, TRIP_CONV_WAIT_MS);
}

setInterval(function(){                                  /* safety: nobody listening -> back to "lokal" (remote.idleReset) */
  if (remoteListeners > 0 || Date.now() - remoteLastListen < REMOTE_IDLE_MS || Date.now() < tripUntil) return;
  remoteState(function(err, f){
    if (err || !f || !remote.idleReset(remote.modeOf(f), remoteChosen)) return;
    console.log('playback on device: nobody listening, back to the amplifier only (was ' + remote.modeOf(f) + ')');
    remoteChosen = 'lokal';
    var cmds = remoteCommands(f, 'lokal');
    if (cmds) remote.mpd(MPD_HOST, MPD_PORT, cmds, function(){});
  });
}, 15000).unref();

/* ---------- Xplorio Art (tags/art.js, web/art.html) ----------
   GET /art -> {ok, state, renderers}; GET /art/events: server-sent events "state" with the same; POST /art {on?, world?,
   scene?, dyn?, mode?, title?}; POST /art/seen {renderer, status, detail} (Xplorio.app's TV window, every few seconds) */
var artState = require('./art.js').store(path.join(DATA_DIR, 'art.json'), writeAtomic, process.platform === 'darwin');   /* TV window: Xplorio.app on the Mac */
function doArtEvents(req, res) {
  var h = guard.corsHeaders(res.xplorioOrigin);
  h['Content-Type'] = 'text/event-stream'; h['Cache-Control'] = 'no-cache, no-store'; h['X-Accel-Buffering'] = 'no';
  res.writeHead(200, h);
  res.write('retry: 3000\n\n');
  var stop = artState.listen(res);
  var beat = setInterval(function(){ try { res.write(': \n\n'); } catch (e) { /* gone */ } }, 15000);
  req.on('close', function(){ clearInterval(beat); stop(); });
}
function doArtSet(body, cb) { var r = artState.set(body); cb(r.ok ? 200 : 400, r); }
function doArtSeen(body, cb) { var r = artState.seen(body); cb(r.ok ? 200 : 400, r); }
function doArtMix(body, cb) { var r = artState.mixSet(body); cb(r.ok ? 200 : 400, r); }

/* ---------- VU meter (web/js/vumeter.js, tags/vumeter.js) ---------- */
/* GET /vustatus -> {ok, available, reason}; GET /vu: Server-Sent Events, one line "rmsL,peakL,rmsR,peakR" (dBFS) per 25 ms;
   GET /vu?spec=1: the line goes on with the spectrum's bands (dB, tags/vumeter.js spectrum), computed only while such a client watches.
   The fifo output (name with "VU", fixed format) is switched on in MPD only while someone watches and off again
   VU_GRACE_MS after the last one left, so MPD does not convert for it otherwise (e.g. DSD to PCM). Paused or stopped:
   MPD writes nothing, nothing is sent, the needles sink. */
var vumeter = require('./vumeter.js');
var VU_GRACE_MS = 5000, VU_QUEUE = 12;
var vuClients = [], vuReader = null, vuOffTimer = null, vuLastClient = 0;
function vuConf() {
  try { return remote.confOutputs(fs.readFileSync(MPD_CONF, 'utf8')); } catch (e) { return []; }
}
function vuState(cb) {
  var conf = vuConf();
  remote.mpd(MPD_HOST, MPD_PORT, ['outputs'], function(err, lines){
    if (err) return cb(err);
    var f = vumeter.find(remote.parseOutputs(lines), conf);
    cb(null, f, f ? vumeter.parseFormat(f.format) : null);
  });
}
function doVuStatus(cb) {
  vuState(function(err, f, fmt){
    if (err) return cb(200, {ok: false, error: err.message});
    cb(200, {ok: true, available: !!(f && fmt && (f.path || f.http)), reason: !f ? 'none' : !fmt ? 'format' : !(f.path || f.http) ? 'path' : '', format: f ? f.format : ''});
  });
}
function vuSwitch(f, on) {
  if (f && f.enabled !== on) remote.mpd(MPD_HOST, MPD_PORT, [(on ? 'enableoutput ' : 'disableoutput ') + f.id], function(e){
    if (e) console.log('vu meter: ' + (on ? 'enable' : 'disable') + ' output failed: ' + e.message);
  });
}
function vuSend(text, short) {
  vuClients.forEach(function(r){ try { r.write(r.xplorioSpec || short == null ? text : short); } catch (e) { /* gone, removed on close */ } });
}
function vuSpecWanted() {
  if (vuReader) vuReader.an.spectrum = vuClients.some(function(r){ return r.xplorioSpec; });
}
function vuStart(f, fmt) {
  if (vuReader) return;
  var net = require('net');
  var rd = vuReader = {an: vumeter.analyzer(fmt), q: vumeter.pacer(VU_QUEUE), sock: null, retry: null, beat: 0};
  function openHttp() {                                 /* Windows: MPD's httpd output with the wave encoder */
    rd.retry = null;
    if (vuReader !== rd) return;
    var head = Buffer.alloc(0), found = false;
    var req = require('http').get({host: '127.0.0.1', port: f.http, path: '/'}, function(res){
      res.on('data', function(d){
        if (!found) {
          head = Buffer.concat([head, d]);
          var w = vumeter.wavData(head);
          if (!w) return;
          found = true; d = head.slice(w.skip);
        }
        if (d.length) rd.q.add(rd.an.push(d));
      });
      res.on('end', again); res.on('error', again);
    });
    rd.sock = {destroy: function(){ try { req.abort(); } catch (e) { /* closed */ } }};
    var done = false;
    function again() {
      if (done) return;
      done = true;
      if (vuReader === rd) rd.retry = setTimeout(openHttp, 1000);
    }
    req.on('error', again);
  }
  function open() {
    if (f.http) return openHttp();
    rd.retry = null;
    if (vuReader !== rd) return;
    var fd;
    try {
      if (!fs.statSync(f.path).isFIFO()) throw new Error('not a fifo');
      fd = fs.openSync(f.path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);   /* never blocks, even without a writer */
    } catch (e) { rd.retry = setTimeout(open, 1000); return; }                         /* MPD creates it when playback starts */
    var sock = rd.sock = new net.Socket({fd: fd, readable: true, writable: false});
    sock.on('data', function(d){ rd.q.add(rd.an.push(d)); });
    function again() {                                  /* MPD closed its end (stop): open again and wait for the next track */
      if (rd.sock !== sock) return;
      rd.sock = null; sock.destroy();
      if (vuReader === rd) rd.retry = setTimeout(open, 500);
    }
    sock.on('end', again);
    sock.on('error', again);
  }
  rd.tick = setInterval(function(){
    var w = rd.q.next();
    if (w) { vuSend('data: ' + w.join(',') + '\n\n', w.length > 4 ? 'data: ' + w.slice(0, 4).join(',') + '\n\n' : null); rd.beat = 0; }
    else if (++rd.beat >= 600) { vuSend(': \n\n'); rd.beat = 0; }   /* every 15 s, so proxies and browsers keep the line */
  }, vumeter.WINDOW_MS);
  open();
}
function vuStop() {
  if (vuClients.length || !vuReader) return;
  var rd = vuReader; vuReader = null;
  clearInterval(rd.tick); clearTimeout(rd.retry);
  if (rd.sock) rd.sock.destroy();
  vuState(function(err, f){ if (!err) vuSwitch(f, false); });
}
function doVu(req, res) {
  vuState(function(err, f, fmt){
    if (err || !f || !fmt || !(f.path || f.http)) return send(res, 404, {ok: false, error: err ? err.message : 'no VU output in MPD'});
    var h = guard.corsHeaders(res.xplorioOrigin);
    h['Content-Type'] = 'text/event-stream'; h['Cache-Control'] = 'no-cache, no-store'; h['X-Accel-Buffering'] = 'no';
    res.writeHead(200, h);
    res.write('retry: 3000\n\n');
    if (req.socket && req.socket.setNoDelay) req.socket.setNoDelay(true);
    res.xplorioSpec = /[?&]spec=1(&|$)/.test(req.url || '');
    vuClients.push(res); vuLastClient = Date.now();
    clearTimeout(vuOffTimer);
    vuSwitch(f, true);
    vuStart(f, fmt);
    vuSpecWanted();
    req.on('close', function(){
      var i = vuClients.indexOf(res);
      if (i >= 0) vuClients.splice(i, 1);
      vuSpecWanted();
      vuLastClient = Date.now();
      if (!vuClients.length) { clearTimeout(vuOffTimer); vuOffTimer = setTimeout(vuStop, VU_GRACE_MS); }
    });
  });
}
setInterval(function(){                                  /* nobody watching, but the output is on (mpd.conf, MPD restarted): off */
  if (vuClients.length || Date.now() - vuLastClient < VU_GRACE_MS * 2) return;
  if (!vuConf().some(function(c){ return (c.type === 'fifo' || c.type === 'httpd') && /vu/i.test(c.name); })) return;   /* no MPD connection otherwise */
  vuState(function(err, f){ if (!err && f && f.enabled) vuSwitch(f, false); });
}, 60000).unref();

/* ---------- MPD as the player (only with PLAYER 'mpd'; mpdplayer.js) ----------
   GET /mpd/state, /mpd/queue (like Volumio's getState, getQueue), /mpd/events (server-sent events "state", "queue"),
   /mpd/art?file=… (cover), /mpd/albumart?path=…&web=… (cover for Volumio's /albumart addresses), /mpd/browse?uri=…,
   /mpd/search?query=… (like Volumio's browse and search; mpdlibrary.js), POST /mpd/cmd {action, …} */
var mpdlists = require('./mpdlists.js');
var mpdLists = new mpdlists.Lists({mpd: function(cmds, cb){ mpdPlayer.mpd(cmds, cb); }, radioFile: path.join(DATA_DIR, 'radio-favourites.json'),
  isSmart: function(name){                                 /* playlists of the smart rules: not edited by hand */
    return smartLists.manifest().indexOf(name) >= 0 || smartLists.rules().some(function(l){ return smartlists.checkLine(l) === '' && smartlists.playlistOf(l) === name; });
  }});
var smartlists = require('./smartlists.js');            /* smart playlists without Volumio: rules of the plugin, MPD playlists */
var smartLists = new smartlists.Smart({mpd: function(cmds, cb){ mpdPlayer.mpd(cmds, cb); }, dir: path.join(DATA_DIR, 'smart-playlists'),
                                       log: function(t){ console.error(t); }});
setInterval(function(){ if (playerIsMpd()) smartLists.tick(); }, 2 * 60 * 1000).unref();   /* cheap: one stats, one stat */
setTimeout(function(){ if (playerIsMpd()) smartLists.tick(); }, 60 * 1000).unref();
var autodjlib = require('./autodj.js');                 /* endless playback without Volumio: similar artists (Last.fm, Deezer, ListenBrainz), own library */
var autoDj = new autodjlib.AutoDJ({
  mpd: function(cmds, cb){ mpdPlayer.mpd(cmds, cb); }, file: path.join(DATA_DIR, 'autodj.json'),
  ready: function(){ return true; },                   /* similar artists come from Deezer/ListenBrainz without a key */
  similar: function(artist, cb){
    doLastfmApi({method: 'artist.getsimilar', artist: artist, limit: '20', autocorrect: '1'}, function(code, d){
      var a = d && d.similarartists && d.similarartists.artist;
      cb(null, (Array.isArray(a) ? a : a ? [a] : []).map(function(x){ return x && x.name; }).filter(Boolean));
    });
  },
  log: function(t){ console.error(t); },
  skipped: function(){ return mixExcludedBase(); }     /* "don't like" and NoMix: never picked, like in the mixes */
});
setInterval(function(){ if (playerIsMpd()) autoDj.tick(); }, 15 * 1000).unref();   /* cheap while not needed: one status */
/* TIDAL without Volumio (tags/tidal/: the user's own TIDAL login, proxy for MPD on 127.0.0.1:7780). Only with PLAYER 'mpd'
   and a Node with fetch (18 or newer); loaded on first use, so Volumio's tag service never touches it */
var tidal = null;
function tidalGet() {
  if (tidal !== null) return tidal || null;
  if (!playerIsMpd()) return null;
  tidal = false;
  if (typeof fetch !== 'function') { console.error('TIDAL: needs Node 18 or newer'); return null; }
  try {
    var tidalLib = require('./tidal/service.js');
    tidal = new tidalLib.TidalService({
      dataDir: DATA_DIR, mpd: function(cmds, cb){ mpdPlayer.mpd(cmds, cb); },
      port: parseInt(process.env.TIDAL_PORT, 10) || 7780, cacheMb: parseInt(process.env.TIDAL_CACHE_MB, 10) || 1024,
      cacheDir: process.env.TIDAL_CACHE || '', ffmpeg: process.env.FFMPEG || 'ffmpeg',
      logger: {info: function(t){ console.error(t); }, warn: function(t){ console.error(t); }, error: function(t){ console.error(t); }}
    });
    tidal.start();
  } catch (e) { console.error('TIDAL: ' + e.message); tidal = false; }
  return tidal || null;
}
/* Qobuz and HIGHRESAUDIO without Volumio (tags/qobuz/, tags/hra/): the user's own sign-in; MPD gets addresses of a small
   redirector on 127.0.0.1:7781 (tags/streamkit.js) that sends it on to the service's file. Loaded like TIDAL */
var STREAM_LIBS = {qobuz: './qobuz/service.js', hra: './hra/service.js'};
var STREAM_CLASSES = {qobuz: 'QobuzService', hra: 'HraService'};
var streamSvcs = {}, streamRedirector = null;
function streamSvcGet(id) {
  if (streamSvcs[id] !== undefined) return streamSvcs[id] || null;
  if (!playerIsMpd() || !STREAM_LIBS[id]) return null;
  streamSvcs[id] = false;
  if (typeof fetch !== 'function') return null;
  var log = {info: function(t){ console.error(t); }, warn: function(t){ console.error(t); }, error: function(t){ console.error(t); }};
  try {
    if (!streamRedirector) streamRedirector = new (require('./streamkit.js').Redirector)({port: parseInt(process.env.STREAMS_PORT, 10) || 7781, logger: log});
    var lib = require(STREAM_LIBS[id]);
    streamSvcs[id] = new lib[STREAM_CLASSES[id]]({dataDir: DATA_DIR, redirector: streamRedirector, logger: log});
    streamSvcs[id].start();
  } catch (e) { console.error(id + ': ' + e.message); streamSvcs[id] = false; }
  return streamSvcs[id] || null;
}
/* all services of this kind that are loaded, TIDAL first (the order of the search lists) */
function streamAll() {
  var l = [];
  var t = tidalGet(); if (t) l.push(t);
  Object.keys(STREAM_LIBS).forEach(function(id){ var s = streamSvcGet(id); if (s) l.push(s); });
  return l;
}
function streamFor(item) { return streamAll().filter(function(s){ return s.handles(item); })[0] || null; }
/* radio addresses that are playlists (TuneIn from Volumio's favourites, .pls, .m3u): the stream address to MPD */
var radioresolve = require('./radioresolve.js');
var radioResolver = new radioresolve.Resolver({log: function(t){ console.error(t); }, file: path.join(DATA_DIR, 'radiostations.json')});
mpdPlayer.expand = function(item, cb){
  if (radioResolver.handles(item)) { radioResolver.expand(item, cb); return true; }
  if (item && (item.service === 'webradio' || item.type === 'webradio') && /^https?:\/\//i.test(String(item.uri || '')) && (item.title || item.name)) {
    radioResolver.remember(String(item.uri), item);      /* plain stream address: MPD plays it as it is, name and logo from here */
    return false;
  }
  var t = streamFor(item);
  if (!t) return false;
  t.expand(item).then(function(files){ cb(null, files); }, function(e){ console.error(String(item.uri).split(':')[0] + ': ' + e.message); cb(e); });
  return true;
};
mpdPlayer.decorate = function(file, o){
  if (radioResolver.decorate(file, o)) return;
  if (!/^http:/.test(file)) return;
  var l = [tidal || null].concat(Object.keys(streamSvcs).map(function(k){ return streamSvcs[k] || null; }));
  l.some(function(t){ return t && t.decorate(file, o); });
};
setTimeout(streamAll, 3000).unref();
/* POST body of a service's sign-in and settings -> cb(body) or an error answer already sent */
function streamBody(req, res, cb) {
  var td = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ td += d; if (td.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var b;
    try { b = JSON.parse(td || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    cb(fromWhere(b, req));
  });
}
function oauthPage(res, ok) {
  res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Xplorio · Qobuz</title>' +
    '<body style="font:17px -apple-system,system-ui,sans-serif;background:#111;color:#eee;padding:3em 1.5em;text-align:center">' +
    (ok ? '<h2>Qobuz ✓</h2><p>Angemeldet. Du kannst dieses Fenster schließen und zu Xplorio zurückkehren.</p><p style="opacity:.6">Signed in. You can close this window and return to Xplorio.</p>'
        : '<h2>Qobuz</h2><p>Die Anmeldung hat nicht geklappt. Starte sie in Xplorio unter Einstellungen noch einmal.</p><p style="opacity:.6">Sign-in failed. Please start it again in Xplorio\'s settings.</p>') +
    '</body>');
}
function doMpd(req, res, route) {
  if (!playerIsMpd()) return send(res, 404, {ok: false, error: 'player is volumio'});
  function reply(e, o) { send(res, e ? 502 : 200, e ? {ok: false, error: 'mpd', detail: e.message} : o); }
  if (req.method === 'GET' && route === '/mpd/state') return mpdPlayer.state(reply);
  if (req.method === 'GET' && route === '/mpd/queue') return mpdPlayer.queue(reply);
  var query = url.parse(req.url, true).query;
  if (req.method === 'GET' && route === '/mpd/browse') {
    var bu = String(query.uri || '');
    if (bu === 'favourites') return mpdLists.favourites(reply);
    if (bu === 'radio' || bu === 'radio/favourites' || bu === 'radio/myWebRadio') return reply(null, mpdLists.radio());
    if (/^tidal([:\/]|$)/.test(bu)) {
      var tb = tidalGet();
      if (!tb) return send(res, 404, {ok: false, error: 'tidal'});
      return tb.browse(bu).then(function(j){ reply(null, j); }, function(e){ reply(e); });
    }
    var sm = /^(qobuz|hra)(:\/\/|$)/.exec(bu);
    if (sm) {
      var sb = streamSvcGet(sm[1]);
      if (!sb) return send(res, 404, {ok: false, error: sm[1]});
      return sb.browse(bu).then(function(j){ reply(null, j); }, function(e){ reply(e); });
    }
    return mpdlibrary.browse(mpdPlayer.mpd, bu, reply);
  }
  if (req.method === 'GET' && route === '/mpd/radiosearch') {
    return radio.search(query.q, function(e, list){ send(res, e ? 502 : 200, e ? {ok: false, error: 'search'} : {ok: true, stations: list}); });
  }
  if (req.method === 'GET' && route === '/mpd/search') {
    var sq = String(query.query || '');
    return mpdlibrary.search(mpdPlayer.mpd, sq, function(e, r){
      var on = streamAll().filter(function(s){ return s.loggedIn(); });
      if (e || !on.length) return reply(e, r);
      /* all services at once; one that is slow (10 s) or fails is left out, the others and the own hits come */
      var got = on.map(function(){ return null; }), left = on.length, done = false;
      function finish() {
        if (done) return;
        done = true; clearTimeout(wait);
        got.forEach(function(lists){ if (lists) r.navigation.lists = r.navigation.lists.concat(lists); });
        reply(null, r);
      }
      var wait = setTimeout(finish, 10000);
      on.forEach(function(s, i){
        s.search(sq).then(function(lists){ got[i] = lists || []; }, function(e2){ console.error('search ' + (s.constructor && s.constructor.name) + ': ' + e2.message); })
          .then(function(){ if (--left === 0) finish(); });
      });
    });
  }
  if (req.method === 'GET' && route === '/mpd/streams') {     /* which services are signed in (web/js/core.js) */
    return send(res, 200, {ok: true, on: ['tidal'].concat(Object.keys(STREAM_LIBS)).filter(function(id){
      var s = id === 'tidal' ? tidalGet() : streamSvcGet(id); return s && s.loggedIn();
    })});
  }
  if (req.method === 'GET' && route === '/mpd/qobuz/oauth') {  /* Qobuz sends the browser back here after the sign-in */
    var qo = streamSvcGet('qobuz');
    if (!qo) return oauthPage(res, false);
    return qo.oauthCallback(query).then(function(ok){ oauthPage(res, ok); }, function(){ oauthPage(res, false); });
  }
  if (req.method === 'POST' && (route === '/mpd/qobuz' || route === '/mpd/hra')) {
    return streamBody(req, res, function(sbody){
      var ss = streamSvcGet(route.slice(5));
      if (!ss) return send(res, 200, {ok: false, available: false, error: 'node'});
      var changes = sbody.action || sbody.format !== undefined || sbody.searchLimit !== undefined;
      if (changes && authFail(sbody)) return send(res, 200, {ok: false, error: authFail(sbody)});   /* password like the settings */
      delete sbody.token;
      ss.handle(sbody).then(function(o){ send(res, 200, o); }, function(e){ console.error(route.slice(5) + ': ' + e.message); send(res, 200, {ok: false, error: 'login'}); });
    });
  }
  if (req.method === 'POST' && route === '/mpd/tidal') {
    var td = '';
    req.setEncoding('utf8');
    req.on('data', function(d){ td += d; if (td.length > MAX_BODY) req.destroy(); });
    req.on('end', function(){
      var tbody;
      try { tbody = JSON.parse(td || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
      tbody = fromWhere(tbody, req);
      var tt = tidalGet();
      if (!tt) return send(res, 200, {ok: false, available: false, error: 'node'});
      var changes = tbody.action || tbody.quality !== undefined || tbody.searchLimit !== undefined;
      if (changes && authFail(tbody)) return send(res, 200, {ok: false, error: authFail(tbody)});   /* password like the settings */
      delete tbody.token;
      tt.handle(tbody).then(function(o){ send(res, 200, o); }, function(e){ console.error('TIDAL: ' + e.message); send(res, 200, {ok: false, error: 'login'}); });
    });
    return;
  }
  if (req.method === 'GET' && (route === '/mpd/art' || route === '/mpd/albumart')) {
    var which = route === '/mpd/art' ? function(cb){ cb(null, String(query.file || '')); } : function(cb){ mpdlibrary.artFile(mpdPlayer.mpd, query, cb); };
    return which(function(e0, file){ if (e0) file = ''; mpdPlayer.art(file, function(e, img){
      function show(mime, body) {
        res.writeHead(200, {'Content-Type': mime, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=600'});
        res.end(body);
      }
      function none() { res.writeHead(404, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=60'}); res.end(); }
      if (!e) return show(img.mime, img.body);
      /* MPD has none (its build reads no pictures from this format, e.g. FLAC with the Windows mpd.exe): from the file via tags.py */
      var p = file ? resolveUri(file) : null;
      if (!p || p.missing) return none();
      runPy({op: 'cover_get', path: p.full}, function(r){
        if (r.ok && r.data) return show(r.mime || 'image/jpeg', Buffer.from(r.data, 'base64'));
        /* no cover.* and nothing embedded: the folder's folder.jpg & co. (MPD itself never looks at them, Volumio does),
           so albums that only have a folder.jpg are not shown without cover on the Mac, Windows and Linux */
        var dir = path.dirname(p.full), name = null;
        try { name = coverfresh.hidingCover(fs.readdirSync(dir), false); } catch (e) { /* folder gone */ }
        if (!name) return none();
        fs.readFile(path.join(dir, name), function(e2, buf){
          if (e2 || !buf || !buf.length || buf.length > 16 * 1024 * 1024) return none();
          show(/\.png$/i.test(name) ? 'image/png' : 'image/jpeg', buf);
        });
      });
    }); });
  }
  if (req.method === 'GET' && route === '/mpd/events') {
    var h = guard.corsHeaders(res.xplorioOrigin);
    h['Content-Type'] = 'text/event-stream'; h['Cache-Control'] = 'no-cache, no-store'; h['X-Accel-Buffering'] = 'no';
    res.writeHead(200, h);
    res.write('retry: 3000\n\n');
    var stop = mpdPlayer.listen(res);
    var beat = setInterval(function(){ try { res.write(': \n\n'); } catch (e) { /* gone */ } }, 15000);
    req.on('close', function(){ clearInterval(beat); stop(); });
    return;
  }
  if (req.method === 'POST' && route === '/mpd/autodj') {
    var ad = '';
    req.setEncoding('utf8');
    req.on('data', function(d){ ad += d; if (ad.length > MAX_BODY) req.destroy(); });
    req.on('end', function(){
      var ab;
      try { ab = JSON.parse(ad || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
      autoDj.api(ab, function(r){ send(res, r.ok ? 200 : 400, r); });
    });
    return;
  }
  if (req.method === 'POST' && route === '/mpd/smart') {
    var sd = '';
    req.setEncoding('utf8');
    req.on('data', function(d){ sd += d; if (sd.length > MAX_BODY) req.destroy(); });
    req.on('end', function(){
      var sb;
      try { sb = JSON.parse(sd) || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
      smartLists.api(sb, function(o){ send(res, 200, o); });
    });
    return;
  }
  if (req.method === 'POST' && route === '/mpd/cmd') {
    var data = '';
    req.setEncoding('utf8');
    req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
    req.on('end', function(){
      var body;
      try { body = JSON.parse(data); } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
      body = fromWhere(body, req);
      body = body || {};
      var la = body.action, done = function(e){ send(res, e ? 502 : 200, e ? {ok: false, error: 'mpd'} : {ok: true}); };
      if (la === 'seek' && tidal && /^\d{1,6}$/.test(String(body.sec))) {   /* TIDAL track: seeks in its own way */
        return tidal.seek(+body.sec).then(function(r){
          if (r) return send(res, 200, r);
          mpdPlayer.command(body, function(c, o){ send(res, c, o); });
        }, function(e){ send(res, 200, {ok: false, error: e.code || 'seek'}); });
      }
      if (mpdLists.plApi(body, function(r){ send(res, r.ok || r.error !== 'mpd' ? 200 : 502, r); })) return;   /* classic playlists */
      if (la === 'favAdd') return mpdLists.favAdd(body.uri, done);
      if (la === 'favRemove') return mpdLists.favRemove(body.uri, done);
      try {
        if (la === 'radioAdd') { var ra = mpdLists.radioAdd(body); return send(res, 200, ra.error ? {ok: false, error: ra.error} : ra); }
        if (la === 'radioRemove') return send(res, 200, mpdLists.radioRemove(String(body.uri || '')));
        if (la === 'radioMove') return send(res, 200, mpdLists.radioMove(body.from, body.to, String(body.uri || '')));
      } catch (e) { return send(res, 500, {ok: false, error: 'fs'}); }
      if (la === 'next' || la === 'prev') {   /* while a own station plays: the next or previous station (Apple TV remote) */
        return mpdPlayer.mpd(['currentsong'], function(err, lists){
          var st = err ? null : mpdLists.radioNext(mpdplayer.fields(lists[0]).file, la === 'next' ? 1 : -1);
          if (!st) return mpdPlayer.command(body, function(c, o){ send(res, c, o); });
          mpdPlayer.command({action: 'replace', items: [st]}, function(c, o){ if (o && o.ok) o.station = st.title; send(res, c, o); });
        });
      }
      mpdPlayer.command(body, function(c, o){ send(res, c, o); });
    });
    return;
  }
  send(res, 404, {ok: false, error: 'unknown path'});
}

/* ---------- settings page on the Mac (only with PLAYER 'mpd'; macsettings.js, web/js/macsettings.js) ----------
   GET /mac/settings -> music folders, audio analysis, Last.fm (set or not), interface settings;
   POST /mac/settings {action: musicAdd|musicRemove|essentiaLink|settings|lastfm|choose, …} */
var macsettings = require('./macsettings.js');
var macSettings = new macsettings.MacSettings({
  musicRoot: MUSIC_ROOT, configFile: path.join(APP_CONFIG_DIR, 'config.local.js'), keys: keys, essentiaFile: ESSENTIA_FILE,
  scan: function(cb){ drives.reset(); mpdPlayer.mpd(['update'], function(e){ if (!e) albumsAfterScan(0); cb(e); }); },
  choose: function(kind, cb){
    if (process.platform === 'win32') {                   /* Windows: the system's folder or file dialog, in front of the browser */
      var dlg = kind === 'file'
        ? '$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = "essentia.jsonl|*.jsonl"; $ok = $d.ShowDialog($f); $r = $d.FileName'
        : '$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Musikordner"; $ok = $d.ShowDialog($f); $r = $d.SelectedPath';
      /* Windows lets only the program in front bring a window to the front (the browser): borrow its input for a moment
         (AttachThreadInput), else the dialog opened behind the browser */
      var ps = 'Add-Type -AssemblyName System.Windows.Forms, System.Drawing; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
        'Add-Type -Namespace XpWin -Name Fg -MemberDefinition \'' +
        '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); ' +
        '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p); ' +
        '[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); ' +
        '[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on); ' +
        '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); ' +
        '[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);\'; ' +
        '$f = New-Object System.Windows.Forms.Form -Property @{TopMost = $true; ShowInTaskbar = $false; StartPosition = 0; ' +
        'Location = (New-Object System.Drawing.Point(-2000, -2000)); Size = (New-Object System.Drawing.Size(1, 1))}; $f.Show(); ' +
        'try { $t1 = [XpWin.Fg]::GetWindowThreadProcessId([XpWin.Fg]::GetForegroundWindow(), [IntPtr]::Zero); $t2 = [XpWin.Fg]::GetCurrentThreadId(); ' +
        '[void][XpWin.Fg]::AttachThreadInput($t2, $t1, $true); [void][XpWin.Fg]::SetForegroundWindow($f.Handle); [void][XpWin.Fg]::BringWindowToTop($f.Handle); ' +
        '[void][XpWin.Fg]::AttachThreadInput($t2, $t1, $false) } catch { }; $f.Activate(); ' + dlg +
        '; if ($ok -eq [System.Windows.Forms.DialogResult]::OK) { $r }';
      return cp.execFile('powershell', ['-NoProfile', '-STA', '-Command', ps], {timeout: 300000}, function(e, out, err){
        if (e) console.error('choose: ' + e.message + ' ' + String(err || '').slice(0, 500));
        cb(e, e ? '' : String(out).trim());
      });
    }
    if (process.platform === 'linux') {                   /* Linux with a desktop: zenity (GNOME and others) or kdialog (KDE) */
      var ch = linuxChooser();
      if (!ch) return cb(new Error('nochooser'));
      var args = ch === 'kdialog' ? (kind === 'file' ? ['--getopenfilename', os.homedir(), '*.jsonl'] : ['--getexistingdirectory', os.homedir()])
        : ['--file-selection', '--title=' + (kind === 'file' ? 'essentia.jsonl' : 'Musikordner')].concat(kind === 'file' ? ['--file-filter=*.jsonl'] : ['--directory']);
      return cp.execFile(ch, args, {timeout: 300000}, function(e, out){ cb(e, e ? '' : String(out).trim().replace(/\/$/, '') || ''); });
    }
    var what = kind === 'file' ? 'choose file with prompt "essentia.jsonl"' : 'choose folder with prompt "Musikordner"';
    cp.execFile('osascript', ['-e', 'POSIX path of (' + what + ')'], {timeout: 300000}, function(e, out){
      cb(e, e ? '' : String(out).trim().replace(/\/$/, '') || '');
    });
  },
  canChoose: function(){ return process.platform === 'darwin' || process.platform === 'win32' || (onLinux() && !!linuxChooser()); },
  essentiaStatus: function(){ return audioStore.status(); },
  lastfmRejected: function(){ return !!lfmKeys().rejected; },
  listenbrainzChanged: function(set){ if (set) lbz.check(function(){ lbz.flush(); }, true); else lbz.clear(); }
});
/* Linux: a folder dialog needs a desktop session (its display handed to the user's services, as GNOME and KDE do) and
   zenity or kdialog */
function linuxChooser() {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return '';
  var dirs = String(process.env.PATH || '/usr/bin:/bin').split(':');
  var names = ['zenity', 'kdialog'];
  for (var i = 0; i < names.length; i++) for (var j = 0; j < dirs.length; j++) if (dirs[j] && fs.existsSync(path.join(dirs[j], names[i]))) return names[i];
  return '';
}
/* audio output (macaudio.js): MPD's sound outputs, one per device of the Mac. MAC_MPD_CONF from xplorio-services.sh
   (only there; MPD_CONF above falls back to Volumio's /etc/mpd.conf, which Xplorio never writes) */
var macaudio = require('./macaudio.js'), linuxaudio = require('./linuxaudio.js');
var MAC_MPD_CONF = process.env.MPD_CONF || '';
function mpdPing(tries, cb) {
  mpdPlayer.mpd(['ping'], function(e){ if (!e || tries <= 0) return cb(e); setTimeout(function(){ mpdPing(tries - 1, cb); }, 500); });
}
var winReg = new macaudio.WinRegDevices(function(args, cb){       /* the sound devices from the registry (Windows) */
  cp.execFile('reg', args, {timeout: 10000, maxBuffer: 8 * 1024 * 1024, windowsHide: true}, function(e, out){ cb(e, e ? '' : String(out)); });
});
var macAudio = new macaudio.MacAudio({
  mpd: function(cmds, cb){ mpdPlayer.mpd(cmds, cb); }, confFile: MAC_MPD_CONF, prefFile: path.join(DATA_DIR, 'audio-output.json'), type: process.platform === 'win32' ? 'wasapi' : process.platform === 'linux' ? 'alsa' : 'osx',
  systemType: function(){ return process.platform === 'linux' ? linuxaudio.systemType() : ''; },
  devices: function(cb){
    if (process.env.XPLORIO_AUDIO_DEVICES) return fs.readFile(process.env.XPLORIO_AUDIO_DEVICES, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') {                   /* Windows: active playback devices from the registry (WASAPI names) */
      return cp.execFile('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + macaudio.WIN_DEVICES],
        {timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true}, function(e, out){ cb(e, e ? '' : macaudio.parseWinDevices(String(out))); });
    }
    if (process.platform === 'linux') return linuxaudio.list(cb);   /* Linux: ALSA's cards from /proc/asound */
    if (process.platform !== 'darwin') return cb(new Error('nodevices'));
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');     /* Core Audio's own names: the ones MPD looks for */
    if (fs.existsSync(helper)) return cp.execFile(helper, [], {timeout: 15000}, function(e, out){ cb(e, out); });
    cp.execFile('system_profiler', ['SPAudioDataType', '-json'], {timeout: 30000, maxBuffer: 4 * 1024 * 1024}, function(e, out){ cb(e, out); });
  },
  listDevices: function(cb){                              /* only the Core Audio helper: quick, knows uid and the Mac's output */
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');
    if (process.env.XPLORIO_AUDIO_DEVICES) return fs.readFile(process.env.XPLORIO_AUDIO_DEVICES, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') return winReg.list(cb);   /* Windows: reg.exe is quick (no PowerShell every 5 s) */
    if (process.platform === 'linux') return linuxaudio.list(cb);
    if (!fs.existsSync(helper)) return cb(new Error('nodevices'));
    cp.execFile(helper, [], {timeout: 10000}, function(e, out){ cb(e, out); });
  },
  setDefault: function(uid, cb){
    var helper = path.join(__dirname, '..', 'mac', 'audiodevices');
    if (process.env.XPLORIO_AUDIO_SET) return fs.appendFile(process.env.XPLORIO_AUDIO_SET, uid + '\n', cb);       /* tests */
    cp.execFile(helper, ['set', uid], {timeout: 10000}, function(e){ cb(e); });
  },
  decoders: function(cb){
    if (process.env.XPLORIO_MPD_VERSION) return fs.readFile(process.env.XPLORIO_MPD_VERSION, 'utf8', cb);   /* tests */
    cp.execFile(process.env.MPD_BIN || 'mpd', ['--version'], {timeout: 10000, maxBuffer: 1024 * 1024}, function(e, out){ cb(e, out); });
  },
  linked: function(cb){                                   /* the libraries of mpd: with libavfilter it has the hdcd filter */
    if (process.env.XPLORIO_MPD_LINKED) return fs.readFile(process.env.XPLORIO_MPD_LINKED, 'utf8', cb);   /* tests */
    if (process.platform === 'win32') return cb(null, '');            /* musicpd.org builds it without libavfilter */
    var bin = process.env.MPD_BIN || ['/opt/local/bin/mpd', '/opt/homebrew/bin/mpd', '/usr/local/bin/mpd', '/usr/bin/mpd'].filter(function(f){ return fs.existsSync(f); })[0];
    if (!bin) return cb(new Error('mpd'));
    cp.execFile(process.platform === 'darwin' ? 'otool' : 'ldd', process.platform === 'darwin' ? ['-L', bin] : [bin],
      {timeout: 10000, maxBuffer: 1024 * 1024}, function(e, out){ cb(e, out); });
  },
  restart: function(cb){ mpdRestart(cb); }
});
/* restart MPD with a changed mpd.conf. "mpd <conf> --kill" needs pid_file in mpd.conf (older setups from ~/xplorio-mpd
   have none): if MPD still answers after that, the PID from xplorio-services.sh (run/mpd.pid) is stopped. Only when the
   old MPD is gone is the new one started (else it cannot get the port and the old one keeps playing unchanged) */
function mpdDown(tries, cb) {
  mpdPlayer.mpd(['ping'], function(e){ if (e) return cb(true); if (tries <= 0) return cb(false); setTimeout(function(){ mpdDown(tries - 1, cb); }, 250); });
}
/* Windows (Xplorio4Win): MPD's "kill" command, if need be taskkill; start again hidden. The new PID goes into
   run/pids.txt, which the start script stops on Enter and the update stops before replacing files */
function mpdRestartWin(cb) {
  var bin = process.env.MPD_BIN || 'mpd.exe', pids = process.env.XPLORIO_RUN ? path.join(process.env.XPLORIO_RUN, 'pids.txt') : '';
  function start() {
    try {
      var ch = cp.spawn(bin, [MAC_MPD_CONF], {detached: true, stdio: 'ignore', windowsHide: true});
      ch.on('error', function(e){ console.error('MPD restart failed: ' + e.message); });
      ch.unref();
      require('./lowprio.js').higher(ch.pid);         /* MPD before the analysis and everything else ("above normal") */
      if (pids && ch.pid) { try { fs.appendFileSync(pids, ch.pid + '\r\n'); } catch (e) { /* the update then misses it */ } }
    } catch (e) { console.error('MPD restart failed: ' + e.message); }
    mpdPing(40, cb);
  }
  console.error('MPD: restarting for the changed mpd.conf');
  mpdPlayer.mpd(['kill'], function(){
    mpdDown(20, function(down){
      if (down) return setTimeout(start, 500);
      cp.execFile('taskkill', ['/IM', path.basename(bin), '/F'], {timeout: 10000, windowsHide: true}, function(){
        mpdDown(20, function(down2){
          if (!down2) { console.error('MPD restart failed: the running MPD did not stop'); return cb(new Error('restart')); }
          setTimeout(start, 500);
        });
      });
    });
  });
}
/* Linux (Xplorio4Linux): MPD is the systemd service xplorio-mpd of the user */
function mpdRestartLinux(cb) {
  console.error('MPD: restarting for the changed mpd.conf');
  cp.execFile(SYSTEMCTL, ['--user', 'restart', 'xplorio-mpd.service'], {timeout: 30000}, function(e){
    if (e) { console.error('MPD restart failed: ' + e.message); return cb(new Error('restart')); }
    mpdPing(40, cb);
  });
}
function mpdRestart(cb) {
  if (process.platform === 'win32') return mpdRestartWin(cb);
  if (onLinux()) return mpdRestartLinux(cb);
  var bin = process.env.MPD_BIN || 'mpd', pidFile = process.env.XPLORIO_RUN ? path.join(process.env.XPLORIO_RUN, 'mpd.pid') : '';
  function killByPid(done) {
    var pid = 0;
    try { pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10) || 0; } catch (e) { /* none */ }
    if (!pid) return done();
    cp.execFile('ps', ['-p', String(pid), '-o', 'comm='], {timeout: 5000}, function(e, out){
      if (!e && /mpd\s*$/.test(String(out).trim())) { try { process.kill(pid, 'SIGTERM'); } catch (e2) { /* gone */ } }
      done();
    });
  }
  function start() {
    try {                                                /* as xplorio-services.sh: in the foreground, detached (MPD's own fork dies on older macOS) */
      var ch = cp.spawn(bin, [MAC_MPD_CONF, '--no-daemon'], {detached: true, stdio: 'ignore'});
      ch.on('error', function(e){ console.error('MPD restart failed: ' + e.message); });
      ch.unref();
      if (pidFile && ch.pid) { try { fs.writeFileSync(pidFile, String(ch.pid)); } catch (e) { /* stop then falls back to --kill */ } }
    } catch (e) { console.error('MPD restart failed: ' + e.message); }
    mpdPing(40, cb);
  }
  console.error('MPD: restarting for the changed mpd.conf');
  cp.execFile(bin, [MAC_MPD_CONF, '--kill'], {timeout: 15000}, function(){
    mpdDown(12, function(down){
      if (down) return setTimeout(start, 500);
      killByPid(function(){
        mpdDown(32, function(down2){
          if (!down2) { console.error('MPD restart failed: the running MPD did not stop'); return cb(new Error('restart')); }
          setTimeout(start, 500);
        });
      });
    });
  });
}
/* HDCD decoding (hdcdauto.js): only where Xplorio writes mpd.conf (Mac, Linux, Windows). The setting is kept in
   hdcd-decode.json ({on}); until it was chosen, decoding switches itself on once the probe has found an album with an
   audible HDCD effect and MPD has the filter (MPD restarts once for it, only while nothing plays) */
var HDCD_FILE = path.join(DATA_DIR, 'hdcd-decode.json');
var hdcdAuto = playerIsMpd() && MAC_MPD_CONF ? new (require('./hdcdauto.js').HdcdAuto)({
  mpd: mpdOne, scan: hdcdScan, audio: macAudio,
  on: function(){ return macaudio.blocks(macAudio.conf()).some(macaudio.isTwin); }
}) : null;
function hdcdChosen() { try { return typeof JSON.parse(fs.readFileSync(HDCD_FILE, 'utf8')).on === 'boolean'; } catch (e) { return false; } }
function hdcdSwitchOn() {
  if (!hdcdAuto || hdcdChosen() || !hdcdScan.report().effect || macAudio.busy) return;
  if (macAudio.conf().indexOf(macaudio.BEGIN) < 0 || hdcdAuto.o.on()) return;
  macAudio.hdcdOk(function(ok){
    if (!ok) return;
    mpdOne('status', function(e, st){
      if (e || !st || st.state === 'play') return setTimeout(hdcdSwitchOn, 30 * 60000).unref();   /* playing: try again later */
      macAudio.setHdcd(true, function(e2){
        if (e2) return console.error('hdcd: switching on failed: ' + e2.message);
        console.error('hdcd: decoding switched on (an album with HDCD effect was found)');
        try { writeAtomic(HDCD_FILE, JSON.stringify({on: true, auto: true})); } catch (x) { /* asked again next time */ }
      });
    });
  });
}
if (hdcdAuto) setTimeout(hdcdSwitchOn, 2 * 60000).unref();

/* USB DAC switched off and on again: MPD opens it again (macaudio.js watch). Windows: each look starts reg.exe, so only
   while MPD plays, pauses or reports an error (stopped, MPD has closed the device and opens it anew on play; a DAC
   that came back meanwhile is noticed at the first look after that) and every 10 s instead of 5 */
var audioWatchAt = 0;
setInterval(function(){
  if (!onLocal() || !MAC_MPD_CONF) return;
  function look() { macAudio.watch(function(e, back){ if (back && back.length) console.error('audio: ' + back.join(', ') + ' is back, output opened again'); }); }
  if (process.platform !== 'win32') return look();
  if (Date.now() - audioWatchAt < 9500) return;
  mpdPlayer.mpd(['status'], function(e, lists){
    var f = e ? {} : mpdplayer.fields(lists[0]);
    if (f.state !== 'play' && f.state !== 'pause' && !f.error) return;     /* error: e.g. the device failed on play */
    audioWatchAt = Date.now();
    look();
  });
}, 5000).unref();
function doMacAudio(body, cb) {
  function answer(e, extra) {
    if (e) return cb(200, {ok: false, error: /^(busy|nodevices|output|conf|value|restart|kind|version)$/.test(e.message) ? 'audio.' + e.message : 'audio.mpd'});
    macAudio.status(function(e2, st){
      if (e2) return cb(200, {ok: false, error: 'audio.mpd'});
      st.ok = true; st.done = body.action; st.canScan = !!MAC_MPD_CONF; st.win = process.platform === 'win32'; st.linux = onLinux(); if (extra) st.devices = extra.devices;
      cb(200, st);
    });
  }
  if (body.action === 'audioSelect') return macAudio.select(/^via:/.test(String(body.id)) ? String(body.id) : +body.id, answer);
  if (body.action === 'audioScan') {
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    var so = {};                                       /* expert settings per device: only those sent, for the device named */
    if (typeof body.device === 'string' && body.device) so.device = body.device;
    ['exclusive', 'fixedVolume', 'dop'].forEach(function(k){ if (typeof body[k] === 'boolean') so[k] = body[k]; });
    return macAudio.scan(so, answer);
  }
  if (body.action === 'audioHdcd') {                     /* HDCD decoding by itself on/off (hdcdauto.js) */
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    return macAudio.setHdcd(!!body.on, function(e){
      if (!e) { try { writeAtomic(HDCD_FILE, JSON.stringify({on: !!body.on})); } catch (x) { /* the choice holds until a restart */ } }
      if (!e && hdcdAuto) hdcdAuto.check();
      answer(e);
    });
  }
  if (body.action === 'audioDsd') {
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    return macAudio.setDsd(!!body.on, function(e){ answer(e); });
  }
  if (body.action === 'audioStream') {
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    return macAudio.setStream(String(body.stream || ''), function(e){ answer(e); });
  }
  if (body.action === 'audioBuffer') {
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    return macAudio.setBuffer(parseInt(body.kib, 10) || 0, function(e){ answer(e); });
  }
  if (body.action === 'audioCache') {
    if (!MAC_MPD_CONF) return cb(200, {ok: false, error: 'audio.conf'});
    return macAudio.setInputCache(parseInt(body.mb, 10) || 0, function(e){ answer(e); });
  }
  answer(null);
}

/* password for the services and the file manager, set on the Mac's settings page (on Volumio: the plugin's page).
   Changing it needs the current one; answers with a login key for this device (a new password logs out all others) */
function doMacPassword(body, cb) {
  var pw = String(body.password || '').slice(0, 200);
  if (pw.length < adminpass.MIN_LEN) return cb(200, {ok: false, error: 'short'});
  // the first password can only be set on the Mac itself, or anyone on the network could take over
  if (onLocal() && !adminAuth.isSet() && body._local === false) return cb(200, {ok: false, error: 'pwneeded'});
  function set() {
    try { adminAuth.setPassword(pw); } catch (e) { return cb(200, {ok: false, error: 'fs'}); }
    adminAuth.login(pw, Date.now(), function(r){
      var rd = macSettings.read(appConfig()); rd.ok = true; rd.pw = true; rd.done = 'password'; rd.token = r && r.ok ? r.token : '';
      cb(200, rd);
    });
  }
  if (!adminAuth.isSet()) return set();
  adminAuth.verify(String(body.current || '').slice(0, 200), Date.now(), function(r){
    if (!r || !r.ok) return cb(200, {ok: false, error: r && r.error === 'locked' ? 'locked' : 'auth', wait: r && r.wait});
    set();
  });
}

/* library info like Volumio's (MPD stats) and whether MPD is reading it right now */
function macLibrary(cb) {
  var mc = {host: MPD_HOST, port: MPD_PORT};
  libcheck.mpdCommand(mc, 'stats', function(err, st){
    if (err || !st) return cb(null);
    var lib = {artists: +st.artists || 0, albums: +st.albums || 0, songs: +st.songs || 0,
               playtime: +st.db_playtime || 0, updated: (+st.db_update || 0) * 1000};
    libcheck.mpdCommand(mc, 'status', function(e2, s2){ lib.updating = !e2 && !!(s2 && s2.updating_db); cb(lib); });
  });
}

function doMac(req, res, route) {
  if (!playerIsMpd()) return send(res, 404, {ok: false, error: 'player is volumio'});
  if (req.method === 'GET' && route === '/mac/audio') return doMacAudio({action: 'status'}, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/mac/volume') {   /* the volume slider: amplifier or MPD (macaudio.js ampOutput) */
    /* target: the amplifier the sound goes into ('rotel', 'marantz') or null; amp: true for any (older pages) */
    var vc = appConfig(), amps = {};
    if (vc.ROTEL === true) amps.rotel = vc.ROTEL_OUTPUTS || [];
    if (vc.MARANTZ === true) amps.marantz = vc.MARANTZ_OUTPUTS || [];
    var first = vc.ROTEL === true ? 'rotel' : vc.MARANTZ === true ? 'marantz' : null;
    if (!onLocal() || !MAC_MPD_CONF) return send(res, 200, {ok: true, amp: !!first, target: first});
    return macAudio.ampFor(amps, function(e, t){ t = e ? first : t || null; send(res, 200, {ok: !e, amp: !!t, target: t}); });
  }
  if (route === '/mac/analysis') return doMacAnalysis(req, res);
  if (route === '/mac/rsgain') return doMacRsgain(req, res);
  if (route === '/mac/import') return doMacImport(req, res);
  if (route === '/mac/backup') return doMacBackup(req, res);
  if (route === '/mac/update') return doMacUpdate(req, res);
  if (route !== '/mac/settings') return send(res, 404, {ok: false, error: 'unknown path'});
  if (req.method === 'GET') {
    var rd = macSettings.read(appConfig()); rd.pw = adminAuth.isSet();
    return macLibrary(function(lib){ rd.library = lib; send(res, 200, rd); });
  }
  if (req.method !== 'POST') return send(res, 404, {ok: false, error: 'unknown path'});
  var data = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var body;
    try { body = JSON.parse(data) || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    if (body.action === 'password') return doMacPassword(body, function(c, o){ send(res, c, o); });
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (/^audio/.test(String(body.action))) return doMacAudio(body, function(c, o){ send(res, c, o); });
    if (body.action === 'libraryScan') {                 /* "Update library": new and changed files; full: read everything again */
      return mpdPlayer.mpd([body.full ? 'rescan' : 'update'], function(e){
        if (e) return send(res, 200, {ok: false, error: 'fs'});
        albumsAfterScan(0);                                /* new albums show up in the album list, deleted ones go */
        var o = macSettings.read(appConfig()); o.pw = adminAuth.isSet(); o.done = 'libraryScan';
        setTimeout(function(){ macLibrary(function(lib){ o.library = lib; send(res, 200, o); }); }, 300);
      });
    }
    macSettings.command(body, appConfig(), function(c, o){
      if (o && o.ok && o.done === 'essentiaLink') audioStore.reload(true);
      if (o && o.ok && o.done === 'settings') { appConfigCache = null; extraHostsAt = 0; rotelSync(); }
      send(res, c, o);
    });
  });
}

/* ---------- audio analysis on the Mac (essentiarun.js, tools/essentia/analyse.py in the app): GET /mac/analysis = state,
   POST /mac/analysis {action: start|retry|stop|check} or {nightly: bool} or {fast: bool}; changes need the password if one is set.
   Writes into essentia.jsonl, or into the file it links to (so the link stays a link). */
var essentiarun = require('./essentiarun.js'), essRun = null;
var essentiaclean = require('./essentiaclean.js');
function essScript() {
  var a = [path.join(__dirname, '..', 'essentia', 'analyse.py'), path.join(__dirname, '..', 'tools', 'essentia', 'analyse.py')];
  return fs.existsSync(a[0]) ? a[0] : a[1];
}
function essOut() {
  try { return fs.realpathSync(ESSENTIA_FILE); } catch (e) { /* not there yet, or a link to something missing */ }
  try { return path.resolve(path.dirname(ESSENTIA_FILE), fs.readlinkSync(ESSENTIA_FILE)); } catch (e2) { return ESSENTIA_FILE; }
}
/* the music folders to analyse; Windows: the folders behind INTERNAL/USB/NAS (junctions), as WSL sees them as plain folders */
function essRoots() {
  if (process.platform !== 'win32') return [MUSIC_ROOT];
  return ROOTS.map(function(r){ try { return fs.realpathSync(path.join(MUSIC_ROOT, r)); } catch (e) { return null; } }).filter(Boolean);
}
function essRunner() {
  if (!essRun) essRun = new essentiarun.Runner({
    script: essScript(), out: essOut, roots: essRoots, stateFile: path.join(DATA_DIR, 'essentia-run.json'), wsl: process.platform === 'win32',
    throttleFile: path.join(DATA_DIR, 'essentia-throttle'),
    log: function(t){ console.error(t); }, onDone: function(){ audioStore.reload(true); },
    busy: function(){ return !!(rgRun && rgRun.running()) || !!(musicImp && musicImp.running()); }
  });
  return essRun;
}
/* MPD's state on the Mac: {status: play|pause|stop} */
function doPlayState(cb) {
  mpdPlayer.mpd(['status'], function(err, lists){
    if (err) return cb(503, {ok: false, error: 'mpd'});
    var m = /^state: (\w+)/m.exec((lists[0] || []).join('\n'));
    cb(200, {status: m ? m[1] : 'stop'});
  });
}
/* while music plays, the Mac does not go to sleep (caffeinate: idle and system sleep; the display may still sleep).
   Ends when playback stops or the tag service ends (-w) */
/* Windows: the same with SetThreadExecutionState (system required) in a hidden PowerShell that waits for the tag service;
   the request ends with that process */
var WIN_AWAKE = "Add-Type -Namespace Xp -Name Pw -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; " +
                "[void][Xp.Pw]::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ";
var macAwake = null;
setInterval(function(){
  if (!onLocal()) return;
  doPlayState(function(code, o){
    var play = code === 200 && o.status === 'play';
    if (essRun) essRun.setPlaying(play);              /* analysis: one file at a time while music plays */
    if (rgRun) rgRun.setPlaying(play);                /* ReplayGain: the next folder with one thread while music plays */
    if (play && !macAwake) {
      try {
        macAwake = onWin()
          ? cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_AWAKE + process.pid], {stdio: 'ignore', windowsHide: true})
          : onLinux()      /* Linux: systemd-inhibit holds off sleep while its command (sleep) runs; ends with the tag service's unit
                              (without systemd there is none: the error below leaves macAwake empty) */
          ? cp.spawn('systemd-inhibit', ['--what=sleep:idle', '--who=Xplorio', '--why=Musik läuft', '--mode=block', 'sleep', 'infinity'], {stdio: 'ignore'})
          : cp.spawn('caffeinate', ['-i', '-s', '-w', String(process.pid)], {stdio: 'ignore'});
        macAwake.on('error', function(){ macAwake = null; });
        macAwake.on('exit', function(){ macAwake = null; });
      } catch (e) { macAwake = null; }
    } else if (!play && macAwake) { try { macAwake.kill(); } catch (e) { /* gone */ } macAwake = null; }
  });
}, 10000).unref();
process.on('exit', function(){ if (macAwake) { try { macAwake.kill(); } catch (e) { /* gone */ } } });

/* ReplayGain tags with rsgain (rsgainrun.js): GET /mac/rsgain = state, POST {action: start|stop} or {nightly}. Folders: the
   music folders' targets; the analysis entries of the files it writes are carried along; MPD reads the library afterwards */
var rsgainrun = require('./rsgainrun.js'), rgRun = null;
function rgRunner() {
  if (!rgRun) rgRun = new rsgainrun.Runner({
    dirs: function(){ return macSettings.music().filter(function(m){ return !m.missing; }).map(function(m){ return m.target; }); },
    walkRoot: function(){ return path.resolve(MUSIC_ROOT); }, essentia: essOut, stateFile: path.join(DATA_DIR, 'rsgain-run.json'),
    busy: function(){ return !!(essRun && essRun.child) || !!(musicImp && musicImp.running()); }, log: function(t){ console.error(t); },
    onDone: function(n){ audioStore.reload(true); if (n) mpdPlayer.mpd(['update'], function(){}); }
  });
  return rgRun;
}
function doMacRsgain(req, res) {
  if (!onLocal()) return send(res, 200, {ok: false, available: false});
  function state(extra) { var st = rgRunner().status(); st.available = true; st.win = process.platform === 'win32'; st.linux = onLinux(); if (extra) Object.keys(extra).forEach(function(k){ st[k] = extra[k]; }); send(res, 200, st); }
  if (req.method === 'GET') return state();
  var data = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var body;
    try { body = JSON.parse(data || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    var r = rgRunner();
    if (!body.action && body.nightly === undefined) return state();
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (body.nightly !== undefined) { r.setNightly(!!body.nightly); return state({done: 'nightly'}); }
    if (body.action === 'stop') { r.stop(); return state({done: 'stop'}); }
    if (body.action === 'start' && Array.isArray(body.uris)) {   /* only the folders of these files (tag editor: one album) */
      var roots = [];
      for (var k = 0; k < body.uris.length && k < 2000; k++) {
        var p = resolveUri(String(body.uris[k]));
        if (!p || p.missing) return send(res, 200, {ok: false, startError: 'roots'});
        var d = path.dirname(p.full);
        if (roots.indexOf(d) < 0) roots.push(d);
      }
      if (!roots.length || roots.length > 20) return send(res, 200, {ok: false, startError: 'roots'});
      return r.start(function(e){ state(e ? {startError: e} : {done: 'start', roots: roots.length}); }, {roots: roots, done: function(){}});
    }
    if (body.action === 'start') return r.start(function(e){ state(e ? {startError: e} : {done: 'start'}); });
    send(res, 400, {ok: false, error: 'unknown action'});
  });
}
setInterval(function(){ if (onLocal()) rgRunner().tick(); }, 5 * 60 * 1000).unref();

/* importing new music (musicimport.js): GET /mac/import = state of the current or last import;
   POST {action: 'start', source, rel (a music folder from the settings page), move, rsgain, analysis}, {action: 'dismiss'} */
var musicimport = require('./musicimport.js'), musicImp = null;
function musicImport() {
  if (!musicImp) musicImp = new musicimport.Import({musicRoot: path.resolve(MUSIC_ROOT), mpd: mpdPlayer.mpd, rsgain: rgRunner(), analysis: essRunner(), recognize: albumRecognize,
    log: function(t){ console.error(t); }, onDone: function(){ audioStore.reload(true); albumChecked = 0; }});
  return musicImp;
}
function doMacImport(req, res) {
  if (!onLocal()) return send(res, 200, {ok: false, available: false});
  if (req.method === 'GET') return send(res, 200, musicImport().status());
  var data = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var body;
    try { body = JSON.parse(data || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    if (['start', 'resume', 'dismiss', 'recheck'].indexOf(body.action) < 0) return send(res, 200, musicImport().status());
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (body.action === 'recheck') return musicImport().recheck(function(){ send(res, 200, musicImport().status()); });
    if (body.action === 'dismiss') { musicImport().dismiss(); return send(res, 200, musicImport().status()); }
    if ((essRun && essRun.child) || (rgRun && rgRun.running())) return send(res, 200, {ok: false, error: 'busy'});
    if (body.action === 'resume') return musicImport().resume(function(e){
      var st = musicImport().status();
      if (e) { st.ok = false; st.error = e; }
      send(res, 200, st);
    });
    var m = macSettings.music().filter(function(x){ return x.rel === String(body.rel) && !x.missing; })[0];
    if (!m) return send(res, 200, {ok: false, error: 'target'});
    if ((essRun && essRun.child) || (rgRun && rgRun.running())) return send(res, 200, {ok: false, error: 'busy'});
    musicImport().start({source: String(body.source || ''), rel: m.rel, target: m.target, move: !!body.move,
                         rsgain: !!body.rsgain, analysis: !!body.analysis}, function(e){
      var st = musicImport().status();
      if (e) { st.ok = false; st.error = e; }
      if (e === 'exists') st.conflict = musicImport().conflict();   /* below import, e.g. "Madonna/Music" */
      send(res, 200, st);
    });
  });
}
process.on('exit', function(){ if (rgRun) rgRun.stop(); });

/* backup of Xplorio's own data (macbackup.js): GET /mac/backup = state; POST {action: 'start'}, {target}, {nightly}.
   Settings folder: XPLORIO_SUPPORT (xplorio-services.sh), else the folder of XPLORIO_RUN */
var macbackup = require('./macbackup.js'), macupdate = require('./macupdate.js'), macBak = null, macUpd = null;
function macSupport() {
  return process.env.XPLORIO_SUPPORT || (process.env.XPLORIO_RUN ? path.dirname(process.env.XPLORIO_RUN) : path.join(os.homedir(), 'Library', 'Application Support', 'Xplorio'));
}
function macBackup() {
  if (macBak) return macBak;
  var sup = macSupport(), settings = [{from: path.join(sup, 'xplorio.conf'), as: 'einstellungen/xplorio.conf'},
                                      {from: path.join(sup, 'config.local.js'), as: 'einstellungen/config.local.js'}];
  if (MAC_MPD_CONF) {
    settings.push({from: MAC_MPD_CONF, as: 'einstellungen/mpd.conf'});
    var pl = '';
    try { pl = (fs.readFileSync(MAC_MPD_CONF, 'utf8').match(/^\s*playlist_directory\s+"([^"]+)"/m) || [])[1] || ''; } catch (e) { /* none */ }
    if (pl) settings.push({from: pl, as: 'einstellungen/playlists'});
  }
  macBak = new macbackup.Backup({dataDir: DATA_DIR, settings: settings, stateFile: path.join(DATA_DIR, 'backup-run.json'),
                                 log: function(t){ console.error(t); }});
  return macBak;
}
function macBody(req, res, cb) {
  var data = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var body;
    try { body = JSON.parse(data || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    cb(body);
  });
}
function doMacBackup(req, res) {
  if (!onLocal()) return send(res, 200, {ok: false, available: false});
  function state(extra) { var st = macBackup().status(); st.available = true; if (extra) Object.keys(extra).forEach(function(k){ st[k] = extra[k]; }); send(res, 200, st); }
  if (req.method === 'GET') return state();
  macBody(req, res, function(body){
    var b = macBackup();
    if (!body.action && body.nightly === undefined && body.target === undefined) return state();
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (body.target !== undefined) { var e = b.setTarget(String(body.target).slice(0, 1000)); return state(e ? {setError: e} : {done: 'target'}); }
    if (body.nightly !== undefined) { b.setNightly(!!body.nightly); return state({done: 'nightly'}); }
    if (body.action === 'start') return b.start(function(e2){ state(e2 ? {startError: e2} : {done: 'start'}); });
    send(res, 400, {ok: false, error: 'unknown action'});
  });
}
setInterval(function(){ if (onLocal()) macBackup().tick(); }, 5 * 60 * 1000).unref();

/* updating Xplorio (macupdate.js, tools/mac/xplorio-update.sh): GET /mac/update = installed and newest version;
   POST {action: 'check'} asks GitHub again, {branch} chooses the branch ('' = default), {action: 'install'} starts the update (Xplorio quits and starts again) */
function macUpdater() {
  if (!macUpd) {
    var win = onWin(), lin = onLinux();
    var a = win ? [path.join(__dirname, '..', 'tools', 'win', 'xplorio-update.ps1')]
      : lin ? [path.join(__dirname, '..', 'tools', 'linux', 'xplorio-update.sh')]
      : [path.join(__dirname, '..', 'mac', 'xplorio-update.sh'), path.join(__dirname, '..', 'tools', 'mac', 'xplorio-update.sh')];
    macUpd = new macupdate.Updater({repo: process.env.XPLORIO_REPO || 'Celindir69/xplorio', windows: win, linux: lin, noSystemd: lin && !!process.env.XPLORIO_SYSTEMCTL,
      branch: function(){ return process.env.XPLORIO_UPDATE_BRANCH || ''; }, defaultBranch: win || lin ? 'main' : 'claude/project-thread-6k5f1h',
      stateFile: path.join(macSupport(), 'update.json'), settingsFile: path.join(macSupport(), 'update-settings.json'), script: fs.existsSync(a[0]) ? a[0] : a[1] || a[0],
      logFile: win || lin ? path.join(process.env.XPLORIO_LOG || path.join(macSupport(), 'logs'), 'update.log') : path.join(os.homedir(), 'Library', 'Logs', 'Xplorio', 'update.log'),
      env: lin ? {XPLORIO_SUPPORT: macSupport(), XPLORIO_APP: path.join(__dirname, '..')} : {XPLORIO_SUPPORT: macSupport()},
      /* start at login: only on the Mac and only from inside Xplorio.app (…/Xplorio.app/Contents/Resources/xplorio/tags) */
      agent: win || lin ? '' : process.env.XPLORIO_LAUNCH_AGENT || path.join(os.homedir(), 'Library', 'LaunchAgents', 'local.xplorio.autostart.plist'),
      app: win || lin ? '' : macAppPath()});
  }
  return macUpd;
}
function macAppPath() {
  var a = path.resolve(__dirname, '..', '..', '..', '..');
  return /\.app$/.test(a) ? a : '';
}
function doMacUpdate(req, res) {
  if (!onLocal()) return send(res, 200, {ok: false, available: false});
  function state(force, extra) {
    macUpdater().status(force, function(st){ st.available = true; st.linux = onLinux(); if (extra) Object.keys(extra).forEach(function(k){ st[k] = extra[k]; }); send(res, 200, st); });
  }
  if (req.method === 'GET') return state(false);
  macBody(req, res, function(body){
    if (body.action === 'check') return state(true, {done: 'check'});
    if (body.action !== 'install' && body.branch === undefined && body.autostart === undefined) return state(false);
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (body.autostart !== undefined) { var ae = macUpdater().setAutostart(!!body.autostart); return state(false, ae ? {startError: ae} : {done: 'autostart'}); }
    if (body.branch !== undefined) { var be = macUpdater().setBranch(body.branch); return state(true, be ? {startError: be} : {done: 'branch'}); }
    if ((essRun && essRun.child) || (rgRun && rgRun.running()) || (musicImp && musicImp.running()) || (macBak && macBak.running()))
      return state(false, {startError: 'busy'});
    macUpdater().install(function(e){ state(false, e ? {startError: e} : {done: 'install'}); });
  });
}
function doMacAnalysis(req, res) {
  if (!onLocal()) return send(res, 200, {ok: false, available: false});
  function state(extra, force) {
    essRunner().status(function(st){ st.available = true; st.wsl = process.platform === 'win32'; st.linux = onLinux(); if (extra) Object.keys(extra).forEach(function(k){ st[k] = extra[k]; }); send(res, 200, st); }, force);
  }
  if (req.method === 'GET') return state();
  var data = '';
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) req.destroy(); });
  req.on('end', function(){
    var body;
    try { body = JSON.parse(data || '{}') || {}; } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    var r = essRunner();
    if (!body.action && body.nightly === undefined && body.fast === undefined) return state();
    if (authFail(body)) return send(res, 200, {ok: false, error: authFail(body)});
    if (body.nightly !== undefined) { r.setNightly(!!body.nightly); return state({done: 'nightly'}); }
    if (body.fast !== undefined) { r.setFast(!!body.fast); return state({done: 'fast'}); }
    if (body.action === 'check') return state({done: 'check'}, true);
    if (body.action === 'stop') { r.stop(); return state({done: 'stop'}); }
    if (body.action === 'start' && Array.isArray(body.uris)) {   /* only the folders of these files (tag editor: one album) */
      var roots = [];
      for (var k = 0; k < body.uris.length && k < 2000; k++) {
        var p = resolveUri(String(body.uris[k]));
        if (!p || p.missing) return send(res, 200, {ok: false, startError: 'roots'});
        var d = path.dirname(p.full);
        if (roots.indexOf(d) < 0) roots.push(d);
      }
      if (!roots.length || roots.length > 20) return send(res, 200, {ok: false, startError: 'roots'});
      return r.start(function(e){ state(e ? {startError: e} : {done: 'start', roots: roots.length}); }, {roots: roots, done: function(){}});
    }
    if (body.action === 'start' || body.action === 'retry') return r.start(function(e){ state(e ? {startError: e} : {done: 'start'}); }, {retry: body.action === 'retry'});   /* retry: files with errors once more */
    if (body.action === 'cleanCheck' || body.action === 'clean') {   /* "Clean up analysis": count first, then remove */
      if (r.child || (rgRun && rgRun.running()) || (musicImp && musicImp.running())) return state({startError: 'running'});
      var inside = [path.resolve(MUSIC_ROOT)], bases = [path.resolve(MUSIC_ROOT)];
      macSettings.music().forEach(function(m){
        inside.push(m.target); bases.push(path.resolve(MUSIC_ROOT, m.slot));
        try { inside.push(fs.realpathSync(m.target)); } catch (e) { /* drive not there */ }
      });
      return essentiaclean.clean({file: essOut(), inside: inside, bases: bases, dry: body.action === 'cleanCheck', local: process.platform === 'win32' ? essentiarun.winPath : null}, function(e, c){
        if (e) return state({startError: 'clean'});
        if (c.cleaned) audioStore.reload(true);
        state({done: body.action, clean: c});
      });
    }
    send(res, 400, {ok: false, error: 'unknown action'});
  });
}
setInterval(function(){ if (onLocal()) essRunner().tick(); }, 5 * 60 * 1000).unref();
process.on('exit', function(){ if (essRun) essRun.stop(); });   /* Ctrl-C for the run: what is done stays, the next run continues */

/* ---------- amplifier bridges on the Mac and Windows (XPLORIO_ROTEL=manage, set by tools/mac/xplorio-services.sh and tools/win/xplorio-start.ps1) ----------
   On Volumio the plugin runs rotel/rotel-bridge.js as a service. On the Mac the tag service runs it as a child while
   APP_CONFIG.ROTEL is on and ROTEL_HOST is set, and starts it again when its settings change (it reads them at the start).
   The same script runs a second time for a Marantz receiver (AMP_BRAND=marantz) while MARANTZ is on and MARANTZ_HOST set.
   xplorio-services.sh stop ends them together with the tag service. */
var ROTEL_SCRIPT = path.join(__dirname, '..', 'rotel', 'rotel-bridge.js');
function ampBridge(brand, label, defPort) {
  var P = brand === 'marantz' ? 'MARANTZ' : 'ROTEL';
  var b = {child: null, key: '', timer: null, since: null, gen: 0, starting: false};
  function port(c) { return c[P + '_PORT'] || defPort; }
  b.wanted = function() { var c = appConfig(); return process.env.XPLORIO_ROTEL === 'manage' && c[P] === true && !!c[P + '_HOST']; };
  b.sync = function sync() {
    if (process.env.XPLORIO_ROTEL !== 'manage') return;
    var c = appConfig(), want = c[P] === true && !!c[P + '_HOST'];
    var key = want ? JSON.stringify([c[P + '_HOST'], c[P + '_MODEL'], c[P + '_AMP_PORT'], c[P + '_PORT'], c[P + '_INPUTS'], c[P + '_XPLORIO_INPUTS'], c[P + '_TURNTABLE_INPUTS'], c[P + '_PROFILE'], c.ALLOWED_HOSTS]) : '';
    if (key === b.key && (!want || b.child || b.starting)) return;
    b.key = key;
    var gen = ++b.gen;                                   /* a newer call wins over a start still on its way */
    clearTimeout(b.timer);
    var old = b.child;
    b.child = null; b.since = null;
    if (old) { try { old.kill('SIGTERM'); } catch (e) { /* gone */ } }
    b.starting = false;
    if (!want) return;
    b.starting = true;
    b.timer = setTimeout(function(){ rotelFreePort(port(c), start); }, old ? 800 : 0);   /* the old one frees the port first */
    function start(busy) {
      if (gen !== b.gen) return;
      b.starting = false;
      if (busy) {                                        /* another program has the port: say so once a minute, not every 10 s */
        console.error(label + ' bridge: port ' + port(c) + ' is used by another program (' + busy + '), trying again in 60 s');
        b.key = ''; b.timer = setTimeout(sync, 60000);
        return;
      }
      var env = {};
      Object.keys(process.env).forEach(function(k){ env[k] = process.env[k]; });
      env.APP_CONFIG_DIR = APP_CONFIG_DIR; env.HTTP_PORT = String(port(c));
      delete env.ROTEL_HOST; delete env.ROTEL_PORT; delete env.ROTEL_MODEL;
      if (brand === 'marantz') env.AMP_BRAND = 'marantz'; else delete env.AMP_BRAND;
      env.XPLORIO_ROTEL_PARENT = String(process.pid);   /* ends with the tag service (rotel-bridge.js) */
      var ch = b.child = cp.spawn(process.execPath, [ROTEL_SCRIPT], {env: env, stdio: ['ignore', 'inherit', 'inherit']});
      b.since = Date.now();
      console.error(label + ' bridge started (' + c[P + '_HOST'] + ')');
      ch.on('exit', function(code){
        if (b.child !== ch) return;                      /* stopped here */
        b.child = null; b.key = ''; b.since = null;
        console.error(label + ' bridge ended (' + code + '), starting again in 10 s');
        b.timer = setTimeout(sync, 10000);
      });
    }
  };
  b.restart = function() { b.key = ''; b.sync(); };
  return b;
}
var rotelBridge = ampBridge('rotel', 'Rotel', 8765), marantzBridge = ampBridge('marantz', 'Marantz', 8767);
function rotelWanted() { return rotelBridge.wanted(); }
function rotelSync() { rotelBridge.sync(); marantzBridge.sync(); }
/* a Rotel bridge left over from before (tag service killed, update) still listening on the port: stopped, it is ours.
   cb(busy): busy = name of another program that has the port, else '' */
function rotelFreePort(port, cb) {
  if (+port === HTTP_PORT) return cb('the tag service itself');      /* never the tag service's own port */
  if (process.platform === 'win32') return cb('');                   /* no lsof; a leftover bridge ends with its tag service (XPLORIO_ROTEL_PARENT) */
  var lsof = fs.existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof';   /* not always on the PATH the services get */
  cp.execFile(lsof, ['-nP', '-t', '-iTCP:' + port, '-sTCP:LISTEN'], {timeout: 5000}, function(e, out){
    var pids = String(out || '').split('\n').map(function(x){ return parseInt(x, 10); }).filter(function(x){ return x > 1 && x !== process.pid; });
    if (!pids.length) return cb('');
    var other = '', left = pids.length, killed = false;
    pids.forEach(function(pid){
      cp.execFile('ps', ['-p', String(pid), '-o', 'command='], {timeout: 5000}, function(e2, cmd){
        cmd = String(cmd || '').trim();
        if (/rotel-bridge\.js/.test(cmd)) {
          try { process.kill(pid, 'SIGTERM'); killed = true; console.error('Rotel bridge: stopped a leftover bridge (PID ' + pid + ')'); } catch (e3) { /* gone */ }
        } else if (cmd) other = cmd.split(/\s+/)[0].split('/').pop();
        if (--left) return;
        if (other) return cb(other);
        setTimeout(function(){ cb(''); }, killed ? 800 : 0);
      });
    });
  });
}
process.on('exit', function(){ [rotelBridge, marantzBridge].forEach(function(b){ if (b.child) { try { b.child.kill('SIGTERM'); } catch (e) { /* gone */ } } }); });
if (process.env.XPLORIO_ROTEL === 'manage') { setTimeout(rotelSync, 1000); setInterval(rotelSync, 30000).unref(); }

/* ---------- HTTP ---------- */

function send(res, code, obj) {
  var h = guard.corsHeaders(res.xplorioOrigin);
  h['Content-Type'] = 'application/json; charset=utf-8';
  res.writeHead(code, h);
  res.end(JSON.stringify(obj));
}

/* additional allowed names of the player (APP_CONFIG.ALLOWED_HOSTS, XPLORIO_HOSTS); reread once a minute */
var extraHostsAt = 0, extraHostsList = [];
function extraHosts() {
  if (Date.now() - extraHostsAt > 60000) { extraHostsList = guard.extraHosts(appConfig(), process.env.XPLORIO_HOSTS); extraHostsAt = Date.now(); }
  return extraHostsList;
}

var server = http.createServer(function(req, res){
  try { handle(req, res); }
  catch (e) {                                           /* an error in one request does not take down the whole service */
    console.error('request ' + req.method + ' ' + req.url.split('?')[0] + ' failed: ' + (e && e.stack || e));
    if (!res.headersSent) send(res, 500, {ok: false, error: 'internal error'});
  }
});
function handle(req, res) {
  /* only the UI on this device (see guard.js) */
  var g = guard.check(req, req.method === 'POST', extraHosts());
  if (!g.ok) { res.writeHead(403, {'Content-Type': 'application/json; charset=utf-8', 'Vary': 'Origin'}); return res.end(JSON.stringify({ok: false, error: 'not allowed (' + g.reason + ')'})); }
  res.xplorioOrigin = g.origin;
  var route = req.url.split('?')[0];
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (route.indexOf('/mpd/') === 0) return doMpd(req, res, route);
  if (route.indexOf('/mac/') === 0) return doMac(req, res, route);
  if (req.method === 'GET' && route === '/stream')  return doStream(req, res);
  if ((req.method === 'GET' || req.method === 'HEAD') && route === '/track') return doTrack(req, res);
  if (req.method === 'GET' && route === '/trip/log') return doTripLog(req, res);
  if (req.method === 'GET' && route === '/remote')  { if (/[?&]trip=1(&|$)/.test(req.url)) tripListen(); return doRemoteGet(function(c, o){ send(res, c, o); }); }
  if (req.method === 'GET' && route === '/integrityfix') return doIntegrityFixGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/cdcheck') return doCdCheckGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/vu')      return doVu(req, res);
  if (req.method === 'GET' && route === '/vustatus') return doVuStatus(function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/art')     return send(res, 200, artState.info());
  if (req.method === 'GET' && route === '/art/events') return doArtEvents(req, res);
  if (req.method === 'GET' && route === '/art/mix') { var mq = url.parse(req.url, true).query; return send(res, 200, artState.mixFind(mq.artist, mq.title)); }
  /* tracks the AutoDJ plugin must never pick ("don't like", NoMix in the comment): {ok, files: ["USB/…", …]} */
  if (req.method === 'GET' && route === '/autodj/excluded') return send(res, 200, {ok: true, files: Object.keys(mixExcludedBase())});
  if (req.method === 'GET' && route === '/health')  return send(res, 200, {ok: true, lastfm: !!lfmKeys().key, similar: true, drives: drives.wholeList(MUSIC_ROOT), split: drives.splitList(MUSIC_ROOT), linux: onLinux()});
  if (req.method === 'GET' && route === '/lastfmapi') return doLastfmApi(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/history') return doHistory(function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/image')   return doImage(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/folderimage') return doFolderImage(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/coverstamps') return send(res, 200, {ok: true, stamps: coverStamps.all(), embedded: embeddedShown()});
  if (req.method === 'GET' && route === '/coverimage') return doCoverImage(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/releasecover') return doReleaseCoverImage(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/coverbestimage') return doCoverBestImage(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/coversearch') return doCoverSearch(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/scan')    return doScanGet(function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/trash')   return doTrashGet(function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/trashfiles') return doTrashFiles(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/check')   return doCheckGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && ['/genrelist', '/genrealbums', '/albumgenre', '/versions', '/decades', '/decadealbums', '/yearalbums', '/decadeprofile'].indexOf(route) >= 0)
    return doGenreLib(route, url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/tracknums') return doTrackNums(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/patterns') return send(res, 200, {ok: true, patterns: patternsLoad()});
  if (req.method === 'GET' && route === '/genres')  return doGenres(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/radiocover')  return doRadioCover(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/albumcover')  return doAlbumCover(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/stationlogo') return doStationLogo(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/playback') return doPlaybackGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/m4acodec') return doM4aCodec(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/bitrate') return doBitrate(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/hdcd') return doHdcd(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/mqa') return doMqa(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/signalpath') return doSignalPath(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/replaygain') return doReplayGain(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/sysinfo') return doSysinfo(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/warnings') return send(res, 200, sysWarn.list());
  if (req.method === 'GET' && route === '/services') return doServices(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/artistimage') return doArtistImage(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/lyricsoffset') return doOffsetGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/wikilink') return doWikiLinkGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/moodalbums') return doMoodAlbums(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/moodmix/text') return doMoodmixText(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/moodmix')  return doMoodmix(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/libstats') return doLibStats(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/moodtags') return doMoodtags(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/albumprofile') return doAlbumProfile(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/artistprofile') return doArtistProfile(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/gems') return doGems(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/together') return doTogether(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/togethermix') return doTogetherMix(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/similar') return doSimilar(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/suggest') return doSuggest(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/vinyl/cover') return doVinylCover(url.parse(req.url, true).query, res);
  if (req.method === 'GET' && route === '/vinyl') return doVinylGet(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/welcome') return doWelcome(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/discover') return doDiscover(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/random')  return doRandom(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/plays')   return doPlays(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/plays/resolve') return doResolve(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'GET' && route === '/lastfm')  return send(res, 200, {ok: true, recording: recording, lastfm: lfm.status(), listenbrainz: lbz.status()});
  if (req.method === 'GET' && route === '/artist')  return doArtist(url.parse(req.url, true).query, function(c, o){ send(res, c, o); });
  if (req.method === 'POST' && route === '/essentia') return doEssentiaUpload(req, res);
  if (req.method !== 'POST' || ['/read', '/write', '/undo', '/cover', '/scan', '/check', '/checkdone', '/genreok', '/patterns', '/remote', '/dupmove', '/filemove', '/cdcheck', '/integrityfix', '/trashrestore', '/trashdelete', '/files', '/dupfill', '/lastfm', '/lyricsoffset', '/wikilink', '/randommix', '/ratings', '/rate', '/service', '/servicelogin', '/power', '/playback', '/logs', '/applemusic', '/warnings', '/coverbest', '/albumid', '/albumsearch', '/albumrelease', '/vinyl', '/releasecover', '/art', '/art/seen', '/art/mix'].indexOf(route) < 0) return send(res, 404, {ok: false, error: 'unknown path'});
  var data = '', tooBig = false;
  req.setEncoding('utf8');
  req.on('data', function(d){ data += d; if (data.length > MAX_BODY) { tooBig = true; req.destroy(); } });
  req.on('end', function(){
    if (tooBig) return;
    var body;
    try { body = JSON.parse(data); } catch (e) { return send(res, 400, {ok: false, error: 'invalid JSON'}); }
    body = fromWhere(body, req);
    var fn = {'/read': doRead, '/write': doWrite, '/cover': doCover, '/scan': doScan, '/undo': doUndo, '/check': doCheckStart, '/checkdone': doCheckDone, '/genreok': doGenreOk, '/patterns': doPatterns, '/remote': doRemoteSet, '/dupmove': doDupMove, '/filemove': doFileMove, '/cdcheck': doCdCheck, '/integrityfix': doIntegrityFix, '/trashrestore': doTrashRestore, '/trashdelete': doTrashDelete, '/files': doFiles, '/dupfill': doDupFill, '/lastfm': doLastfm, '/lyricsoffset': doOffsetSet, '/wikilink': doWikiLinkSet, '/randommix': doRandomMix, '/ratings': doRatings, '/rate': doRate, '/service': doService, '/servicelogin': doServiceLogin, '/power': doPower, '/logs': doLogs, '/playback': doPlaybackSet, '/applemusic': doAppleMusic, '/warnings': doWarningsRead, '/coverbest': doCoverBest, '/albumid': doAlbumId, '/albumsearch': doAlbumSearch, '/albumrelease': doAlbumRelease, '/vinyl': doVinylPost, '/releasecover': doReleaseCover, '/art': doArtSet, '/art/seen': doArtSeen, '/art/mix': doArtMix}[route];
    try { fn(body || {}, function(c, o){ send(res, c, o); }); }
    catch (e) { console.error('request ' + route + ' failed: ' + (e && e.stack || e)); if (!res.headersSent) send(res, 500, {ok: false, error: 'internal error'}); }
  });
}

if (require.main === module) {
  /* an error nobody catches: note it where it survives a restart (System > Logs), then end; systemd starts the service again */
  process.on('uncaughtException', function(e){
    console.error('uncaught: ' + (e && e.stack || e));
    logs.appendCrash(CRASH_LOG, e);
    try { sysInfo.save(); } catch (e2) { /* history as of the last save */ }
    process.exit(1);
  });
  /* systemd stops the service with SIGTERM (also when Volumio restarts: the plugin restarts its services then). Without a
     handler Node ends at once and the System page history since the last save (every 10 min) is gone: a gap in the chart.
     Save first, then end normally (the 'exit' handlers above still run) */
  ['SIGTERM', 'SIGINT'].forEach(function(sig){
    process.on(sig, function(){ try { sysInfo.stop(); } catch (e) { /* history as of the last save */ } process.exit(0); });
  });
  /* Node closes an idle keep-alive connection after 5 s; Safari often reuses it at that very moment and the request fails
     ("tag service not reachable", fine again a moment later). Keep idle connections open longer than the browsers do. */
  server.keepAliveTimeout = 65000;
  /* restarted from the System page under Windows (winservices.js): the old one is still letting go of the port; then
     this process takes its place in run\pids.txt */
  var listenTries = 0;
  server.on('error', function(e){
    if (e && e.code === 'EADDRINUSE' && process.env.XPLORIO_RESTART_OF && ++listenTries < 40) return setTimeout(function(){ server.listen(HTTP_PORT); }, 500);
    throw e;
  });
  if (process.env.XPLORIO_RESTART_OF && process.env.XPLORIO_RUN)
    winservices.replacePid(path.join(process.env.XPLORIO_RUN, 'pids.txt'), process.env.XPLORIO_RESTART_OF, process.pid);
  server.listen(HTTP_PORT, function(){ console.log('tag-service on port ' + HTTP_PORT + ', music under ' + MUSIC_ROOT); });
  if (process.env.HISTORY !== '0' && appConfig().HISTORY !== false) { recording = true; watchPlayer(); lfm.flush(); lbz.check(function(){ lbz.flush(); }); }
  setTimeout(function(){ albumsEnsure(); }, 90000);       /* prepare the album list for the random album */
  setTimeout(pruneLog, 30000);                            /* clean up old undo data */
  setTimeout(dupMigrate, 20000);                          /* duplicates folder of earlier versions: new name, .mpdignore */
  sysInfo.start();                                        /* measure CPU load ("System" page) */
  if (process.env.SYSWARN !== '0') sysWarn.start();       /* drive, memory and space warnings */
  rgAuto.start();                                         /* follows the queue via MPD idle */
  if (process.env.RELEASEDATES !== '0' && appConfig().RELEASEDATES !== false) releaseDates.start();   /* birthdays: MusicBrainz */
  if (process.env.ARTISTNAMES !== '0' && appConfig().ARTISTNAMES !== false) artistNames.start();      /* library check: usual spelling */
  if (process.env.VINYL !== '0') vinylColl.start();       /* own records from Discogs: once a day, tracklists in the background */
  if (process.env.MOODTAGS !== '0' && appConfig().MOODTAGS !== false) {
    moodCollector.start();
    setInterval(function(){ albumsEnsure(); }, 3600000);  /* keep the track list current (rereads only when MPD has changed) */
  }
}
module.exports = {pruneLog: pruneLog, resolveUri: resolveUri, scanDirs: scanDirs, server: server, tracker: tracker, playStore: playStore, lastfm: lfm, moodtags: moodCollector, hiddenKeys: hiddenKeys, writeGap: writeGap};
