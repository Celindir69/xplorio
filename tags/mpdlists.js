/* Own lists without Volumio (PLAYER 'mpd'): favourite tracks ("thumbs up") as an MPD playlist, favourite radio
   stations as a file (MPD playlists keep no names or logos), classic playlists (MPD's stored playlists: create,
   add tracks, take a track out, rename, delete). Answers in the shape of Volumio's browse, so the interface shows
   them as before. Node 8, ES5 only.
   Favourites: playlist FAV (hidden in the playlist list by mpdlibrary.js). Stations: [{title, uri, albumart}] in the
   user's own order (new ones on top).
   Smart playlists (smartlists.js) are MPD playlists too, but rewritten by their rules: opts.isSmart(name) keeps them
   out of the hand-made editing. */
var fs = require('fs');
var path = require('path');
var mpdplayer = require('./mpdplayer.js');

var FAV = 'Xplorio Favoriten';
var RADIO_MAX = 500;
function quote(s) { return '"' + String(s).replace(/[\\"]/g, '\\$&') + '"'; }
function fileOf(uri) { return String(uri || '').replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, ''); }
function nav(items) { return {navigation: {prev: {uri: ''}, lists: [{title: '', availableListViews: ['list'], items: items}]}}; }
function lines2songs(lines) {
  var out = [], cur = null;
  (lines || []).forEach(function(l){
    var i = l.indexOf(': '), k = l.slice(0, i).toLowerCase(), v = l.slice(i + 2);
    if (k === 'file') { cur = {file: v}; out.push(cur); } else if (cur) cur[k] = v;
  });
  return out;
}

/* opts: mpd(cmds, cb), radioFile, isSmart(name) (optional) */
function Lists(opts) { this.o = opts; }

/* ---------- favourite tracks ---------- */
Lists.prototype.favourites = function(cb) {
  this.o.mpd(['listplaylistinfo ' + quote(FAV)], function(err, lists){
    if (err) return cb(null, nav([]));                    /* no favourites yet: no playlist */
    cb(null, nav(lines2songs(lists[0]).map(function(s){
      return {service: 'mpd', type: 'song', uri: 'music-library/' + s.file, title: s.title || path.basename(s.file),
              artist: s.artist || '', album: s.album || '', albumart: '/albumart?path=' + encodeURIComponent('/mnt/' + path.dirname(s.file))};
    })));
  });
};
Lists.prototype.favAdd = function(uri, cb) {
  var self = this, f = fileOf(uri);
  if (!f || /^https?:/i.test(f) || f.indexOf('\n') >= 0) return cb(new Error('uri'));
  this.o.mpd(['listplaylist ' + quote(FAV)], function(err, lists){
    var have = !err && (lists[0] || []).some(function(l){ return l === 'file: ' + f; });
    if (have) return cb(null);
    self.o.mpd(['playlistadd ' + quote(FAV) + ' ' + quote(f)], function(e){ cb(e); });
  });
};
Lists.prototype.favRemove = function(uri, cb) {
  var self = this, f = fileOf(uri);
  this.o.mpd(['listplaylist ' + quote(FAV)], function(err, lists){
    if (err) return cb(null);
    var pos = [];
    (lists[0] || []).filter(function(l){ return l.indexOf('file: ') === 0; }).forEach(function(l, i){ if (l === 'file: ' + f) pos.push(i); });
    if (!pos.length) return cb(null);
    self.o.mpd(pos.reverse().map(function(p){ return 'playlistdelete ' + quote(FAV) + ' ' + p; }), function(e){ cb(e); });
  });
};

/* ---------- favourite radio stations ---------- */
/* The list's order is the user's own (handle in the app), new stations come on top. Until this order existed the app
   showed the stations alphabetically: the first read sorts an older file that way once and leaves a mark
   (<radioFile>.order) so the own order stays from then on. */
Lists.prototype.stations = function() {
  var f = this.o.radioFile, l;
  try { l = JSON.parse(fs.readFileSync(f, 'utf8')); if (!Array.isArray(l)) l = []; } catch (e) { l = []; }
  if (!this.ordered) {
    var mark = false;
    try { mark = fs.existsSync(f + '.order'); } catch (e) { /* no */ }
    if (!mark) {
      if (l.length > 1) {
        l.sort(function(a, b){ return String(a.title || '').localeCompare(String(b.title || ''), undefined, {sensitivity: 'base', numeric: true}); });
        try { this.saveStations(l); } catch (e) { return l; }
      }
      try { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f + '.order', '1\n'); } catch (e) { return l; }
    }
    this.ordered = true;
  }
  return l;
};
Lists.prototype.saveStations = function(l) {
  var f = this.o.radioFile;
  try { fs.mkdirSync(path.dirname(f), {recursive: true}); } catch (e) { /* exists */ }
  fs.writeFileSync(f + '.neu', JSON.stringify(l, null, 1));
  fs.renameSync(f + '.neu', f);
};
Lists.prototype.radio = function() {
  return nav(this.stations().map(function(s){
    return {service: 'webradio', type: 'webradio', title: s.title, name: s.title, uri: s.uri, albumart: s.albumart || ''};
  }));
};
/* the station next to the one playing (dir 1 or -1, in the own order, round the end), or null when uri is no own station.
   For "next" and "previous" while a station plays, from any remote (the web page does it itself, ui.js radioStep) */
function radioKey(u) { return String(u || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[\/;]+$/, ''); }
Lists.prototype.radioNext = function(uri, dir) {
  var l = this.stations(), k = radioKey(uri), i = -1;
  if (!k || !l.length) return null;
  l.some(function(s, x){ if (radioKey(s.uri) === k) { i = x; return true; } return false; });
  if (i < 0) return null;
  var s = l[(i + (dir < 0 ? -1 : 1) + l.length) % l.length];
  return {service: 'webradio', type: 'webradio', title: s.title, uri: s.uri, albumart: s.albumart || ''};
};
/* st: {title, uri, albumart, pos}; on top, or at pos (Undo after taking it out); an address already there moves along */
Lists.prototype.radioAdd = function(st) {
  var uri = String((st && st.uri) || '').trim(), title = String((st && st.title) || '').trim().slice(0, 200) || uri;
  var art = String((st && st.albumart) || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(uri) || uri.length > 2000) return {error: 'uri'};
  if (art && !/^https?:\/\/[^\s]+$/i.test(art)) art = '';
  var l = this.stations().filter(function(s){ return s.uri !== uri; });
  if (l.length >= RADIO_MAX) return {error: 'full'};
  var pos = /^\d{1,4}$/.test(String(st && st.pos)) ? Math.min(+st.pos, l.length) : 0;
  l.splice(pos, 0, {title: title, uri: uri, albumart: art});
  this.saveStations(l);
  return {ok: true};
};
Lists.prototype.radioRemove = function(uri) {
  var l = this.stations(), rest = l.filter(function(s){ return s.uri !== uri; });
  if (rest.length !== l.length) this.saveStations(rest);
  return {ok: true};
};
/* station at from to to; uri must be the one at from (the list may have changed in another window) */
Lists.prototype.radioMove = function(from, to, uri) {
  var l = this.stations(), ok = /^\d{1,4}$/.test(String(from)) && /^\d{1,4}$/.test(String(to));
  from = +from; to = +to;
  if (!ok || from >= l.length || to >= l.length) return {ok: false, error: 'pos'};
  if (l[from].uri !== uri) return {ok: false, error: 'changed'};
  if (from !== to) { l.splice(to, 0, l.splice(from, 1)[0]); this.saveStations(l); }
  return {ok: true};
};

/* ---------- classic playlists ---------- */
var NAME_MAX = 120, PL_MAX = 10000, CHUNK = 500;
/* a name MPD stores as "<name>.m3u": no characters a file name on Windows cannot have, no line breaks or leading dot;
   not the favourites */
function plName(n) {
  n = String(n === undefined || n === null ? '' : n).replace(/\s+/g, ' ').replace(/^ | $/g, '');
  if (!n || n.length > NAME_MAX || /[\/\\:*?"<>|\x00-\x1f]/.test(n) || n.charAt(0) === '.' || n === FAV) return '';
  return n;
}
Lists.prototype.smart = function(name) { return !!(this.o.isSmart && this.o.isSmart(name)); };
/* commands one chunk after another (a long artist would make one huge command list) */
Lists.prototype.runChunks = function(cmds, cb) {
  var self = this, i = 0;
  (function next(){
    if (i >= cmds.length) return cb(null);
    var part = cmds.slice(i, i + CHUNK);
    i += CHUNK;
    self.o.mpd(part, function(e){ if (e) return cb(e); next(); });
  })();
};
/* own playlists (without favourites), names sorted, smart ones marked -> cb(err, [{name, smart}]) */
Lists.prototype.plList = function(cb) {
  var self = this;
  this.o.mpd(['listplaylists'], function(err, lists){
    if (err) return cb(err);
    var names = (lists[0] || []).filter(function(l){ return l.indexOf('playlist: ') === 0; }).map(function(l){ return l.slice(10); })
      .filter(function(n){ return n !== FAV; })
      .sort(function(a, b){ return a.localeCompare(b, undefined, {sensitivity: 'base', numeric: true}); });
    cb(null, names.map(function(n){ return {name: n, smart: self.smart(n)}; }));
  });
};
Lists.prototype.plExists = function(name, cb) {
  this.plList(function(err, l){ cb(err, !err && l.some(function(x){ return x.name === name; })); });
};
/* empty playlist -> cb(null, {ok}) or {ok: false, error: name|exists} */
Lists.prototype.plCreate = function(name, cb) {
  var self = this, n = plName(name);
  if (!n) return cb(null, {ok: false, error: 'name'});
  this.plExists(n, function(err, have){
    if (err) return cb(err);
    if (have) return cb(null, {ok: false, error: 'exists'});
    /* MPD has no "create": one entry added (an address needs no database) and taken out again */
    self.o.mpd(['playlistadd ' + quote(n) + ' "http://localhost/"', 'playlistclear ' + quote(n)], function(e){ cb(e, e ? null : {ok: true, name: n}); });
  });
};
/* Xplorio items (songs, albums, artists, genres, other playlists, as for the queue) appended; a new name creates the
   playlist. Streaming services' tracks are skipped (their addresses do not last). -> {ok, name, added, skipped} */
Lists.prototype.plAdd = function(name, items, cb) {
  var self = this, n = plName(name);
  if (!n) return cb(null, {ok: false, error: 'name'});
  if (this.smart(n)) return cb(null, {ok: false, error: 'smart'});
  if (!Array.isArray(items) || !items.length) return cb(null, {ok: false, error: 'items'});
  mpdplayer.addCommands(this.o.mpd, items, function(err, adds, skipped){
    var files = [], loads = [];
    adds.forEach(function(c){
      var m = /^(add|load) "((?:[^"\\]|\\.)*)"$/.exec(c);
      if (!m) return;
      var v = m[2].replace(/\\(.)/g, '$1');
      if (m[1] === 'add') files.push(v); else loads.push(v);
    });
    (function nextLoad(){                                  /* another playlist: its tracks */
      if (!loads.length) return write();
      self.o.mpd(['listplaylist ' + quote(loads.shift())], function(e, l){
        if (e) skipped++;
        else (l[0] || []).forEach(function(x){ if (x.indexOf('file: ') === 0) files.push(x.slice(6)); });
        nextLoad();
      });
    })();
    function write() {
      if (!files.length) return cb(null, {ok: false, error: 'nothing', skipped: skipped});
      self.o.mpd(['listplaylist ' + quote(n)], function(e, l){
        var have = e ? 0 : (l[0] || []).filter(function(x){ return x.indexOf('file: ') === 0; }).length;
        if (have + files.length > PL_MAX) return cb(null, {ok: false, error: 'full'});
        self.runChunks(files.map(function(f){ return 'playlistadd ' + quote(n) + ' ' + quote(f); }), function(e2){
          if (e2) return cb(e2);
          self.o.mpd(['listplaylist ' + quote(n)], function(e3, l3){   /* a folder counts with all its tracks */
            var now = e3 ? have + files.length : (l3[0] || []).filter(function(x){ return x.indexOf('file: ') === 0; }).length;
            cb(null, {ok: true, name: n, added: now - have, skipped: skipped});
          });
        });
      });
    }
  });
};
/* one track out: its position and file (the file guards against a list changed in the meantime) */
Lists.prototype.plRemove = function(name, pos, file, cb) {
  var self = this, n = plName(name), p = /^\d{1,6}$/.test(String(pos)) ? +pos : -1, f = fileOf(file);
  if (!n || p < 0) return cb(null, {ok: false, error: 'pos'});
  if (this.smart(n)) return cb(null, {ok: false, error: 'smart'});
  this.o.mpd(['listplaylist ' + quote(n)], function(err, lists){
    if (err) return cb(err);
    var files = (lists[0] || []).filter(function(x){ return x.indexOf('file: ') === 0; }).map(function(x){ return x.slice(6); });
    if (f && files[p] !== f) {                             /* moved meanwhile: the nearest position with this file */
      var best = -1;
      files.forEach(function(x, i){ if (x === f && (best < 0 || Math.abs(i - p) < Math.abs(best - p))) best = i; });
      if (best < 0) return cb(null, {ok: false, error: 'gone'});
      p = best;
    }
    if (p >= files.length) return cb(null, {ok: false, error: 'gone'});
    self.o.mpd(['playlistdelete ' + quote(n) + ' ' + p], function(e){ cb(e, e ? null : {ok: true}); });
  });
};
/* one track to another position (0-based, as MPD counts); file guards as with plRemove */
Lists.prototype.plMove = function(name, from, to, file, cb) {
  var self = this, n = plName(name), f = fileOf(file);
  var a = /^\d{1,6}$/.test(String(from)) ? +from : -1, b = /^\d{1,6}$/.test(String(to)) ? +to : -1;
  if (!n || a < 0 || b < 0) return cb(null, {ok: false, error: 'pos'});
  if (this.smart(n)) return cb(null, {ok: false, error: 'smart'});
  this.o.mpd(['listplaylist ' + quote(n)], function(err, lists){
    if (err) return cb(err);
    var files = (lists[0] || []).filter(function(x){ return x.indexOf('file: ') === 0; }).map(function(x){ return x.slice(6); });
    if (a >= files.length || b >= files.length || (f && files[a] !== f)) return cb(null, {ok: false, error: 'gone'});
    if (a === b) return cb(null, {ok: true});
    self.o.mpd(['playlistmove ' + quote(n) + ' ' + a + ' ' + b], function(e){ cb(e, e ? null : {ok: true}); });
  });
};
Lists.prototype.plRename = function(name, to, cb) {
  var self = this, n = plName(name), t = plName(to);
  if (!n || !t) return cb(null, {ok: false, error: 'name'});
  if (this.smart(n) || this.smart(t)) return cb(null, {ok: false, error: 'smart'});
  if (n === t) return cb(null, {ok: true, name: t});
  this.plExists(t, function(err, have){
    if (err) return cb(err);
    if (have) return cb(null, {ok: false, error: 'exists'});
    self.o.mpd(['rename ' + quote(n) + ' ' + quote(t)], function(e){ cb(e, e ? null : {ok: true, name: t}); });
  });
};
Lists.prototype.plDelete = function(name, cb) {
  var n = plName(name);
  if (!n) return cb(null, {ok: false, error: 'name'});
  if (this.smart(n)) return cb(null, {ok: false, error: 'smart'});
  this.o.mpd(['rm ' + quote(n)], function(e){ cb(e, e ? null : {ok: true}); });
};
/* body {action: plList|plCreate|plAdd|plRemove|plMove|plRename|plDelete, …} -> cb(answer); null = not a playlist action */
Lists.prototype.plApi = function(b, cb) {
  var a = b && b.action;
  function done(err, r) { cb(err ? {ok: false, error: 'mpd'} : r); }
  if (a === 'plList') return this.plList(function(err, l){ cb(err ? {ok: false, error: 'mpd'} : {ok: true, lists: l}); }), true;
  if (a === 'plCreate') return this.plCreate(b.name, done), true;
  if (a === 'plAdd') return this.plAdd(b.name, b.items, done), true;
  if (a === 'plRemove') return this.plRemove(b.name, b.pos, b.uri, done), true;
  if (a === 'plRename') return this.plRename(b.name, b.to, done), true;
  if (a === 'plMove') return this.plMove(b.name, b.from, b.to, b.uri, done), true;
  if (a === 'plDelete') return this.plDelete(b.name, done), true;
  return false;
};

module.exports = {Lists: Lists, FAV: FAV, plName: plName};
