/* HDCD decoding by itself (Mac, Linux, Windows with an MPD that has the hdcd filter; macaudio.js writes the twin outputs).
   After every change of MPD (idle) the playing track decides: from an album whose HDCD codes have an audible effect
   (hdcdprobe.js: result 2) and in CD format, the sound goes through the twin output with the filter, otherwise through
   the output itself, unchanged and bit-perfect. Albums with HDCD codes but no effect (result 1) stay unchanged: decoded
   they would only be 6 dB quieter. ReplayGain would destroy the codes, so the twins have none (macaudio.js).
   opts: mpd(cmd, cb(err, fields)) (one command), scan (HdcdScan), audio (MacAudio: useTwin),
         on() -> the setting (twins written and not switched off). Node 8, ES5 only. */
var path = require('path');

var CD = /^44100:16:2$/;

function HdcdAuto(opts) {
  this.o = opts;
  this.active = false;        /* the twin plays (as far as known here) */
  this.file = '';             /* the track it plays for */
  this.busy = false; this.again = false;
}
/* file (MPD's uri) and MPD's audio format ('' = unknown) -> should the twin play? */
HdcdAuto.prototype.want = function(file, audio) {
  if (!file || /^[a-z]+:\/\//i.test(file) || !this.o.on()) return false;
  if (audio && !CD.test(audio)) return false;
  return this.o.scan.of(path.dirname(file)) === 2;
};
/* is this file (uri, relative to the music folder) decoded right now? */
HdcdAuto.prototype.decoding = function(rel) {
  return this.active && !!rel && String(rel).replace(/^\/+/, '') === this.file;
};
HdcdAuto.prototype.check = function(cb) {
  var self = this;
  cb = cb || function(){};
  if (this.busy) { this.again = true; return cb(); }
  this.busy = true;
  function done() {
    self.busy = false;
    if (self.again) { self.again = false; return self.check(cb); }
    cb();
  }
  this.o.mpd('status', function(e, st){
    if (e || !st) return done();
    if (st.state !== 'play' && st.state !== 'pause') return done();      /* stopped: stays as it is until the next track */
    self.o.mpd('currentsong', function(e2, song){
      if (e2 || !song || !song.file) return done();
      var want = self.want(song.file, st.audio || song.format || '');
      self.o.audio.useTwin(want, function(e3, switched, twin){
        if (e3) return done();
        self.active = !!twin;
        self.file = self.active ? song.file : '';
        if (switched) console.error('hdcd: ' + (want ? 'decoding ' : 'back to the plain output after ') + path.dirname(song.file));
        done();
      });
    });
  });
};

module.exports = {HdcdAuto: HdcdAuto};
