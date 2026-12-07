/* ListenBrainz: scrobble, "now playing" and import the history there, the free alternative to Last.fm (MetaBrainz, no developer key needed).
   Needs only the user's token from https://listenbrainz.org/settings/ (LISTENBRAINZ_TOKEN in keys.json, see appdata.js).
   The queue survives restarts (listenbrainz.json next to the history); ListenBrainz also takes older plays, so nothing
   is lost while the player is offline. The import brings plays from elsewhere into the history, e.g. Apple Music's
   history uploaded to ListenBrainz (Last.fm refuses plays older than two weeks, ListenBrainz takes them). Node 8, ES5 only. */
var fs    = require('fs');
var path  = require('path');
var http  = require('http');
var https = require('https');
var url   = require('url');

var API   = process.env.LISTENBRAINZ_URL || 'https://api.listenbrainz.org';
var UA    = 'Xplorio/1.0 ( https://github.com/Celindir69/xplorio )';
var BATCH = 100;                      /* listens per request (ListenBrainz allows 1000) */
var RETRY = 10 * 60 * 1000;           /* resend the queue */
var QUEUE_MAX = 20000;                /* oldest plays are dropped beyond this */
var CHECK_MS = 6 * 3600 * 1000;       /* check a valid token again */
var RECHECK_MS = 15 * 60 * 1000;      /* check a refused token again (a hiccup must not stop scrobbling for hours) */
var IMPORT_COUNT = 1000;              /* listens per page when importing (ListenBrainz maximum) */
var IMPORT_PAUSE = +process.env.LISTENBRAINZ_IMPORT_PAUSE || 1100;   /* ms between pages (busy: four times that) */
var MAX_RESPONSE = 8 * 1024 * 1024;   /* a page of 1000 listens with their MusicBrainz data is 1-2 MB */

/* method, path, token, body (object or null), cb(err {status, message}, json) */
function request(method, p, token, body, cb) {
  var u = url.parse(API + p), data = body ? JSON.stringify(body) : '';
  var headers = {'User-Agent': UA, 'Authorization': 'Token ' + token};
  if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
  var done = false;
  function finish(e, j) { if (!done) { done = true; cb(e, j); } }
  var req = (u.protocol === 'https:' ? https : http).request({method: method, protocol: u.protocol, hostname: u.hostname, port: u.port,
                                                             path: u.path, headers: headers}, function(res){
    var parts = [], size = 0;
    res.on('data', function(d){
      size += d.length; parts.push(d);
      if (size > MAX_RESPONSE) { req.abort(); finish({status: 0, message: 'response too large'}); }
    });
    res.on('end', function(){
      var j = null;
      try { j = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch (e) { /* not JSON */ }
      if (res.statusCode !== 200) return finish({status: res.statusCode, message: (j && (j.error || j.message)) || ('HTTP ' + res.statusCode),
                                                 retryIn: parseInt(res.headers['x-ratelimit-reset-in'], 10) || 0});
      finish(null, j || {});
    });
  });
  req.setTimeout(20000, function(){ req.abort(); finish({status: 0, message: 'timeout'}); });
  req.on('error', function(e){ finish({status: 0, message: e.message}); });
  if (body) req.write(data);
  req.end();
}

/* history entry {t, ar, ti, al, d} -> listen */
function listen(e, now) {
  var info = {submission_client: 'Xplorio', media_player: 'Xplorio'};
  if (e.d) info.duration_ms = Math.round(e.d * 1000);
  var md = {artist_name: String(e.ar), track_name: String(e.ti), additional_info: info};
  if (e.al) md.release_name = String(e.al);
  var l = {track_metadata: md};
  if (!now) l.listened_at = Math.floor(e.t);
  return l;
}

/* listen from GET /1/user/<name>/listens -> history entry {t, ar, ti, al, d, s: 'listenbrainz'}, or null */
function entry(l) {
  var md = (l && l.track_metadata) || {}, info = md.additional_info || {};
  var e = {t: parseInt(l && l.listened_at, 10) || 0, ar: String(md.artist_name || '').trim(), ti: String(md.track_name || '').trim(), s: 'listenbrainz'};
  if (!e.t || !e.ar || !e.ti) return null;
  if (md.release_name) e.al = String(md.release_name).trim();
  var d = info.duration_ms ? info.duration_ms / 1000 : info.duration;
  if (+d > 0) e.d = Math.round(+d);
  return e;
}

/* file: listenbrainz.json; getToken(): token or ''; store: plays.Store (only for the import) */
function Sync(file, getToken, store) {
  this.file = file; this.getToken = getToken; this.store = store || null;
  this.importRun = null; this.importError = null;
  this.state = {};
  try { this.state = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { /* first use */ }
  if (!Array.isArray(this.state.queue)) this.state.queue = [];
  this.sending = false; this.timer = null; this.sendError = null; this.checking = false;
}
Sync.prototype.save = function() {
  try { fs.mkdirSync(path.dirname(this.file)); } catch (e) { /* already exists */ }
  try { fs.writeFileSync(this.file + '.neu', JSON.stringify(this.state)); fs.renameSync(this.file + '.neu', this.file); } catch (e) { /* next time */ }
};
Sync.prototype.token = function() { return String(this.getToken() || '').trim(); };
/* the token as checked last: {user} when valid; a new token is checked first; force: ask ListenBrainz now */
Sync.prototype.check = function(cb, force) {
  var self = this, t = this.token();
  cb = cb || function(){};
  if (!t) return cb(null);
  var c = this.state.checked;
  if (!force && c && c.token === t && Date.now() - c.at < (c.valid ? CHECK_MS : RECHECK_MS)) return cb(null);
  if (this.checking) return cb(null);
  this.checking = true;
  /* token also as query parameter: ListenBrainz reads it there when the header does not reach it (proxies) */
  request('GET', '/1/validate-token?token=' + encodeURIComponent(t), t, null, function(e, j){
    self.checking = false;
    if (!e && typeof j.valid !== 'boolean') e = {status: 0, message: 'unexpected answer from ListenBrainz'};
    if (e) { self.sendError = e.message; return cb(e); }            /* not reachable or no clear answer: keep the last result */
    self.state.checked = {token: t, at: Date.now(), valid: j.valid, user: j.user_name || ''};
    if (j.valid && self.sendError === 'token invalid') self.sendError = null;
    self.save();
    cb(null);
  });
};
Sync.prototype.valid = function() {
  var c = this.state.checked, t = this.token();
  return !!(t && c && c.token === t && c.valid);
};
Sync.prototype.status = function() {
  var t = this.token(), c = this.state.checked;
  var known = !!(t && c && c.token === t);
  return {configured: !!t, valid: known ? c.valid : null, user: known && c.valid ? c.user : null,
          queue: this.state.queue.length, sendError: this.sendError, lastSent: this.state.lastSent || null,
          importing: this.importRun, importError: this.importError, lastImport: this.state.lastImport || null};
};

/* import the whole history from ListenBrainz into the own one. Every run reads everything (newest first, page by page with
   max_ts): plays uploaded later with old dates (an Apple Music export) are found too. Plays already in the history (same
   track within 5 min, also the own scrobbles) are skipped by store.fresh. Returns false if it cannot start. */
Sync.prototype.importAll = function() {
  var self = this, t = this.token();
  if (this.importRun || !this.store || !this.valid()) return false;
  var user = encodeURIComponent(this.state.checked.user), started = Math.floor(Date.now() / 1000);
  var run = this.importRun = {read: 0, total: 0, added: 0, started: started};
  this.importError = null;
  function fail(e) { self.importError = e.message; self.importRun = null; }
  function step(maxTs, tries) {
    request('GET', '/1/user/' + user + '/listens?count=' + IMPORT_COUNT + '&max_ts=' + maxTs, t, null, function(e, j){
      if (e) {                                                         /* busy or briefly unreachable: try again a few times */
        if ((e.status === 429 || e.status === 0 || e.status >= 500) && (tries || 0) < 3)
          return setTimeout(function(){ step(maxTs, (tries || 0) + 1); }, e.retryIn ? e.retryIn * 1000 + 1000 : IMPORT_PAUSE * 4);
        return fail(e);
      }
      var ls = (j.payload && Array.isArray(j.payload.listens)) ? j.payload.listens : [];
      var fresh = self.store.fresh(ls.map(entry).filter(Boolean));
      self.store.add(fresh);
      run.read += ls.length; run.added += fresh.length;
      var oldest = ls.reduce(function(m, l){ var x = parseInt(l.listened_at, 10) || m; return x < m ? x : m; }, maxTs);
      if (ls.length) run.oldest = oldest;
      if (self.store.full && self.store.full()) run.full = true;     /* pages go back in time: everything older would be dropped */
      if (ls.length && oldest < maxTs && !run.full) {
        /* max_ts excludes itself: oldest + 1 fetches the rest of that second again (store.fresh drops the repeats), unless
           the whole page was one second */
        var next = oldest + 1 < maxTs ? oldest + 1 : oldest;
        return setTimeout(function(){ step(next); }, IMPORT_PAUSE);
      }
      self.state.lastImport = {at: started, added: run.added, read: run.read};
      if (run.full) self.state.lastImport.full = true;
      self.save();
      self.importRun = null;
    });
  }
  request('GET', '/1/user/' + user + '/listen-count', t, null, function(e, j){   /* only for the progress */
    if (!e && j.payload) run.total = parseInt(j.payload.count, 10) || 0;
    step(started + 1);
  });
  return true;
};

Sync.prototype.played = function(entry) {
  if (!this.token()) return;
  this.state.queue.push({t: entry.t, ar: entry.ar, ti: entry.ti, al: entry.al, d: entry.d});
  if (this.state.queue.length > QUEUE_MAX) this.state.queue = this.state.queue.slice(-QUEUE_MAX);
  this.save();
  this.flush();
};
Sync.prototype.nowPlaying = function(entry) {
  var t = this.token();
  if (!t || (this.state.checked && this.state.checked.token === t && !this.state.checked.valid)) return;
  request('POST', '/1/submit-listens', t, {listen_type: 'playing_now', payload: [listen(entry, true)]}, function(){});
};
Sync.prototype.flush = function() {
  var self = this, t = this.token();
  clearTimeout(this.timer); this.timer = null;
  if (this.sending || !t || !this.state.queue.length) return;
  var c = this.state.checked;
  if (c && c.token === t && !c.valid) {                               /* refused: send again once a new check says valid */
    this.sendError = 'token invalid';
    if (Date.now() - c.at >= RECHECK_MS) this.check(function(e){ if (!e && self.valid()) self.flush(); });
    return;
  }
  var part = this.state.queue.slice(0, BATCH);
  this.sending = true;
  request('POST', '/1/submit-listens', t, {listen_type: part.length === 1 ? 'single' : 'import', payload: part.map(function(e){ return listen(e); })}, function(e){
    self.sending = false;
    if (e) {
      self.sendError = e.message;
      if (e.status === 401) {                                         /* refused: only the token check decides, the queue stays */
        return self.check(function(e2){
          if (!e2 && !self.valid()) { self.sendError = 'token invalid'; return; }
          self.timer = setTimeout(function(){ self.flush(); }, RETRY);
          if (self.timer.unref) self.timer.unref();
        }, true);
      }
      if (e.status === 400) { self.state.queue = self.state.queue.slice(part.length); self.save(); }   /* bad listens: discard */
      self.timer = setTimeout(function(){ self.flush(); }, e.status === 429 && e.retryIn ? e.retryIn * 1000 + 1000 : RETRY);
      if (self.timer.unref) self.timer.unref();
      return;
    }
    self.sendError = null;
    self.state.queue = self.state.queue.slice(part.length);
    self.state.lastSent = Math.floor(Date.now() / 1000);
    self.save();
    if (self.state.queue.length) self.timer = setTimeout(function(){ self.flush(); }, 1100);   /* one request per second */
  });
};
/* token removed: forget the queue and the check */
Sync.prototype.clear = function() {
  clearTimeout(this.timer); this.timer = null;
  this.state = {queue: []}; this.sendError = null; this.importError = null;
  this.save();
};

module.exports = {Sync: Sync, listen: listen, entry: entry, request: request};
