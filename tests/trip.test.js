/* "On the go": whole tracks for the device (tags/trip.js, GET /track in the tag service, web/js/trip.js) */
var assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
var trip = require('../tags/trip.js');
var n = 0, pending = [];
function t(name, fn) { var r = fn(); if (r && r.then) pending.push(r.then(function(){ n++; console.log('ok   ' + name); })); else { n++; console.log('ok   ' + name); } }

t('plan: files the browser plays go as they are, others and bitrates through ffmpeg', function(){
  assert.deepStrictEqual(trip.plan('/m/USB/a.flac', 'orig', 0), {direct: true});
  assert.deepStrictEqual(trip.plan('/m/USB/a.m4a', 'orig', 0), {direct: true});
  assert.deepStrictEqual(trip.plan('/m/USB/a.dsf', 'orig', 0), {kbps: 320});
  assert.deepStrictEqual(trip.plan('/m/USB/a.flac', '192', 0), {kbps: 192});
  assert.deepStrictEqual(trip.plan('/m/USB/a.flac', 'orig', 61), {kbps: 320});      /* from a second on: converted */
  assert.deepStrictEqual(trip.plan('/m/USB/a.mp3', '999', 0), {direct: true});       /* unknown bitrate: original */
  assert.strictEqual(trip.plan('/m/USB/cover.jpg', 'orig', 0), null);
});

t('ffmpeg arguments: start time, audio only, MP3 at 44.1 kHz to stdout', function(){
  var a = trip.ffArgs('/m/x.flac', 192, 61.7);
  assert.deepStrictEqual(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 4), ['-ss', '61', '-i', '/m/x.flac']);
  assert.ok(a.join(' ').indexOf('-map 0:a:0 -vn -c:a libmp3lame -b:a 192k -ar 44100 -f mp3 pipe:1') >= 0);
  assert.strictEqual(trip.ffArgs('/m/x.flac', 128, 0).indexOf('-ss'), -1);
});

t('ranges for files: whole, part, open end, suffix, beyond the end', function(){
  assert.strictEqual(trip.fileRange(100, '', 'audio/flac').status, 200);
  assert.strictEqual(trip.fileRange(100, '', 'audio/flac').headers['Content-Length'], '100');
  var r = trip.fileRange(100, 'bytes=0-1', 'audio/flac');
  assert.deepStrictEqual([r.status, r.start, r.end, r.headers['Content-Range']], [206, 0, 1, 'bytes 0-1/100']);
  r = trip.fileRange(100, 'bytes=90-', 'audio/flac');
  assert.deepStrictEqual([r.start, r.end, r.headers['Content-Length']], [90, 99, '10']);
  r = trip.fileRange(100, 'bytes=-30', 'audio/flac');
  assert.deepStrictEqual([r.start, r.end], [70, 99]);
  assert.strictEqual(trip.fileRange(100, 'bytes=100-', 'audio/flac').status, 416);
});

/* ---------- GET /track in the tag service ---------- */
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-'));
var music = path.join(dir, 'music');
fs.mkdirSync(music); fs.mkdirSync(path.join(music, 'USB')); fs.mkdirSync(path.join(music, 'USB', 'Album'));
var FLAC = Buffer.from('fLaC0123456789');
fs.writeFileSync(path.join(music, 'USB', 'Album', '01 A.flac'), FLAC);
fs.writeFileSync(path.join(music, 'USB', 'Album', 'notes.txt'), 'x');
var ff = path.join(dir, 'ffmpeg');                           /* stand-in for ffmpeg: names its arguments as "MP3" */
fs.writeFileSync(ff, '#!/bin/sh\necho x >> "' + path.join(dir, 'spawns') + '"\nprintf "MP3 %s" "$*"\n'); fs.chmodSync(ff, 493);
function spawns() { try { return fs.readFileSync(path.join(dir, 'spawns'), 'utf8').split('\n').length - 1; } catch (e) { return 0; } }
process.env.MUSIC_ROOT = music; process.env.FFMPEG = ff;
process.env.APP_CONFIG_DIR = dir; process.env.TAGS_LOG = path.join(dir, 'data', 'changes.jsonl');
var svc = require('../tags/tag-service.js').server;
pending.push(new Promise(function(done){
  svc.listen(0, function(){
    function get(p, headers, cb) {
      http.get({port: svc.address().port, path: p, headers: headers || {}}, function(res){
        var d = []; res.on('data', function(c){ d.push(c); }); res.on('end', function(){ cb(res.statusCode, Buffer.concat(d), res.headers); });
      });
    }
    var U = '/track?uri=' + encodeURIComponent('music-library/USB/Album/01 A.flac');
    get(U + '&q=orig', null, function(c1, b1, h1){
      t('/track: the file itself, as FLAC, with ranges', function(){
        assert.strictEqual(c1, 200); assert.ok(b1.equals(FLAC));
        assert.strictEqual(h1['content-type'], 'audio/flac'); assert.strictEqual(h1['accept-ranges'], 'bytes');
      });
      get(U + '&q=orig', {Range: 'bytes=4-7'}, function(c2, b2, h2){
        t('/track: Safari\'s range requests', function(){
          assert.strictEqual(c2, 206); assert.strictEqual(b2.toString(), '0123'); assert.strictEqual(h2['content-range'], 'bytes 4-7/14');
        });
        get(U + '&q=192&t=30', null, function(c3, b3, h3){
          t('/track: converted by ffmpeg from the given second', function(){
            assert.strictEqual(c3, 200); assert.strictEqual(h3['content-type'], 'audio/mpeg');
            var s = b3.toString();
            assert.ok(/^MP3 /.test(s) && s.indexOf('-ss 30 -i ' + path.join(music, 'USB', 'Album', '01 A.flac')) >= 0 && s.indexOf('-b:a 192k') >= 0, s);
          });
          get('/track?uri=' + encodeURIComponent('USB/../../etc/passwd.flac'), null, function(c4){
            get('/track?uri=' + encodeURIComponent('USB/Album/notes.txt'), null, function(c5){
              get('/track?uri=' + encodeURIComponent('USB/Album/02 B.flac'), null, function(c6){
                t('/track: nothing outside the library, no other files, 404 for missing ones', function(){
                  assert.strictEqual(c4, 400); assert.strictEqual(c5, 400); assert.strictEqual(c6, 404);
                });
                var before = spawns();
                get(U + '&q=128&t=10', {Range: 'bytes=0-1'}, function(r1c, r1b, r1h){
                 get(U + '&q=128&t=10', {Range: 'bytes=4-'}, function(r2c, r2b, r2h){
                  get(U + '&q=128&t=10', null, function(r3c, r3b, r3h){
                   t('/track converted: Safari\'s ranges from one conversion with its real size, not the start again', function(){
                     var whole = r3b.toString();
                     assert.ok(/^MP3 .*-ss 10 .*-b:a 128k/.test(whole), whole);
                     assert.strictEqual(r1c, 206); assert.strictEqual(r1b.toString(), 'MP');
                     assert.strictEqual(r1h['content-range'], 'bytes 0-1/' + r3b.length);   /* the real size, not hours */
                     assert.strictEqual(r2c, 206); assert.strictEqual(r2b.toString(), whole.slice(4));   /* on from byte 4 */
                     assert.strictEqual(r3c, 200); assert.strictEqual(r3h['content-length'], String(r3b.length));
                     assert.strictEqual(spawns() - before, 1);           /* one ffmpeg for all three */
                   });
                   gotRanges();
                  });
                 });
                });
                function gotRanges() {
                var _log = console.log; console.log = function(){};
                get('/trip/log?m=' + encodeURIComponent('12:00:01 H ended pos=0\nx'), null, function(c7){
                  console.log = _log;
                  get('/trip/log', null, function(c8, b8, h8){
                    t('/trip/log: a line from the device in, all lines out as text', function(){
                      assert.strictEqual(c7, 204); assert.strictEqual(c8, 200);
                      assert.ok(/^text\/plain/.test(h8['content-type']));
                      assert.ok(/^\d\d:\d\d:\d\d\.\d{3} 12:00:01 H ended pos=0 x\n$/.test(b8.toString()), b8.toString());
                    });
                    svc.close(); done();
                  });
                });
                }
              });
            });
          });
        });
      });
    });
  });
}));

/* ---------- web/js/trip.js in a browser stand-in ---------- */
var SRC = fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'trip.js'), 'utf8');
function load(q, withSession) {
  var log = {cmd: [], seek: [], fetch: [], audios: [], wake: null, meta: [], posState: [], handlers: {}, trip: []};
  var nav = {};
  if (withSession) nav.mediaSession = {
    playbackState: 'none', metadata: null,
    setActionHandler: function(a, f){ log.handlers[a] = f; },
    setPositionState: function(p){ log.posState.push(p || null); }
  };
  function MediaMetadata(m) { log.meta.push(m); this.title = m.title; }
  function Audio() {
    var a = this, ls = {};
    a.paused = true; a.currentTime = 0; a.duration = NaN; a.readyState = 4; a.src = '';
    a.addEventListener = function(e, f){ (ls[e] = ls[e] || []).push(f); };
    a.removeEventListener = function(e, f){ ls[e] = (ls[e] || []).filter(function(g){ return g !== f; }); };
    a.fire = function(e){ (ls[e] || []).forEach(function(f){ f(); }); };
    a.play = function(){ a.paused = false; return Promise.resolve(); };
    a.pause = function(){ a.paused = true; };
    a.removeAttribute = function(){ a.src = ''; };
    a.load = function(){};
    log.audios.push(a);
  }
  var queue = [{uri: 'music-library/USB/A/1.flac', title: 'Eins'}, {uri: 'music-library/USB/A/2.flac', title: 'Zwei'}, {uri: 'tidal://song/9'}];
  var ctx = {
    TAGS: 'http://p:3002', remoteMode: 'remote', remoteListen: true, remoteHold: 0, remoteWant: false, curUri: '',
    localStorage: {getItem: function(){ return q; }, setItem: function(){}, removeItem: function(){}},
    Audio: Audio, navigator: nav, MediaMetadata: withSession ? MediaMetadata : undefined, console: console, Promise: Promise, Math: Math, Date: Date, isFinite: isFinite,
    URL: {createObjectURL: function(b){ return 'blob:' + b; }, revokeObjectURL: function(){}},
    fetch: function(u){ if (u.indexOf('/trip/log?') >= 0) { log.trip.push(decodeURIComponent(u.replace(/.*m=/, ''))); return Promise.resolve({ok: true}); } log.fetch.push(u); return Promise.resolve({ok: true, blob: function(){ return Promise.resolve(u.replace(/.*uri=/, '')); }}); },
    player: {cmd: function(c){ log.cmd.push(c); }, seek: function(s){ log.seek.push(s); }, playAt: function(i, s){ log.cmd.push('playAt ' + i + ' ' + s); },
             queue: function(){ return Promise.resolve({queue: queue}); }},
    withTimeout: function(p){ return p; }, setInterval: function(){}, setTimeout: function(){},
    document: {hidden: false, addEventListener: function(e, f){ if (e === 'visibilitychange') log.wake = f; }}, showToast: function(){}, T: function(k){ return k; }, artUrl: function(a){ return a; }
  };
  vm.runInNewContext(SRC, ctx);
  return {ctx: ctx, log: log};
}
function tick() { return new Promise(function(r){ setImmediate(r); }); }

t('trip: off (live stream) or a streaming track: nothing here; no diagnosis lines unless switched on', function(){
  var r = load('192');
  r.ctx.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 0});
  assert.deepStrictEqual(r.log.trip, []);
  r = load('');
  assert.strictEqual(r.ctx.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 0}), false);
  r = load('192');
  assert.strictEqual(r.ctx.tripSync({uri: 'tidal://song/9', status: 'play', position: 2, seek: 0}), false);
  r.ctx.remoteMode = 'both';
  assert.strictEqual(r.ctx.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 0}), false);
});

t('trip: plays the player\'s track from its time, fetches it whole, then the next; the player follows a late start', function(){
  var r = load('192'), c = r.ctx;
  assert.strictEqual(c.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 42000}), true);
  var a = r.log.audios[0];
  assert.strictEqual(a.src, 'http://p:3002/track?uri=USB%2FA%2F1.flac&q=192&t=42');
  assert.strictEqual(a.paused, false);
  return tick().then(tick).then(tick).then(function(){
    assert.deepStrictEqual(r.log.fetch, ['http://p:3002/track?uri=USB%2FA%2F1.flac&q=192', 'http://p:3002/track?uri=USB%2FA%2F2.flac&q=192']);
    /* sound only 10 s later: the player's time goes back to this device's */
    c.tripMpd.at -= 10000;
    a.currentTime = 1; a.fire('playing');
    assert.deepStrictEqual(r.log.seek, [43]);
    /* track over: the next from memory, the player is told */
    c.tripMpd = {uri: 'music-library/USB/A/1.flac', pos: 0, seek: 200, status: 'play', at: Date.now()};
    a.fire('ended');
    assert.strictEqual(a.src, 'blob:USB%2FA%2F2.flac&q=192');
    a.currentTime = 0; a.fire('playing');
    assert.deepStrictEqual(r.log.cmd, ['playAt 1 0']);          /* by position: an old state can not skip twice */
    /* the next state says so: nothing changes; the following one is no file -> stop here */
    assert.strictEqual(c.tripSync({uri: 'music-library/USB/A/2.flac', status: 'play', position: 1, seek: 0}), true);
    assert.strictEqual(a.src, 'blob:USB%2FA%2F2.flac&q=192');
    assert.strictEqual(c.tripSync({uri: 'tidal://song/9', status: 'play', position: 2, seek: 0}), false);
    assert.strictEqual(a.src, '');
  });
});

t('trip: pause and play follow the player; original files are seekable without ffmpeg', function(){
  var r = load('orig'), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 30000});
  var a = r.log.audios[0];
  assert.strictEqual(a.src, 'http://p:3002/track?uri=USB%2FA%2F1.flac&q=orig');
  assert.strictEqual(a.currentTime, 30);
  c.tripSync({uri: 'USB/A/1.flac', status: 'pause', position: 0, seek: 31000});
  assert.strictEqual(a.paused, true);
  assert.deepStrictEqual(r.log.cmd, []);                       /* own pause: not sent back to the player */
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 31000});
  assert.strictEqual(a.paused, false);
  /* someone moves the slider: this device follows */
  c.tripSeekAt = 0;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 120000});
  assert.strictEqual(a.currentTime, 120);
});

t('trip: back from the lock screen the player follows this device, it does not jump into the next track', function(){
  var r = load('orig'), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 100000});
  var a = r.log.audios[0];
  return tick().then(tick).then(tick).then(function(){
    a.currentTime = 150;
    r.log.wake();                                              /* unlocked */
    c.tripSeekAt = 0;
    /* the player ran on by its own clock: already in track 2 */
    assert.strictEqual(c.tripSync({uri: 'USB/A/2.flac', status: 'play', position: 1, seek: 40000}), true);
    assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/1.flac');
    assert.deepStrictEqual(r.log.cmd, ['playAt 0 150']);
    /* the same track at another time: the player follows this device, too */
    c.tripSeekAt = 0;
    c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 20000});
    assert.strictEqual(a.currentTime, 150);
    assert.deepStrictEqual(r.log.seek, [150]);
  });
});

t('trip: a seek still waiting for the track before is dropped; a track cut short is fetched again, not skipped', function(){
  var r = load('orig'), c = r.ctx;
  var a0 = null;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0});
  a0 = r.log.audios[0];
  a0.readyState = 0;
  c.tripLoad('USB/A/1.flac', 0, 95);                           /* seek to 95 s waits for the metadata */
  a0.readyState = 0;
  c.tripLoad('USB/A/2.flac', 1, 0);                            /* meanwhile the next track */
  a0.currentTime = 0; a0.fire('loadedmetadata');
  assert.strictEqual(a0.currentTime, 0);
  /* stream ended after 60 s of a 300 s track (no copy in memory yet): not the next track */
  c.tripQueueItems = [{uri: 'USB/A/1.flac', duration: 300}, {uri: 'USB/A/2.flac', duration: 300}];
  c.tripCur.blob = null; c.tripCur.pos = 0; a0.currentTime = 60;
  var before = c.tripCur;
  a0.fire('ended');
  assert.strictEqual(c.tripCur, before);
});

t('lock screen: title of the track this device plays, real length and time (a converted stream starts later)', function(){
  var r = load('192', true), c = r.ctx;
  c.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 60000, title: 'Eins', artist: 'X', album: 'Y', duration: 300});
  var a = r.log.audios[0];
  assert.strictEqual(r.log.meta[0].title, 'Eins');                /* at once, from the player's state */
  a.duration = 53688; a.currentTime = 20; a.fire('playing');     /* Safari's guess for the stream from second 60 */
  var p = r.log.posState[r.log.posState.length - 1];
  assert.deepStrictEqual([p.duration, p.position], [300, 80]);
  assert.strictEqual(c.navigator.mediaSession.playbackState, 'playing');
  /* the same state again: no new metadata (picture flickered) */
  c.tripSync({uri: 'music-library/USB/A/1.flac', status: 'play', position: 0, seek: 80000, title: 'Eins', artist: 'X', album: 'Y', duration: 300});
  assert.strictEqual(r.log.meta.length, 1);
  /* previous/next instead of -10/+10 s, which moved only this device */
  assert.strictEqual(r.log.handlers.seekforward, null);
  assert.strictEqual(r.log.handlers.seekbackward, null);
  assert.strictEqual(typeof r.log.handlers.nexttrack, 'function');
  /* a time chosen on the lock screen: the player goes there too */
  c.tripSeekAt = 0;
  r.log.handlers.seekto({seekTime: 200});
  assert.strictEqual(r.log.seek[r.log.seek.length - 1], 200);
  assert.strictEqual(a.src, 'http://p:3002/track?uri=USB%2FA%2F1.flac&q=192&t=200');   /* converted from there */
});

t('lock screen next: player and this device to the same queue position, not each "next" from its own track', function(){
  var r = load('orig', true), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0});
  return tick().then(tick).then(function(){
    r.log.handlers.nexttrack();
    assert.deepStrictEqual(r.log.cmd, ['playAt 1 0']);
    assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/2.flac');
  });
});

t('end of a track with an older queue (another album started meanwhile): the queue anew first, not a track of the old one', function(){
  var r = load('orig'), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0});
  return tick().then(tick).then(function(){
    c.tripQueue = ['USB/B/old.flac', 'USB/B/old2.flac'];         /* known queue: the one before */
    c.tripQueueItems = [];
    var a = r.log.audios[0];
    a.fire('ended');
    assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/1.flac');   /* nothing from the old queue */
    return tick().then(tick).then(function(){
      assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/2.flac');
    });
  });
});

t('MPD already on the next track, this device still 20 s in the one before: it finishes, though Safari guesses hours', function(){
  var r = load('192'), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0, duration: 300});
  var a = r.log.audios[0];
  a.duration = 53688; a.currentTime = 280;
  c.tripSeekAt = 0;
  assert.strictEqual(c.tripSync({uri: 'USB/A/2.flac', status: 'play', position: 1, seek: 3000, duration: 200}), true);
  assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/1.flac');
});

t('track over before the player, AutoDJ adds the next only later: no loop of the first track', function(){
  var r = load('orig'), c = r.ctx;
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0, duration: 327});
  return tick().then(tick).then(function(){
    c.tripQueue = ['USB/A/1.flac']; c.tripQueueItems = [{uri: 'USB/A/1.flac', duration: 327}];   /* known: only this one */
    var a = r.log.audios[0];
    a.currentTime = 327; a.paused = true; a.ended = true;
    var plays = 0, play = a.play; a.play = function(){ plays++; return play(); };
    var src = a.src;                                           /* a new source is no longer ended, as in a browser */
    Object.defineProperty(a, 'src', {get: function(){ return src; }, set: function(v){ src = v; a.ended = false; a.currentTime = 0; }});
    a.fire('ended');
    /* the player's state, still a second in track 1: before, this started track 1 again and set the player to 0 */
    c.tripSeekAt = 0;
    c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 326000, duration: 327});
    assert.strictEqual(plays, 0);
    assert.deepStrictEqual(r.log.seek, []);
    return tick().then(tick).then(function(){                   /* the queue anew has the next one: on with it */
      assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/2.flac');
      assert.strictEqual(plays, 1);
    });
  });
});

t('while a track plays, the queue is asked again before its end: AutoDJ\'s next track starts at once at the end', function(){
  var r = load('orig'), c = r.ctx;
  c.localStorage.getItem = function(k){ return k === 'xplorioTripLog' ? '1' : 'orig'; };   /* diagnosis switched on */
  c.tripSync({uri: 'USB/A/1.flac', status: 'play', position: 0, seek: 0, duration: 188});
  return tick().then(tick).then(function(){
    c.tripQueue = ['USB/A/1.flac']; c.tripQueueItems = [{uri: 'USB/A/1.flac', duration: 188}];   /* AutoDJ adds later */
    c.tripNext = null;
    var a = r.log.audios[0];
    a.currentTime = 150; c.tripAheadAt = 0; a.fire('timeupdate');    /* 38 s left: ask again, fetch the next ahead */
    return tick().then(tick).then(tick).then(function(){
      assert.strictEqual(c.tripKey(c.tripQueue[1]), 'USB/A/2.flac');
      assert.strictEqual(c.tripKey(c.tripNext.uri), 'USB/A/2.flac');
      a.currentTime = 188; a.fire('ended');                    /* at the end: on at once, no waiting for the player */
      assert.strictEqual(c.tripKey(c.tripCur.uri), 'USB/A/2.flac');
      /* diagnosis lines for GET /trip/log */
      assert.ok(r.log.trip.some(function(l){ return / ended pos=0 dur=188 queue=3 ok=true next=2\.flac/.test(l); }), r.log.trip.join('\n'));
      assert.ok(r.log.trip.some(function(l){ return / load 1 2\.flac at=0 mem/.test(l); }));
    });
  });
});

Promise.all(pending).then(function(){ console.log(n + ' tests'); }, function(e){ console.error(e); process.exit(1); });
