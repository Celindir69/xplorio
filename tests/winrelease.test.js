/* Windows: MPD lets go of the file it plays while tags.py writes into it (tags/winrelease.js) */
var assert = require('assert'), path = require('path');
var wr = require('../tags/winrelease.js');
var n = 0, queue = [];
function t(name, fn) { queue.push([name, fn]); }

var ROOT = path.resolve('/musik');
function mpdFake(state, file, log) {
  return function(cmds, cb){
    log.push(cmds.join(';'));
    if (cmds[0] === 'status') return cb(null, [['state: ' + state, 'song: 4', 'elapsed: 83.250'], file ? ['file: ' + file, 'Title: X'] : []]);
    cb(null, [[]]);
  };
}
function job(p) { return {op: 'write', path: path.join(ROOT, p), tags: {title: 'neu'}}; }

t('the files a job writes into: write ops only, also inside a batch', function(done){
  assert.deepStrictEqual(wr.writes({op: 'read', path: 'a'}), []);
  assert.deepStrictEqual(wr.writes({op: 'batch', jobs: [{op: 'write', path: 'a'}, {op: 'read', path: 'b'}, {op: 'cover_set', path: 'c'}]}), ['a', 'c']);
  done();
});

t('the playing file: stop, write, play on at the same spot', function(done){
  var log = [];
  wr.around({on: true, root: ROOT, wait: 0, mpd: mpdFake('play', 'USB/Album/01.flac', log)}, {op: 'batch', jobs: [job('USB/album/01.FLAC')]},
    function(fin){ log.push('write'); fin({ok: true}); }, function(res){
      assert.deepStrictEqual(res, {ok: true});
      assert.deepStrictEqual(log, ['status;currentsong', 'stop', 'write', 'play 4;seek 4 83.250']);
      done();
    });
});

t('paused: stays paused afterwards', function(done){
  var log = [];
  wr.around({on: true, root: ROOT, wait: 0, mpd: mpdFake('pause', 'USB/Album/01.flac', log)}, job('USB/Album/01.flac'),
    function(fin){ log.push('write'); fin({ok: true}); }, function(){
      assert.deepStrictEqual(log, ['status;currentsong', 'stop', 'write', 'play 4;seek 4 83.250;pause 1']);
      done();
    });
});

t('another file, stopped, reading, or not Windows: MPD is left alone', function(done){
  var log = [], runs = 0;
  function run(fin){ runs++; fin({ok: true}); }
  wr.around({on: true, root: ROOT, mpd: mpdFake('play', 'USB/Album/02.flac', log)}, job('USB/Album/01.flac'), run, function(){
    wr.around({on: true, root: ROOT, mpd: mpdFake('stop', 'USB/Album/01.flac', log)}, job('USB/Album/01.flac'), run, function(){
      wr.around({on: true, root: ROOT, mpd: mpdFake('play', 'USB/Album/01.flac', log)}, {op: 'read', path: path.join(ROOT, 'USB/Album/01.flac')}, run, function(){
        wr.around({on: false, root: ROOT, mpd: mpdFake('play', 'USB/Album/01.flac', log)}, job('USB/Album/01.flac'), run, function(){
          assert.strictEqual(runs, 4);
          assert.deepStrictEqual(log, ['status;currentsong', 'status;currentsong']);
          done();
        });
      });
    });
  });
});

(function run(i){
  if (i >= queue.length) { console.log(n + ' tests passed'); return; }
  queue[i][1](function(){ n++; console.log('ok   ' + queue[i][0]); run(i + 1); });
})(0);
