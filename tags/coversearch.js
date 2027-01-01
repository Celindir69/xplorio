/* Search covers online: iTunes, Deezer, Last.fm and Cover Art Archive (MusicBrainz).
   Returns suggestions [{source, url}]; the tag service loads the images only when needed. Node 8, ES5 only. */
var http  = require('http');
var https = require('https');
var url   = require('url');
var dns   = require('dns');
var net   = require('net');

var UA = 'Xplorio/1.0 ( https://github.com/Celindir69/xplorio )';   /* MusicBrainz requires an identifier */
var BASE = {
  itunes:  process.env.ITUNES_URL  || 'https://itunes.apple.com',
  deezer:  process.env.DEEZER_URL  || 'https://api.deezer.com',
  lastfm:  process.env.LASTFM_URL  || 'https://ws.audioscrobbler.com',
  mb:      process.env.MB_URL      || 'https://musicbrainz.org',
  caa:     process.env.CAA_URL     || 'https://coverartarchive.org'
};
var LASTFM_BLANK = '2a96cbd8b46e442fc41c2b86b821562f';      /* Last.fm placeholder star */

/* addresses on the local network (router, NAS, the player itself) */
function privateIp(ip) {
  ip = String(ip || '').toLowerCase().replace(/^::ffff:/, '');
  if (net.isIPv4(ip)) {
    var b = ip.split('.').map(Number);
    return b[0] === 0 || b[0] === 10 || b[0] === 127 || b[0] >= 224 || (b[0] === 169 && b[1] === 254) ||
           (b[0] === 172 && b[1] >= 16 && b[1] <= 31) || (b[0] === 192 && b[1] === 168) || (b[0] === 100 && b[1] >= 64 && b[1] <= 127);
  }
  return ip === '::' || ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
}
/* DNS lookup that rejects local network addresses (also after redirects) */
function publicLookup(host, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  dns.lookup(host, opts, function(e, addr, family){
    if (e) return cb(e);
    var list = Array.isArray(addr) ? addr : [{address: addr}];
    if (list.some(function(a){ return privateIp(a.address); })) return cb(new Error('local network address not allowed'));
    cb(null, addr, family);
  });
}

/* simple GET with redirects, time and size limit: cb(err, {type, body:Buffer})
   o.pub: public addresses only (for URLs from third-party data, e.g. station logos)
   o.timeout: ms without an answer before giving up (default 12 s, also for each redirect) */
function fetchUrl(u, maxBytes, cb, o) {
  o = typeof o === 'object' && o ? o : {};
  var hops = o.hops || 0;
  var p = url.parse(u);
  if (p.protocol !== 'https:' && p.protocol !== 'http:') return cb(new Error('invalid URL'));
  if (o.pub && net.isIP(String(p.hostname || '').replace(/^\[|\]$/g, '')) && privateIp(String(p.hostname).replace(/^\[|\]$/g, '')))
    return cb(new Error('local network address not allowed'));
  var done = false;
  function finish(e, r) { if (!done) { done = true; cb(e, r); } }
  var opts = {
    protocol: p.protocol, hostname: p.hostname, port: p.port, path: p.path,
    headers: {'User-Agent': UA, 'Accept': '*/*'}
  };
  Object.keys(o.headers || {}).forEach(function(k){ opts.headers[k] = o.headers[k]; });   /* e.g. Discogs' Authorization */
  if (o.pub) opts.lookup = publicLookup;
  var req = (p.protocol === 'https:' ? https : http).get(opts, function(res){
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 4) {
      res.resume();
      return fetchUrl(url.resolve(u, res.headers.location), maxBytes, finish, {hops: hops + 1, pub: o.pub, headers: o.headers, timeout: o.timeout});
    }
    if (res.statusCode !== 200) { res.resume(); return finish(new Error('HTTP ' + res.statusCode)); }
    var parts = [], size = 0;
    res.on('data', function(d){
      size += d.length;
      if (size > maxBytes) { req.abort(); return finish(new Error('response too large')); }
      parts.push(d);
    });
    res.on('end', function(){ finish(null, {type: String(res.headers['content-type'] || ''), body: Buffer.concat(parts)}); });
  });
  req.setTimeout(o.timeout || 12000, function(){ req.abort(); finish(new Error('timeout')); });
  req.on('error', function(e){ finish(e); });
}

function getJson(u, cb) {
  fetchUrl(u, 512 * 1024, function(e, r){
    if (e) return cb(e);
    try { cb(null, JSON.parse(r.body.toString('utf8'))); } catch (x) { cb(new Error('no JSON response')); }
  });
}

/* comparison key: without accents, bracketed additions ("(Remastered)"), punctuation, "The " */
function key(s) {
  s = String(s || '');
  if (s.normalize) s = s.normalize('NFKD');
  s = s.replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/^the\s+/, '').replace(/&/g, 'and');
  return s.replace(/[^a-z0-9]+/g, '');
}
function similar(a, b) { a = key(a); b = key(b); return !!a && !!b && (a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0); }

/* ---------- sources: cb(list of {source, url}) ---------- */

/* Apple's store: without country= the search goes to the US store, which often does not find European albums that
   the German store finds (Patricia Kaas - Sexe fort: US nothing, DE the album). Own store first, the US store only when
   it had no match. Apple limits the rate and then answers 403 for a while: one more try after a short pause. */
var ITUNES_COUNTRY = String(process.env.ITUNES_COUNTRY || 'de').toLowerCase();
var RETRY_MS = process.env.COVER_RETRY_MS !== undefined ? +process.env.COVER_RETRY_MS : 1500;
function getJsonRetry(u, cb) {
  getJson(u, function(e, j){
    if (e && !/^HTTP 404$|no JSON/.test(e.message || '')) return setTimeout(function(){ getJson(u, cb); }, RETRY_MS);
    cb(e, j);
  });
}
function itunes(artist, album, cb) {
  var stores = [ITUNES_COUNTRY].concat(ITUNES_COUNTRY === 'us' ? [] : ['us']);
  function next(i) {
    if (i >= stores.length) return cb([]);
    getJsonRetry(BASE.itunes + '/search?media=music&entity=album&limit=25&country=' + stores[i] +
                 '&term=' + encodeURIComponent(artist + ' ' + album), function(e, j){
      var hit = (!e && j && j.results || []).filter(function(r){
        return r && r.artworkUrl100 && similar(r.collectionName, album) && (!artist || similar(r.artistName, artist));
      })[0];
      if (!hit) return next(i + 1);
      cb([{source: 'iTunes', url: hit.artworkUrl100.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, '/1200x1200bb.jpg')}]);
    });
  }
  next(0);
}

/* Deezer: free, no key, fast, 1000 px covers and good at European releases. Exact search by artist and album first,
   the plain words after that (the exact search misses e.g. a different artist credit or "feat." in the title) */
function deezer(artist, album, cb) {
  var exact = artist ? 'artist:"' + artist.replace(/"/g, '') + '" album:"' + album.replace(/"/g, '') + '"' : album;
  var terms = [exact].concat(artist ? [artist + ' ' + album] : []);
  function next(i) {
    if (i >= terms.length) return cb([]);
    getJsonRetry(BASE.deezer + '/search/album?limit=25&q=' + encodeURIComponent(terms[i]), function(e, j){
      var hit = (!e && j && Array.isArray(j.data) ? j.data : []).filter(function(a){
        return a && (a.cover_xl || a.cover_big) && similar(a.title, album) && (!artist || similar(a.artist && a.artist.name, artist));
      })[0];
      if (!hit) return next(i + 1);
      cb([{source: 'Deezer', url: hit.cover_xl || hit.cover_big}]);
    });
  }
  next(0);
}

function lastfm(artist, album, apiKey, cb) {
  if (!apiKey || !artist) return cb([]);
  getJson(BASE.lastfm + '/2.0/?method=album.getinfo&autocorrect=1&format=json&api_key=' + encodeURIComponent(apiKey) +
          '&artist=' + encodeURIComponent(artist) + '&album=' + encodeURIComponent(album), function(e, j){
    var imgs = !e && j && j.album && j.album.image;
    if (!imgs || !imgs.length) return cb([]);
    var u = '';
    imgs.forEach(function(i){ if (i && i['#text']) u = i['#text']; });           /* largest comes last */
    if (!u || u.indexOf(LASTFM_BLANK) >= 0) return cb([]);
    cb([{source: 'Last.fm', url: u.replace(/\/i\/u\/[0-9a-z]+x[0-9a-z]+\//, '/i/u/')}]);   /* original size instead of 300 px */
  });
}

/* mbJson(url, cb): the shared MusicBrainz queue of the tag service (mbgate.js). A direct request competes with the
   background collectors for MusicBrainz' one request per second and then often gets 503 (= no hit, only the next
   search found something) */
function coverArtArchive(artist, album, mbJson, cb) {
  var q = 'releasegroup:"' + album.replace(/"/g, '') + '"' + (artist ? ' AND artist:"' + artist.replace(/"/g, '') + '"' : '');
  (mbJson || getJson)(BASE.mb + '/ws/2/release-group/?fmt=json&limit=5&query=' + encodeURIComponent(q), function(e, j){
    var groups = (!e && j && j['release-groups']) || [];
    var hit = groups.filter(function(g){ return (g.score || 0) >= 90 && similar(g.title, album); })[0];
    if (!hit) return cb([]);
    cb([{source: 'Cover Art Archive', url: BASE.caa + '/release-group/' + hit.id + '/front-1200'}]);
  });
}

/* all sources at once; order of the answer: iTunes, Deezer, Last.fm, Cover Art Archive.
   opts.mbJson: MusicBrainz requests through this function (queue); opts.waitMs: answer at the latest after this time,
   a source still waiting (e.g. MusicBrainz paused after 503) then counts as no hit; opts.graceMs: once every source but
   MusicBrainz has answered and something was found, wait at most this much longer for it (the person should not wait
   20 s for a fourth suggestion while MusicBrainz is busy) */
function search(opts, cb) {
  var artist = String(opts.artist || '').trim(), album = String(opts.album || '').trim();
  var jobs = [
    function(done){ itunes(artist, album, done); },
    function(done){ deezer(artist, album, done); },
    function(done){ lastfm(artist, album, opts.lastfmKey, done); },
    function(done){ coverArtArchive(artist, album, opts.mbJson, done); }
  ];
  var SLOW = jobs.length - 1;                                 /* MusicBrainz */
  var out = jobs.map(function(){ return []; }), left = jobs.length, fastLeft = SLOW, sent = false, timer = null, grace = null;
  function answer() {
    if (sent) return;
    sent = true; if (timer) clearTimeout(timer); if (grace) clearTimeout(grace);
    cb([].concat.apply([], out));
  }
  if (opts.waitMs > 0) timer = setTimeout(answer, opts.waitMs);
  jobs.forEach(function(job, i){
    var once = false;
    job(function(list){
      if (once || sent) return;
      once = true; out[i] = list || [];
      if (--left === 0) return answer();
      if (i !== SLOW && --fastLeft === 0 && opts.graceMs >= 0 && out.some(function(l){ return l.length; }))
        grace = setTimeout(answer, opts.graceMs);
    });
  });
}

/* load and check image: cb(err, {mime, body}).
   Cover Art Archive redirects to archive.org, whose first answer for an image not asked for lately often takes longer
   than 12 s (the next search then found it at once): more time, and one more try after a timeout, network error or
   5xx. A release group without a 1200 px thumbnail (404) gets the 500 px one. */
var IMAGE_TIMEOUT = +process.env.COVER_IMAGE_TIMEOUT_MS || 25000;
function transient(e) { return !/^HTTP [1-4]\d\d$|too large|invalid URL|not allowed/.test(e && e.message || ''); }
function image(u, cb) {
  function load(v, tries) {
    fetchUrl(v, 10 * 1024 * 1024, function(e, r){
      if (e && tries < 1 && transient(e)) return load(v, tries + 1);
      if (e && e.message === 'HTTP 404' && /\/front-1200$/.test(v)) return load(v.replace(/-1200$/, '-500'), 1);
      if (e) return cb(e);
      var b = r.body, jpeg = b[0] === 0xff && b[1] === 0xd8, png = b[0] === 0x89 && b[1] === 0x50;
      if (!jpeg && !png) return cb(new Error('not a JPEG or PNG'));
      cb(null, {mime: jpeg ? 'image/jpeg' : 'image/png', body: b});
    }, {timeout: IMAGE_TIMEOUT});
  }
  load(u, 0);
}

/* front cover of one MusicBrainz release at the Cover Art Archive (size 250, 500 or 1200 px; image() falls back to 500) */
var MBID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function releaseFront(release, size) {
  release = String(release || '').toLowerCase();
  if (!MBID_RE.test(release)) return null;
  return BASE.caa + '/release/' + release + '/front-' + ([250, 500, 1200].indexOf(+size) >= 0 ? +size : 1200);
}

module.exports = {search: search, image: image, releaseFront: releaseFront, key: key, fetchUrl: fetchUrl, getJson: getJson, privateIp: privateIp};
