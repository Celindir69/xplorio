/* Windows: MPD keeps the file it plays open, and Windows then refuses to change it (tag editor, covers, removing
   images). Before such a job MPD stops, so the file is free; afterwards it plays on at the same spot (a paused track
   stays paused). Other systems allow it: nothing happens there. Node 8, ES5 only. */
var path = require('path');

var WRITE_OPS = {write: true, cover_set: true, images_strip: true, images_restore: true};

/* the files a tags.py job writes into (a batch: those of its jobs) */
function writes(job) {
  if (!job) return [];
  if (job.op === 'batch') return [].concat.apply([], (job.jobs || []).map(writes));
  return WRITE_OPS[job.op] && job.path ? [String(job.path)] : [];
}

function same(a, b) { return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); }   /* Windows: case does not count */

/* o: {on: bool, root: music root, mpd(cmds, cb(err, lists)), wait: ms after stop (default 300)}; run(done(result));
   cb(result) */
function around(o, job, run, cb) {
  var files = o.on ? writes(job) : [];
  if (!files.length) return run(cb);
  o.mpd(['status', 'currentsong'], function(err, lists){
    var st = err ? {} : kv(lists[0]), song = err ? {} : kv(lists[1]);
    var playing = (st.state === 'play' || st.state === 'pause') && song.file && st.song !== undefined;
    var full = playing && path.join(o.root, song.file);
    if (!playing || !files.some(function(f){ return same(f, full); })) return run(cb);
    var pos = st.song, sec = Math.max(0, parseFloat(st.elapsed) || 0).toFixed(3);
    o.mpd(['stop'], function(){
      setTimeout(function(){
        run(function(res){
          var cmds = ['play ' + pos, 'seek ' + pos + ' ' + sec];
          if (st.state === 'pause') cmds.push('pause 1');
          o.mpd(cmds, function(){ cb(res); });
        });
      }, o.wait === undefined ? 300 : o.wait);
    });
  });
}
function kv(lines) {
  var m = {};
  (lines || []).forEach(function(l){ var i = l.indexOf(': '); if (i > 0) { var k = l.slice(0, i).toLowerCase(); if (!(k in m)) m[k] = l.slice(i + 2); } });
  return m;
}

module.exports = {around: around, writes: writes};
