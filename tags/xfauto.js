/* Crossfade "Automatic" (Playback page): no crossfade inside an album, crossfade for mixes.
   The transition decides: if the next track (MPD's nextsong, so shuffle too) is from the same album as the current one,
   crossfade is 0, otherwise the chosen seconds. Set at runtime after every MPD change (idle, see rgauto.js).
   With the audio analysis (tools/essentia/analyse.py, field "ed": silence and fades at both ends of a track) the length
   follows the two tracks: their silence plus an overlap as long as the fade-out (or fade-in) of the music, a short one
   after a hard ending; the chosen seconds are the measure for that, and stand as they are where the analysis is missing.
   Ended: a crossfade value set elsewhere (e.g. AutoDJ's automatic mode). Kept in crossfade.json. Node 8, ES5 only.
   opts: file, mpd(cmd, cb(err, fields)), edges(entry) -> {li, lo, fi, fo} in seconds or null (optional) */
var fs = require('fs');
var albumKey = require('./rgauto.js').albumKey;

var SMART_MAX = 15;               /* seconds: longer silences are not bridged further */
var FADE_MIN = 2;                /* a fade-out or fade-in shorter than this counts as a hard edge */

/* from the two tracks' ends -> crossfade in whole seconds (MPD takes no fractions), null = not known.
   a: the playing track's end {lo: silence after the music, fo: fade-out}, b: the next one's start {li, fi} */
function smart(a, b, seconds) {
  if (!a || !b) return null;
  function n(x) { return typeof x === 'number' && isFinite(x) && x > 0 ? x : 0; }
  var overlap = n(a.fo) >= FADE_MIN ? Math.min(n(a.fo), Math.max(seconds, 8)) : Math.min(seconds, 2);   /* hard ending: short */
  if (n(b.fi) >= FADE_MIN) overlap = Math.max(overlap, Math.min(n(b.fi), seconds));
  return Math.max(1, Math.min(SMART_MAX, Math.round(n(a.lo) + n(b.li) + overlap)));
}

/* cur, next: queue entries (next null = none); seconds -> crossfade to use, null = nothing playing.
   edges(entry): analysed ends of a track (optional) */
function pick(cur, next, seconds, edges) {
  if (!cur) return null;
  var k = albumKey(cur);
  if (k && next && albumKey(next) === k) return 0;
  var s = next && edges ? smart(edges(cur), edges(next), seconds) : null;
  return s === null ? seconds : s;
}

function XfAuto(opts) {
  this.file = opts.file;
  this.mpd = opts.mpd;
  this.edges = opts.edges || null;
  this.on = false; this.seconds = 5;
  this.mine = null;              /* value last set here: a different one comes from elsewhere */
  this.busy = false; this.again = false;
  try {
    var j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    this.on = j.auto === true;
    if (j.seconds > 0) this.seconds = j.seconds;
  } catch (e) { /* not chosen yet */ }
}

XfAuto.prototype.save = function(on, seconds) {
  this.on = on;
  if (seconds > 0) this.seconds = seconds;
  if (!on) this.mine = null;
  try { require('./atomic.js').writeAtomic(this.file, JSON.stringify({auto: on, seconds: this.seconds})); } catch (e) { console.log('crossfade.json: ' + e.message); }
};

/* Playback page: auto true (with seconds) switches it on and sets the value right away, false off */
XfAuto.prototype.choose = function(auto, seconds, cb) {
  if (!auto) { if (this.on) this.save(false); return cb(); }
  this.save(true, seconds);
  this.mine = null;
  this.check(cb);
};

/* after every MPD change: notice a value set elsewhere, set the value for the coming transition */
XfAuto.prototype.check = function(cb) {
  var self = this;
  cb = cb || function(){};
  if (!this.on) return cb();
  if (this.busy) { this.again = true; return cb(); }
  this.busy = true;
  function done() {
    self.busy = false;
    if (self.again) { self.again = false; self.check(); }
    cb();
  }
  this.mpd('status', function(err, st){
    if (err) return done();
    var now = parseInt(st.xfade, 10) || 0;
    if (self.mine !== null && now !== self.mine) { self.save(false); return done(); }
    if (st.song === undefined) return done();
    function entry(p, next) {
      if (p === undefined) return next(null);
      self.mpd('playlistinfo ' + p, function(e2, s){ next(e2 ? null : s); });
    }
    entry(st.song, function(cur){
      entry(st.nextsong, function(nxt){
        var want = pick(cur, nxt, self.seconds, self.edges);
        if (want === null || want === now) { if (want !== null) self.mine = want; return done(); }
        self.mpd('crossfade ' + want, function(e3){
          if (!e3) self.mine = want;
          done();
        });
      });
    });
  });
};

module.exports = {XfAuto: XfAuto, pick: pick, smart: smart, SMART_MAX: SMART_MAX};
