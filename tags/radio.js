/* Web radio: cover for the current track (iTunes, else Deezer) and station logos (URL from Volumio, else radio-browser.info).
   Both are loaded once and stored on the player (artistimg.Store). Node 8, ES5 only. */
var coversearch = require('./coversearch.js');

var ITUNES = process.env.ITUNES_URL       || 'https://itunes.apple.com';
var DEEZER = process.env.DEEZER_URL       || 'https://api.deezer.com';
var RADIOB = process.env.RADIOBROWSER_URL || 'https://all.api.radio-browser.info';

var key = coversearch.key;
function similar(a, b) { a = key(a); b = key(b); return !!a && !!b && (a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0); }
/* best match: same artist before similar, same title before similar */
function best(list, artistOf, titleOf, artist, title) {
  var ka = key(artist), kt = key(title);
  return list.filter(function(r){ return similar(artistOf(r), artist) && similar(titleOf(r), title); })
    .map(function(r, i){ return {r: r, s: (key(artistOf(r)) === ka ? 2 : 0) + (key(titleOf(r)) === kt ? 1 : 0), i: i}; })
    .sort(function(a, b){ return b.s - a.s || a.i - b.i; })
    .map(function(x){ return x.r; })[0];
}
function json(u, cb) {
  coversearch.fetchUrl(u, 1024 * 1024, function(e, r){
    if (e) return cb(e);
    try { cb(null, JSON.parse(r.body.toString('utf8'))); } catch (x) { cb(x); }
  });
}

/* detect image format from content; svg and unknown formats are not accepted */
function mime(b) {
  if (!b || b.length < 12) return '';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return '';
}
/* URLs come from Volumio or radio-browser.info: public servers only. max: covers 1 MB, logos 512 kB */
var COVER_MAX = 1024 * 1024, LOGO_MAX = 512 * 1024;
function loadImage(u, max, cb) {
  coversearch.fetchUrl(u, max, function(e, r){ cb(e || !mime(r.body) ? null : r.body, !!e); }, {pub: !process.env.RADIO_ALLOW_LOCAL});
}

/* "artist - title" -> {artist, title}; null if no title can be recognized */
function split(name) {
  var p = String(name || '').split('\n');
  return p.length === 2 && p[0].trim() && p[1].trim() ? {artist: p[0].trim(), title: p[1].trim()} : null;
}

/* cover for a track: name = artist + "\n" + title. cb(image or null, temporary?) */
function songLookup(name, cb) {
  var s = split(name);
  if (!s) return cb(null);
  json(ITUNES + '/search?media=music&entity=song&limit=15&term=' + encodeURIComponent(s.artist + ' ' + s.title), function(e, j){
    var hit = !e && j && best((j.results || []).filter(function(r){ return r.artworkUrl100; }),
      function(r){ return r.artistName; }, function(r){ return r.trackName; }, s.artist, s.title);
    if (hit) return loadImage(hit.artworkUrl100.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, '/600x600bb.jpg'), COVER_MAX, function(img, tmp){
      if (img) return cb(img);
      deezer(tmp || !!e);
    });
    deezer(!!e);
  });
  function deezer(failed) {
    json(DEEZER + '/search/track?limit=15&q=' + encodeURIComponent('artist:"' + s.artist.replace(/"/g, '') + '" track:"' + s.title.replace(/"/g, '') + '"'), function(e, j){
      var list = !e && j && Array.isArray(j.data) ? j.data : null;
      if (!list) return cb(null, true);
      var hit = best(list.filter(function(t){ return t.artist && t.album && t.album.cover_xl; }),
        function(t){ return t.artist.name; }, function(t){ return t.title; }, s.artist, s.title);
      if (!hit) return cb(null, failed);
      loadImage(hit.album.cover_xl, COVER_MAX, cb);
    });
  }
}

/* cover for an album that is not in the library (or only under another name), e.g. from an imported listening history:
   name = artist + "\n" + album, artist empty for compilations ("Various Artists"). iTunes, else Deezer; 600 px is
   plenty for the tiles. cb(image or null, temporary?) */
function albumLookup(name, cb) {
  var p = String(name || '').split('\n');
  var artist = p.length === 2 ? p[0].trim() : '', album = p.length === 2 ? p[1].trim() : '';
  if (!album) return cb(null);
  var who = artist || 'Various Artists';
  json(ITUNES + '/search?media=music&entity=album&limit=15&term=' + encodeURIComponent((artist ? artist + ' ' : '') + album), function(e, j){
    var hit = !e && j && best((j.results || []).filter(function(r){ return r.artworkUrl100; }),
      function(r){ return r.artistName; }, function(r){ return r.collectionName; }, who, album);
    if (hit) return loadImage(hit.artworkUrl100.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, '/600x600bb.jpg'), COVER_MAX, function(img, tmp){
      if (img) return cb(img);
      deezer(tmp || !!e);
    });
    deezer(!!e);
  });
  function deezer(failed) {
    var q = (artist ? 'artist:"' + artist.replace(/"/g, '') + '" ' : '') + 'album:"' + album.replace(/"/g, '') + '"';
    json(DEEZER + '/search/album?limit=15&q=' + encodeURIComponent(q), function(e, j){
      var list = !e && j && Array.isArray(j.data) ? j.data : null;
      if (!list) return cb(null, true);
      var hit = best(list.filter(function(a){ return a.artist && (a.cover_big || a.cover_xl); }),
        function(a){ return a.artist.name; }, function(a){ return a.title; }, who, album);
      if (!hit) return cb(null, failed);
      loadImage(hit.cover_big || hit.cover_xl, COVER_MAX, cb);
    });
  }
}

/* station logo: first the URL from Volumio (extra), else radio-browser.info by station name */
function logoLookup(name, cb, extra) {
  if (extra && /^https?:\/\//.test(extra)) {
    return loadImage(extra, LOGO_MAX, function(img){ if (img) cb(img); else search(); });
  }
  search();
  /* 1. the name as it is; 2. without spaces ("HR 3" is "hr3" there); 3. the brand of a channel ("80s80s Synthiepop":
     the logo of 80s80s), better than no logo at all */
  function search() {
    var tries = [{q: name}], compact = name.replace(/\s+/g, ''), words = name.trim().split(/\s+/), brand = words[0] || '';
    if (compact !== name) tries.push({q: compact});
    if (words.length > 1 && key(brand).length >= 4 && GENERIC.indexOf(key(brand)) < 0) tries.push({q: brand, brand: true});
    (function next(i, failed) {
      if (i >= tries.length) return cb(null, failed);
      var tr = tries[i];
      json(RADIOB + '/json/stations/byname/' + encodeURIComponent(tr.q) + '?limit=20&hidebroken=true&order=votes&reverse=true', function(e, list){
        if (e || !Array.isArray(list)) return next(i + 1, true);          /* not reachable: try again another time */
        var want = key(tr.q);
        var withIcon = list.filter(function(s){ return s && s.favicon && /^https?:\/\//.test(s.favicon); });
        var hit = withIcon.filter(function(s){ return key(s.name) === want; })[0] ||
                  (tr.brand ? withIcon.filter(function(s){ return key(s.name).indexOf(want) === 0; })[0]
                            : withIcon.filter(function(s){ return similar(s.name, tr.q); })[0]);
        if (!hit) return next(i + 1, failed);
        loadImage(hit.favicon, LOGO_MAX, function(img, tmp){ if (img) cb(img, tmp); else next(i + 1, failed); });
      });
    })(0, false);
  }
}
var GENERIC = ['radio', 'webradio', 'sender', 'stream', 'music', 'musik', 'the', 'das', 'die', 'der', 'best', 'klassik', 'antenne'];

/* station search (radio-browser.info), for the radio tab without Volumio -> cb(err, [{title, uri, albumart, info}]) */
function search(q, cb) {
  q = String(q || '').trim().slice(0, 100);
  if (q.length < 2) return cb(null, []);
  json(RADIOB + '/json/stations/search?name=' + encodeURIComponent(q) + '&limit=40&hidebroken=true&order=clickcount&reverse=true', function(e, list){
    if (e || !Array.isArray(list)) return cb(e || new Error('answer'));
    var seen = {};
    /* the station's own address first: url_resolved is often a forwarding with session keys (streamabc ?sABC=…&skey=…)
       that may stop working some day; playlists (.pls/.m3u) behind url are resolved for MPD (radioresolve.js) */
    function addr(s) { return /^https?:\/\//i.test(s.url || '') ? s.url : s.url_resolved; }
    cb(null, list.filter(function(s){
      var u = s && addr(s);
      if (!u || !/^https?:\/\//i.test(u) || seen[u]) return false;
      seen[u] = true;
      return true;
    }).map(function(s){
      var info = [s.country, s.codec && s.bitrate ? s.codec + ' ' + s.bitrate + ' kbit/s' : s.codec, s.tags && String(s.tags).split(',').slice(0, 2).join(', ')]
        .filter(Boolean).join(' · ');
      return {title: String(s.name || '').trim() || addr(s), uri: addr(s),
              albumart: /^https?:\/\//i.test(s.favicon || '') ? s.favicon : '', info: info};
    }));
  });
}

/* logo search got better (without spaces, brand): "nothing found" from before is asked again */
var LOGO_SEARCH_SINCE = Date.UTC(2026, 10, 19);
module.exports = {songLookup: songLookup, albumLookup: albumLookup, logoLookup: logoLookup, LOGO_SEARCH_SINCE: LOGO_SEARCH_SINCE, mime: mime, search: search};
