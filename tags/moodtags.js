/* Mood tags: collect Last.fm tags per track (track.getTopTags, falling back to artist.getTopTags) and convert them
   via mood/lastfm_mapping.json and mood/classification_rules.json into mood (MOOD), energy 1-5 (ENERGY) and style (STYLE).
   The raw tags stay on the player (moodtags/*.jsonl); the music files are not changed.
   Without a (working) Last.fm key the tags come from MusicBrainz instead (the community tags and genres of the recording,
   else of the artist; free, one request per second; albums of one artist as a whole: one search and one request for all
   tracks). Queries run only while nothing is playing. Node 8, ES5 only. */
var discogs = require('./discogs.js');
var fs     = require('fs');
var path   = require('path');
var plays  = require('./plays.js');
var jsonl  = require('./jsonl.js');
var lastfm = require('./lastfm.js');
var mbgate = require('./mbgate.js');            /* all MusicBrainz requests in one queue (one per second, pause on 503) */
var libcheck = require('./libcheck.js');
var releasedates = require('./releasedates.js');

var MAPPING = require('./mood/lastfm_mapping.json');
var RULES   = require('./mood/classification_rules.json');

var STEP_MS     = 250;            /* interval between requests (Last.fm allows about 5 per second) */
var IDLE_MS     = 5000;           /* how often to check whether music is playing */
var WAIT_MS     = 30000;          /* pause while music is playing or there is nothing to do */
var BACKOFF_MS  = 60000;          /* after network or rate-limit error */
var ARTIST_FACTOR = 0.6;          /* artist tags count less than track tags */
var MB = process.env.MB_URL || 'https://musicbrainz.org';
var MB_STEP_MS = 1500, MB_BUSY_MS = 4000;   /* MusicBrainz: one request per second, shared with the release dates */

/* MusicBrainz search: tags and genres of the best hit with that title (and artist), counts scaled to 0-100 like
   Last.fm's. cb(err {code, message}, [[tag, count]]) */
function mbNorm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ''); }
function mbQuote(s) { return '"' + String(s || '').replace(/["\\]/g, ' ') + '"'; }
function mbTags(kind, it, artist, cb) {
  var q = kind === 'track' ? 'recording:' + mbQuote(it.ti) + ' AND artist:' + mbQuote(it.ar) : 'artist:' + mbQuote(artist);
  var u = MB + '/ws/2/' + (kind === 'track' ? 'recording' : 'artist') + '?fmt=json&limit=5&query=' + encodeURIComponent(q);
  mbgate.getJson(u, function(e, j){
    if (e) return cb({code: 0, message: e.message});
    var list = (kind === 'track' ? j.recordings : j.artists) || [];
    var want = mbNorm(kind === 'track' ? it.ti : artist);
    var hit = list.filter(function(x){ return x && (x.score === undefined || x.score >= 80) && mbNorm(x.title || x.name) === want; })[0];
    var tags = {};
    if (hit) (hit.tags || []).concat(hit.genres || []).forEach(function(t){
      if (t && t.name && (t.count || 0) > 0) tags[t.name] = Math.max(tags[t.name] || 0, t.count);
    });
    var names = Object.keys(tags), max = 0;
    names.forEach(function(n){ if (tags[n] > max) max = tags[n]; });
    cb(null, names.sort(function(a, b){ return tags[b] - tags[a]; })
      .map(function(n){ return [n, Math.round(tags[n] / max * 100)]; }));
  });
}

/* MusicBrainz per album: one search for the release, one request for the tags of all its recordings, instead of one
   search per track. it: a track of the album (al, ar), n: tracks of the album in the library.
   cb(err {code, message}, {title key: [[tag, count]]} or null when the album is not found) */
function mbAlbumTitle(s) { return mbNorm(releasedates.stripEdition(String(s || '').replace(/\s*[\(\[](feat|ft|with)\.?\s[^\)\]]*[\)\]]/i, ''))); }
function mbAlbum(it, n, cb) {
  var al = releasedates.stripEdition(libcheck.bareAlbum(it.al) || it.al) || it.al, ar = mainArtist(it.ar);
  var q = 'release:' + mbQuote(al) + ' AND artist:' + mbQuote(ar);
  mbgate.getJson(MB + '/ws/2/release?fmt=json&limit=10&query=' + encodeURIComponent(q), function(e, j){
    if (e) return cb({code: 0, message: e.message});
    var want = mbNorm(al), wantAr = mbNorm(ar);
    var hits = ((j && j.releases) || []).filter(function(x){
      var credit = mbNorm((x['artist-credit'] || []).map(function(c){ return c.name || (c.artist && c.artist.name) || ''; }).join(' '));
      return x && x.id && (x.score === undefined || x.score >= 90) && mbNorm(releasedates.stripEdition(x.title)) === want && credit.indexOf(wantAr) >= 0;
    });
    /* the edition whose track count fits the album best */
    hits.sort(function(a, b){ return Math.abs((a['track-count'] || 0) - n) - Math.abs((b['track-count'] || 0) - n); });
    if (!hits.length) return cb(null, null);
    mbgate.getJson(MB + '/ws/2/recording?fmt=json&limit=100&inc=tags+genres&release=' + encodeURIComponent(hits[0].id), function(e2, j2){
      if (e2) return cb({code: 0, message: e2.message});
      var out = {};
      ((j2 && j2.recordings) || []).forEach(function(x){
        if (!x || !x.title) return;
        var tags = {};
        (x.tags || []).concat(x.genres || []).forEach(function(t){
          if (t && t.name && (t.count || 0) > 0) tags[t.name] = Math.max(tags[t.name] || 0, t.count);
        });
        var names = Object.keys(tags), max = 0;
        names.forEach(function(nm){ if (tags[nm] > max) max = tags[nm]; });
        var k = mbAlbumTitle(x.title);
        if (!out[k] || names.length > out[k].length) out[k] = names.sort(function(a, b){ return tags[b] - tags[a]; })
          .map(function(nm){ return [nm, Math.round(tags[nm] / max * 100)]; });
      });
      cb(null, out);
    }, {});
  });
}

/* ---------- convert ---------- */

function canon(tag) {
  var s = String(tag || '');
  if (s.normalize) s = s.normalize('NFKC');
  return s.toLowerCase().trim().replace(/\s+/g, ' ');
}

var index = (function(){
  var alias = {}, ignore = {};
  Object.keys(MAPPING.entries).forEach(function(k){
    alias[canon(k)] = k;
    (MAPPING.entries[k].aliases || []).forEach(function(a){ if (!alias[canon(a)]) alias[canon(a)] = k; });
  });
  (MAPPING.ignore || []).forEach(function(i){ ignore[canon(i.tag)] = true; (i.aliases || []).forEach(function(a){ ignore[canon(a)] = true; }); });
  return {alias: alias, ignore: ignore};
})();

function pickValues(scores, rule) {
  var list = Object.keys(scores).map(function(v){ return {v: v, s: scores[v]}; }).sort(function(a, b){ return b.s - a.s; });
  var best = list.length ? list[0].s : 0;
  return list.filter(function(x){ return x.s >= rule.minimum_score && x.s >= best - rule.minimum_margin_from_best; }).slice(0, rule.max_values);
}

/* raw: [[tag, count], ...] as from Last.fm (strongest first); factor < 1 weakens (artist tags).
   -> {mood: [..], energy: 1-5 or null, style: [..]} or null without usable tags */
function classify(raw, factor) {
  factor = factor || 1;
  var inp = RULES.input, list = (raw || []).slice(0, inp.max_lastfm_tags);
  var max = 0;
  list.forEach(function(t){ if (t[1] > max) max = t[1]; });
  if (!max) return null;
  var best = {};                                       /* canonical tag -> highest count */
  list.forEach(function(t){
    var c = canon(t[0]), n = t[1];
    if (n < inp.minimum_lastfm_count || n / max < inp.minimum_relative_count || index.ignore[c]) return;
    var k = index.alias[c];
    if (k && !(best[k] >= n)) best[k] = n;
  });
  var mood = {}, style = {}, eSum = 0, eEv = 0, bSum = 0, bEv = 0, any = false;
  Object.keys(best).forEach(function(k){
    var n = best[k] / max * factor, tg = MAPPING.entries[k].targets;
    any = true;
    (tg.MOOD || []).forEach(function(m){ mood[m.value] = (mood[m.value] || 0) + n * m.weight * m.confidence; });
    (tg.STYLE || []).forEach(function(m){ style[m.value] = (style[m.value] || 0) + n * m.weight * m.confidence; });
    if (tg.ENERGY) {
      var ev = n * tg.ENERGY.weight * tg.ENERGY.confidence;
      if (tg.ENERGY.weight < 0.7) { bSum += ev * tg.ENERGY.value; bEv += ev; }   /* broad genre (rock, classical …) */
      else { eSum += ev * tg.ENERGY.value; eEv += ev; }
    }
  });
  if (!any) return null;
  var moods = pickValues(mood, RULES.output.MOOD);
  /* keep opposites only if both sides have enough evidence of their own */
  (RULES.conflict_rules || []).forEach(function(r){
    if (!Array.isArray(r.if)) return;
    var m = /at_least_([\d.]+)/.exec(r.action), min = m ? parseFloat(m[1]) : 0.35;
    var a = moods.filter(function(x){ return x.v === r.if[0]; })[0], b = moods.filter(function(x){ return x.v === r.if[1]; })[0];
    if (a && b && (a.s < min || b.s < min)) moods.splice(moods.indexOf(a.s < b.s ? a : b), 1);
  });
  var energy = null, er = RULES.output.ENERGY;
  if (eEv) { if (eEv >= er.minimum_total_evidence) energy = Math.round(eSum / eEv); }   /* specific styles before broad genres */
  else if (bEv >= er.minimum_total_evidence) energy = Math.round(bSum / bEv);
  if (energy !== null) energy = Math.max(er.range[0], Math.min(er.range[1], energy));
  var out = {mood: moods.map(function(x){ return x.v; }), energy: energy,
             style: pickValues(style, RULES.output.STYLE).map(function(x){ return x.v; })};
  return out.mood.length || out.energy !== null || out.style.length ? out : null;
}

/* ---------- collect ---------- */

function trackKey(ar, ti) { return plays.norm(ar) + '|' + plays.norm(ti); }
function mainArtist(ar) { return String(ar || '').split(/\s+(?:feat\.?|ft\.?|featuring|with|&|und|and|x|vs\.?)\s+|\s*[,;\/]\s*/i)[0].trim(); }
function artistKey(ar) { return plays.norm(mainArtist(ar)); }

function readJsonl(file, into) {
  jsonl.eachLine(file, function(l){ var o = jsonl.parse(l); if (o && o.k) into[o.k] = o; });   /* broken lines are dropped */
}

/* opts: dir, libFile (track list [[artist, title, file], …]), getCfg() -> {key}, playing(cb(true/false));
   audio: essentia.Store (audio analysis from the Mac), optional;
   libRaw() -> {m: modification time, list: track list}, optional: already read list instead of reading libFile itself;
   libStamp() -> modification time of the list, optional: once everything is collected, only this is asked (the list
   itself can leave memory meanwhile, see release);
   stepMs, idleMs, waitMs, backoffMs for tests only */
function Collector(opts) {
  this.t = {step: opts.stepMs || STEP_MS, idle: opts.idleMs || IDLE_MS, wait: opts.waitMs || WAIT_MS, backoff: opts.backoffMs || BACKOFF_MS};
  this.dir = opts.dir; this.libFile = opts.libFile; this.getCfg = opts.getCfg; this.playing = opts.playing;
  this.mbBusy = opts.mbBusy || function(){ return false; };   /* MusicBrainz is used by others right now: slower */
  this.t.mb = opts.mbStepMs || MB_STEP_MS; this.t.mbBusy = opts.mbBusyMs || MB_BUSY_MS;
  this.audio = opts.audio || null; this.libRaw = opts.libRaw || null; this.libStamp = opts.libStamp || null;
  this.tracks = {}; this.artists = {}; this.lib = null; this.libAt = 0;
  this.pos = 0; this.timer = null; this.running = false; this.state = 'aus'; this.error = null;
  this.lastIdleCheck = 0; this.idle = false; this.fetched = 0; this.summaryCache = null; this.doneLib = 0;
  this.albums = {};                                    /* albums asked at MusicBrainz as a whole: {k: folder, at, n} */
  readJsonl(path.join(this.dir, 'tracks.jsonl'), this.tracks);
  readJsonl(path.join(this.dir, 'artists.jsonl'), this.artists);
  readJsonl(path.join(this.dir, 'albums.jsonl'), this.albums);
}

/* tracks of the library by album folder (built once per list) */
function albumDirOf(it) { return it.f && it.al ? it.f.replace(/\/[^\/]*$/, '') : ''; }
Collector.prototype.albumTracks = function(dir) {
  if (!this._albIdx || this._albIdxOf !== this.lib) {
    var idx = {};
    (this.lib || []).forEach(function(x){ var d = albumDirOf(x); if (d) (idx[d] || (idx[d] = [])).push(x); });
    this._albIdx = idx; this._albIdxOf = this.lib;
  }
  return this._albIdx[dir] || [];
};

Collector.prototype.loadLib = function() {
  var raw = null, m = 0;
  if (this.libRaw) {                                   /* share the service's list: the strings only once in memory */
    raw = this.libRaw();
    if (!raw || !Array.isArray(raw.list)) return this.lib || [];
    m = raw.m;
  } else {
    var st = null;
    try { st = fs.statSync(this.libFile); } catch (e) { return this.lib || []; }
    m = st.mtime.getTime();
  }
  if (this.lib && m === this.libAt) return this.lib;
  var list = [], seen = {}, libFile = this.libFile;
  try {
    (raw ? raw.list : JSON.parse(fs.readFileSync(libFile, 'utf8'))).forEach(function(p){
      if (!p || !p[0] || !p[1]) return;
      var k = trackKey(p[0], p[1]);
      if (seen[k]) return;
      seen[k] = true;
      list.push({ar: p[0], ti: p[1], k: k, f: p[2] || '', d: p[3] || 0, al: p[4] || '', ge: p[5] || ''});
    });
  } catch (e) { return this.lib || []; }
  this.lib = list; this.libAt = m; this.pos = 0; this.summaryCache = null;
  return list;
};

/* the track list leaves memory (unused for a while); loadLib builds it again when needed */
Collector.prototype.release = function() { this.lib = null; this._mixIdx = null; this._albIdx = null; this._albIdxOf = null; this.summaryCache = null; };

Collector.prototype.save = function(file, o) {
  try { fs.mkdirSync(this.dir); } catch (e) { /* already exists */ }
  try { fs.appendFileSync(path.join(this.dir, file), JSON.stringify(o) + '\n'); } catch (e) { /* next time */ }
};

Collector.prototype.start = function() {
  if (this.running) return;
  this.running = true;
  this.schedule(4 * this.t.step);
};
Collector.prototype.stop = function() { this.running = false; clearTimeout(this.timer); this.state = 'aus'; };
Collector.prototype.schedule = function(ms) {
  var self = this;
  clearTimeout(this.timer);
  if (this.running) this.timer = setTimeout(function(){ self.step(); }, ms);
};

/* language of the vocals from the tags (Last.fm, MusicBrainz) or a genre name: German, French, Italian, Spanish, Dutch,
   Portuguese; '' = not known (English music is rarely tagged "english"). Strong enough: at least LANG_MIN of the
   strongest tag. For "Passt zusammen" and the gems: Pur and INXS may sound alike, but they do not go together */
var LANG_MIN = 0.1;
var LANG_TAGS = (function(){
  var m = {
    de: ['german', 'deutsch', 'deutschrock', 'deutsch rock', 'deutschpop', 'deutsch pop', 'deutschrap', 'deutsch rap', 'german rap',
         'german rock', 'german pop', 'german hip hop', 'german hip-hop', 'deutscher hip hop', 'deutscher hip-hop', 'deutschpunk', 'deutsch punk',
         'german punk', 'neue deutsche welle', 'ndw', 'liedermacher', 'schlager', 'deutscher schlager', 'austropop', 'deutsche musik',
         'german singer-songwriter', 'deutsch-rock', 'deutsch-pop', 'deutschsprachig', 'german lyrics', 'deutsche texte', 'kölsch', 'mundart'],
    fr: ['french', 'chanson', 'chanson francaise', 'chanson française', 'french pop', 'variete francaise', 'variété française', 'french rock',
         'rap francais', 'rap français', 'french hip hop', 'francais', 'français'],
    it: ['italian', 'italiano', 'cantautori', 'cantautore', 'musica italiana', 'italian pop', 'italian rock', 'canzone', 'canzone italiana'],
    es: ['spanish', 'espanol', 'español', 'rock en espanol', 'rock en español', 'latin pop', 'musica latina', 'flamenco', 'reggaeton'],
    nl: ['dutch', 'nederlands', 'nederpop', 'nederlandstalig', 'levenslied'],
    pt: ['portuguese', 'brazilian', 'mpb', 'musica popular brasileira', 'fado', 'sertanejo']
  }, out = {};
  Object.keys(m).forEach(function(l){ m[l].forEach(function(t){ out[t] = l; }); });
  return out;
})();
function langOf(raw) {
  var max = 0, best = {}, top = '', tw = 0;
  (raw || []).forEach(function(t){ if (t && t[1] > max) max = t[1]; });
  (raw || []).forEach(function(t){
    var l = t && LANG_TAGS[canon(t[0])];
    if (!l || !max || t[1] / max < LANG_MIN) return;
    best[l] = (best[l] || 0) + t[1];
    if (best[l] > tw) { tw = best[l]; top = l; }
  });
  return top;
}
function langOfGenre(ge) { return LANG_TAGS[canon(ge)] || ''; }

/* conversion of a stored entry, computed once */
function clsOf(rec, factor) {
  if (!rec) return null;
  var k = factor ? '_ca' : '_ct';
  if (rec[k] === undefined) rec[k] = classify(rec.g, factor);
  if (!factor && rec._ds === undefined) rec._ds = discogs.fromTags(rec.g);   /* Discogs styles among the track's own tags */
  if (rec._lg === undefined) rec._lg = langOf(rec.g);
  return rec[k] && {mood: rec[k].mood, energy: rec[k].energy, style: rec[k].style, ds: factor ? [] : rec._ds, lang: rec._lg};
}

/* next track without tags (or a missing artist); null when everything is done */
Collector.prototype.next = function() {
  var lib = this.loadLib();
  for (var n = 0; n < lib.length; n++, this.pos++) {
    if (this.pos >= lib.length) this.pos = 0;
    var it = lib[this.pos], t = this.tracks[it.k];
    if (!t) return {kind: 'track', it: it};
    if (!clsOf(t) && !this.artists[artistKey(it.ar)] && mainArtist(it.ar)) return {kind: 'artist', it: it};
  }
  return null;
};

Collector.prototype.step = function() {
  var self = this, cfg = this.getCfg() || {};
  if (cfg.key && lastfm.rejected(cfg.key)) cfg = {key: ''};   /* refused by Last.fm (e.g. no Pro): MusicBrainz */
  if (this.doneLib && this.libStamp && this.libStamp() === this.doneLib) return this.schedule(this.t.wait);   /* all done, list unchanged: no player query either */
  if (Date.now() - this.lastIdleCheck > this.t.idle) {
    this.lastIdleCheck = Date.now();
    return this.playing(function(on){
      self.idle = !on;
      if (on) { self.state = 'wartet'; return self.schedule(self.t.wait); }
      self.step();
    });
  }
  if (!this.idle) { this.state = 'wartet'; return this.schedule(this.t.wait); }
  this.loadLib();
  var job = this.doneLib === this.libAt ? null : this.next();   /* done: only again when the library changes */
  if (!job) { this.doneLib = this.libAt; this.state = this.lib && this.lib.length ? 'fertig' : 'leer'; return this.schedule(this.t.wait); }
  this.state = 'läuft';
  var it = job.it;
  function got(e, g, src) {
    if (e) {
      self.error = src + ': ' + e.message;
      return self.schedule(self.t.backoff);
    }
    self.error = null;
    var rec = {k: job.kind === 'track' ? it.k : artistKey(it.ar), g: g, at: Math.floor(Date.now() / 1000)};
    if (src === 'MusicBrainz') rec.s = 'mb';
    if (job.kind === 'track') { self.tracks[rec.k] = rec; self.save('tracks.jsonl', rec); }
    else { self.artists[rec.k] = rec; self.save('artists.jsonl', rec); }
    self.fetched++;
    self.summaryCache = null;
    self.schedule(src === 'MusicBrainz' ? (self.mbBusy() || mbgate.shared.congested() ? self.t.mbBusy : self.t.mb) : self.t.step);
  }
  if (!cfg.key && job.kind === 'track') {
    var dir = albumDirOf(it), group = dir && !this.albums[dir] ? this.albumTracks(dir) : [];
    var artists = {};
    group.forEach(function(x){ artists[artistKey(x.ar)] = 1; });
    if (group.length >= 3 && Object.keys(artists).length <= 2) {   /* an album of one artist: all its tracks at once */
      return mbAlbum(it, group.length, function(e, byTitle){
        if (e) return got(e, null, 'MusicBrainz');
        var now = Math.floor(Date.now() / 1000), hit = 0;
        group.forEach(function(x){
          var g = byTitle && byTitle[mbAlbumTitle(x.ti)];
          if (!g || self.tracks[x.k]) return;                /* not on the release: searched on its own later */
          var rec = {k: x.k, g: g, at: now, s: 'mb'};
          self.tracks[x.k] = rec; self.save('tracks.jsonl', rec); hit++;
        });
        var a = {k: dir, at: now, n: hit};
        self.albums[dir] = a; self.save('albums.jsonl', a);
        self.error = null; self.fetched += hit; self.summaryCache = null;
        self.schedule(self.mbBusy() || mbgate.shared.congested() ? self.t.mbBusy : self.t.mb);
      });
    }
  }
  if (!cfg.key) return mbTags(job.kind, it, mainArtist(it.ar), function(e, g){ got(e, g, 'MusicBrainz'); });
  var method = job.kind === 'track' ? 'track.gettoptags' : 'artist.gettoptags';
  var params = job.kind === 'track' ? {artist: it.ar, track: it.ti, autocorrect: 1} : {artist: mainArtist(it.ar), autocorrect: 1};
  lastfm.call({key: cfg.key}, method, params, false, false, function(e, j){
    if (e && e.code !== 6) {                             /* 6: not found = no tags */
      if (lastfm.keyError(cfg.key, e.code, e.message)) return self.schedule(self.t.step);   /* key refused: MusicBrainz from now on */
      return got(e, null, 'Last.fm');
    }
    var tags = (!e && j && j.toptags && j.toptags.tag) || [];
    if (!Array.isArray(tags)) tags = [tags];
    got(null, tags.slice(0, RULES.input.max_lastfm_tags).filter(function(t){ return t && t.name; })
      .map(function(t){ return [String(t.name), parseInt(t.count, 10) || 0]; }), 'Last.fm');
  });
};

/* result for a track: track tags, else artist tags (weakened); extended with the audio analysis (al: album) */
Collector.prototype.moodOf = function(ar, ti, al) {
  var r = clsOf(this.tracks[trackKey(ar, ti)]);
  if (r) r.src = 'track';
  else {
    r = clsOf(this.artists[artistKey(ar)], ARTIST_FACTOR);
    if (r) r.src = 'artist';
  }
  if (r && !r.lang) {                                  /* the language is mostly in the artist's tags */
    var arec = this.artists[artistKey(ar)];
    if (arec) { if (arec._lg === undefined) arec._lg = langOf(arec.g); r.lang = arec._lg; }
  }
  return this.audio ? this.audio.combine(r || null, ar, ti, al) : (r || null);
};

Collector.prototype.status = function() {
  var lib = this.loadLib(), done = 0, self = this;
  lib.forEach(function(it){ if (self.tracks[it.k]) done++; });
  var cfg = this.getCfg() || {}, lf = !!cfg.key && !lastfm.rejected(cfg.key);
  return {state: this.state, error: this.error, total: lib.length, done: done, fetched: this.fetched, src: lf ? 'Last.fm' : 'MusicBrainz'};
};

/* distribution across the library (for display); recomputed at most once per minute */
Collector.prototype.summary = function() {
  var am = this.audio ? (this.audio.reload(), this.audio.mtime) : 0;
  if (this.summaryCache && Date.now() - this.summaryCache.at < 60000 && this.summaryCache.am === am) return this.summaryCache.s;
  var self = this, s = {track: 0, artist: 0, audio: 0, audioOnly: 0, none: 0, moods: {}, energy: [0, 0, 0, 0, 0], styles: {}};
  this.loadLib().forEach(function(it){
    var r = self.moodOf(it.ar, it.ti, it.al);
    if (!self.tracks[it.k] && !(r && r.audio)) return;
    if (!r) { s.none++; return; }
    if (r.src === 'audio') s.audioOnly++; else s[r.src]++;
    if (r.audio) s.audio++;
    r.mood.forEach(function(m){ s.moods[m] = (s.moods[m] || 0) + 1; });
    if (r.energy) s.energy[r.energy - 1]++;
    r.style.forEach(function(m){ s.styles[m] = (s.styles[m] || 0) + 1; });
  });
  this.summaryCache = {at: Date.now(), am: am, s: s};
  return s;
};

/* Moods and styles of a track are ordered strongest first. Weight by position: the dominant one counts fully,
   later ones clearly less (used wherever moods or styles are filtered, counted or compared) */
var RANK = [1, 0.4, 0.2];
function rankWeight(i) { return i < 0 ? 0 : RANK[i] !== undefined ? RANK[i] : 0.1; }
/* weight of the best placed of keys in list (0: none of them) */
function rankOf(list, keys) {
  list = list || [];
  for (var i = 0; i < list.length; i++) if (keys.indexOf(list[i]) >= 0) return rankWeight(i);
  return 0;
}

module.exports = {langOf: langOf, langOfGenre: langOfGenre, mbTags: mbTags, mbAlbum: mbAlbum, rankWeight: rankWeight, rankOf: rankOf, Collector: Collector, classify: classify, canon: canon, mainArtist: mainArtist, trackKey: trackKey, artistKey: artistKey};
