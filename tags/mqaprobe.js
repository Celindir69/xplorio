/* MQA in the library: is a FLAC album an MQA release? MPD does not pass on the tags that tell (MQAENCODER, ENCODER
   "MQAEncode …", ORIGINALSAMPLERATE), so the tag service reads the Vorbis comment of one file per folder, the same rule
   as tags.py mqa_of for the playing file. Results are kept per folder with the file's modification time, so a rebuild of
   the album list only reads folders that are new or changed. Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');

var HEAD = 4096, COMMENT_MAX = 1048576, BLOCKS_MAX = 64;

/* Vorbis comment block (FLAC metadata block type 4, without its 4 byte head) -> {key (lower case): first value} */
function comments(b) {
  var out = {};
  if (!b || b.length < 8) return out;
  var o = 4 + b.readUInt32LE(0);
  if (o + 4 > b.length) return out;
  var n = b.readUInt32LE(o);
  o += 4;
  for (var i = 0; i < n && o + 4 <= b.length; i++) {
    var len = b.readUInt32LE(o);
    o += 4;
    if (o + len > b.length) break;
    var s = b.toString('utf8', o, o + len), eq = s.indexOf('=');
    o += len;
    if (eq <= 0) continue;
    var k = s.slice(0, eq).toLowerCase();
    if (!out.hasOwnProperty(k)) out[k] = s.slice(eq + 1);
  }
  return out;
}

/* tags -> {orig: sample rate of the original | null} or null if not MQA (as tags.py mqa_of) */
function mqaOf(tags) {
  var enc = tags.mqaencoder || '';
  if (!enc && String(tags.encoder || '').toLowerCase().indexOf('mqa') < 0) return null;
  var orig = null, keys = ['originalsamplerate', 'mqaoriginalsamplerate'];
  for (var i = 0; i < keys.length; i++) {
    var v = parseFloat(String(tags[keys[i]] || '').trim());
    if (!isNaN(v)) { orig = Math.round(v); break; }
  }
  return {orig: orig > 0 ? orig : null};
}

/* full path of a FLAC file -> cb({orig} | null): walks the metadata blocks to the Vorbis comment, skipping pictures */
function probe(file, cb) {
  fs.open(file, 'r', function(e, fd){
    if (e) return cb(null);
    var steps = 0;
    function done(r) { fs.close(fd, function(){ cb(r); }); }
    function read(off, len, fn) {
      var b = Buffer.alloc(len);
      fs.read(fd, b, 0, len, off, function(err, n){ fn(err ? null : b.slice(0, n)); });
    }
    function block(off) {
      if (++steps > BLOCKS_MAX) return done(null);
      read(off, 4, function(h){
        if (!h || h.length < 4) return done(null);
        var type = h[0] & 0x7f, last = h[0] & 0x80, len = h.readUIntBE(1, 3);
        if (type === 4) {
          if (len > COMMENT_MAX) return done(null);
          return read(off + 4, len, function(c){ done(c ? mqaOf(comments(c)) : null); });
        }
        if (last || type === 127) return done(null);
        block(off + 4 + len);
      });
    }
    read(0, 10, function(h){
      if (!h || h.length < 4) return done(null);
      var start = 0;
      if (h.length >= 10 && h.toString('latin1', 0, 3) === 'ID3') {           /* ID3v2 in front: synchsafe size */
        start = 10 + ((h[6] & 0x7f) << 21 | (h[7] & 0x7f) << 14 | (h[8] & 0x7f) << 7 | (h[9] & 0x7f)) + (h[5] & 0x10 ? 10 : 0);
      }
      read(start, 4, function(m){
        if (!m || m.toString('latin1') !== 'fLaC') return done(null);
        block(start + 4);
      });
    });
  });
}

/* songs (libcheck.mpdWalk): FLAC songs of an MQA folder get s.mqa = {orig} (duplicates.quality reads it).
   prev: the cache of the last run {dir: [file, last-modified, orig (>0) | 0 (MQA, original rate unknown) | -1 (no MQA)]};
   cb(cache) with the folders of this run. probeFn for tests */
function fixMqa(songs, root, prev, cb, probeFn) {
  prev = prev || {};
  probeFn = probeFn || probe;
  var byDir = {};
  songs.forEach(function(s){
    if (!/\.flac$/i.test(s.file)) return;
    var d = path.dirname(s.file);
    (byDir[d] = byDir[d] || []).push(s);
  });
  var cache = {}, list = Object.keys(byDir), i = 0;
  function apply(d, m) {
    cache[d] = [byDir[d][0].file, byDir[d][0]['last-modified'] || '', m];
    if (m >= 0) byDir[d].forEach(function(s){ s.mqa = {orig: m > 0 ? m : null}; });
  }
  (function next() {
    while (i < list.length) {
      var d = list[i++], f = byDir[d][0], p = prev[d];
      if (p && p[0] === f.file && f['last-modified'] && p[1] === f['last-modified']) { apply(d, p[2]); continue; }
      return probeFn(path.join(root, f.file), function(r){
        apply(d, r ? (r.orig || 0) : -1);
        setImmediate(next);
      });
    }
    cb(cache);
  })();
}

module.exports = {comments: comments, mqaOf: mqaOf, probe: probe, fixMqa: fixMqa};
