/* Channels of DSD files (DSF, DFF) on the player itself: MPD often stores no format for them in its database, so the
   album lists could not tell a stereo SACD rip from a 5.1 one. Reads only the file header. Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');

var HEAD = 4096;

/* header bytes -> number of channels or 0. DSF: "DSD " chunk (28 bytes), then "fmt " with the channel count at byte 52;
   DFF: "FRM8" … "DSD ", channel count in the "CHNL" chunk inside "PROP" (16 bit, big endian, after the 12 byte chunk head) */
function channelsOf(b) {
  if (!b || b.length < 16) return 0;
  var id = b.toString('latin1', 0, 4);
  if (id === 'DSD ' && b.length >= 56 && b.toString('latin1', 28, 32) === 'fmt ') return valid(b.readUInt32LE(52));
  if (id === 'FRM8' && b.toString('latin1', 12, 16) === 'DSD ') {
    var at = b.indexOf('CHNL', 16, 'latin1');
    return at >= 0 && at + 14 <= b.length ? valid(b.readUInt16BE(at + 12)) : 0;
  }
  return 0;
}
function valid(n) { return n > 0 && n <= 16 ? n : 0; }

/* full path -> cb(channels or 0) */
function probe(file, cb) {
  fs.open(file, 'r', function(e, fd){
    if (e) return cb(0);
    var b = Buffer.alloc(HEAD);
    fs.read(fd, b, 0, HEAD, 0, function(err, n){
      fs.close(fd, function(){ cb(err ? 0 : channelsOf(b.slice(0, n))); });
    });
  });
}

/* songs (libcheck.mpdWalk): DSD songs whose MPD format has no channel count get s.channels from one probed file per
   folder (duplicates.quality reads it). cb() when done */
function fixChannels(songs, root, cb) {
  var byDir = {};
  songs.forEach(function(s){
    if (!/\.(dsf|dff)$/i.test(s.file) || String(s.format || '').split(':').length >= 2) return;
    var d = path.dirname(s.file);
    (byDir[d] = byDir[d] || []).push(s);
  });
  var list = Object.keys(byDir), i = 0;
  (function next() {
    if (i >= list.length) return cb();
    var d = list[i++];
    probe(path.join(root, byDir[d][0].file), function(ch){
      if (ch) byDir[d].forEach(function(s){ s.channels = ch; });
      setImmediate(next);
    });
  })();
}

module.exports = {channelsOf: channelsOf, probe: probe, fixChannels: fixChannels};
