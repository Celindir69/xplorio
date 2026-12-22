/* Damaged files (tags/integrity.js): flac -t / ffmpeg results, FLAC MD5 in STREAMINFO, cache by size and time,
   missing programs, report per album folder. With flac and ffmpeg installed also against real files. */
var assert = require('assert');
var fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
var EventEmitter = require('events').EventEmitter;
var ig = require('../tags/integrity.js');
var n = 0, pending = [];
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function ta(name, fn) { pending.push([name, fn]); }

t('findBin: env first, then Homebrew/MacPorts/Debian, else the bare name; Windows: name from PATH', function(){
  assert.strictEqual(ig.findBin('flac', '/x/flac', function(){ return false; }, 'darwin'), '/x/flac');
  assert.strictEqual(ig.findBin('flac', '', function(f){ return f === '/opt/local/bin/flac'; }, 'darwin'), '/opt/local/bin/flac');
  assert.strictEqual(ig.findBin('flac', '', function(f){ return f === '/opt/homebrew/bin/flac' || f === '/usr/bin/flac'; }, 'darwin'), '/opt/homebrew/bin/flac');
  assert.strictEqual(ig.findBin('ffmpeg', '', function(){ return false; }, 'linux'), 'ffmpeg');
  assert.strictEqual(ig.findBin('ffmpeg', '', function(){ return true; }, 'win32'), 'ffmpeg');
});

function streaminfo(md5) {
  var b = Buffer.alloc(42);
  b.write('fLaC', 0, 'latin1'); b[4] = 0x00; b[7] = 34;
  if (md5) b[30] = 0xab;
  return b;
}
t('flacMd5Set: MD5 in STREAMINFO set or all zeros, ID3 in front skipped, not FLAC -> null', function(){
  assert.strictEqual(ig.flacMd5Set(streaminfo(true)), true);
  assert.strictEqual(ig.flacMd5Set(streaminfo(false)), false);
  var id3 = Buffer.alloc(10 + 20); id3.write('ID3', 0, 'latin1'); id3[9] = 20;
  assert.strictEqual(ig.flacMd5Set(Buffer.concat([id3, streaminfo(true)])), true);
  assert.strictEqual(ig.flacMd5Set(Buffer.from('RIFF0000WAVEfmt ' + new Array(40).join(' '))), null);
  assert.strictEqual(ig.flacMd5Set(null), null);
});

t('flacResult: exit code, MD5 mismatch, missing MD5 (header or warning), file name left out', function(){
  var f = '/m/A/01.flac';
  assert.deepStrictEqual(ig.flacResult(0, '', f, true), {r: 'ok'});
  assert.deepStrictEqual(ig.flacResult(0, '', f, false), {r: 'nomd5'});
  assert.deepStrictEqual(ig.flacResult(0, f + ': WARNING, cannot check MD5 signature since it was unset in the STREAMINFO\n', f, null), {r: 'nomd5'});
  var bad = ig.flacResult(1, f + ': *** Got error code 0:FLAC__STREAM_DECODER_ERROR_STATUS_LOST_SYNC\n\n' + f +
    ': ERROR during decoding\n          state = FLAC__STREAM_DECODER_END_OF_STREAM\n', f, true);
  assert.strictEqual(bad.r, 'bad'); assert.strictEqual(bad.kind, 'decode');
  assert.ok(bad.e.indexOf('LOST_SYNC') >= 0 && bad.e.indexOf(f) < 0, bad.e);
  assert.strictEqual(ig.flacResult(1, f + ': ERROR, MD5 signature mismatch\n', f, true).kind, 'md5');
});

t('ffmpegResult: any error line counts (ffmpeg ends with 0), "[mp3float @ 0x…]" left out, lines once', function(){
  assert.deepStrictEqual(ig.ffmpegResult(0, '', '/m/a.mp3'), {r: 'ok'});
  var r = ig.ffmpegResult(0, '[mp3float @ 0x55a4] Header missing\n[aist#0:0/mp3 @ 0x55] Error submitting packet\n[mp3float @ 0x55a4] Header missing\n', '/m/a.mp3');
  assert.strictEqual(r.r, 'bad'); assert.strictEqual(r.kind, 'decode');
  assert.strictEqual(r.e, 'Header missing · Error submitting packet');
  assert.strictEqual(ig.ffmpegResult(1, '/m/a.mp3: No such file or directory\n', '/m/a.mp3').kind, 'open');
  assert.strictEqual(ig.ffmpegResult(1, '/m/a.mp3: Invalid data found when processing input\n', '/m/a.mp3').kind, 'open');
  assert.strictEqual(ig.ffmpegResult(0, '[aist#0:0/mp3 @ 0x1] Error submitting packet to decoder: Invalid data found when processing input\n', '/m/a.mp3').kind, 'decode');
});

t('mp3valResult: FIXED and warnings without file name and offset', function(){
  var r = ig.mp3valResult(0, 'Analyzing file "a.mp3"...\nWARNING: "/m/a.mp3" (offset 0xccbd): MPEG stream error, resynchronized successfully\n' +
    'WARNING: "/m/a.mp3" (offset 0xe8d3): MPEG stream error, resynchronized successfully\nRebuilding file "a.mp3"...\nFIXED: "/m/a.mp3": File was rebuilt\nDone!\n', '/m/a.mp3');
  assert.deepStrictEqual(r, {ok: true, fixed: true, lines: ['MPEG stream error, resynchronized successfully', 'File was rebuilt']});
  assert.strictEqual(ig.mp3valResult(1, '', '/m/a.mp3').ok, false);
});

/* fake programs: spawn(bin, args) answers by script(bin, args) -> {code, err} or 'ENOENT' */
function fakeSpawn(script, log) {
  return function(bin, args){
    var ch = new EventEmitter(); ch.stderr = new EventEmitter(); ch.pid = 0; ch.kill = function(){};
    log.push([bin].concat(args));
    setImmediate(function(){
      var r = script(bin, args);
      if (r === 'ENOENT') { var e = new Error('spawn'); e.code = 'ENOENT'; return ch.emit('error', e); }
      if (r.err) ch.stderr.emit('data', r.err);
      ch.emit('close', r.code);
    });
    return ch;
  };
}
function tmpLib(files) {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-'));
  Object.keys(files).forEach(function(f){
    fs.mkdirSync(path.join(root, path.dirname(f)), {recursive: true});
    fs.writeFileSync(path.join(root, f), files[f]);
  });
  return root;
}
function runRound(o, songs, cb) {
  var g = new ig.Integrity(o);
  g.feed(songs);
  (function wait() { if (g.run) return setTimeout(wait, 5); cb(g); })();
}
var noPrio = function(bin, args){ return [bin, args]; };

ta('a round: flac for FLAC, ffmpeg for the rest; bad files grouped per folder; second round decodes nothing', function(done){
  var root = tmpLib({'A/01.flac': streaminfo(true), 'A/02.flac': streaminfo(false), 'A/03.mp3': 'x', 'B/01.m4a': 'y', 'B/cover.jpg': 'z'});
  var log = [], file = path.join(root, 'integrity.json');
  var o = {root: root, file: file, bins: {flac: 'flac', ffmpeg: 'ffmpeg'}, prio: noPrio, lower: function(){},
           spawn: fakeSpawn(function(bin, args){
             if (args[0] === '--version' || args[1] === '-version' || args[0] === '-v') return {code: 0};
             var f = args[args.length - 1] === '-' ? args[args.indexOf('-i') + 1] : args[args.length - 1];
             if (/03\.mp3$/.test(f)) return {code: 0, err: '[mp3float @ 0x1] Header missing\n'};
             return {code: 0};
           }, log)};
  var songs = [{file: 'A/01.flac', album: 'Alb', albumartist: 'Art', title: 'Eins'}, {file: 'A/02.flac'},
               {file: 'A/03.mp3', album: 'Alb', artist: 'Art', title: 'Drei'}, {file: 'B/01.m4a'}, {file: 'B/cover.jpg'}];
  runRound(o, songs, function(g){
    var decoded = log.filter(function(l){ return l[1] !== '--version' && l[2] !== '-version' && l[1] !== '-v'; });
    assert.deepStrictEqual(decoded.map(function(l){ return l[0]; }), ['flac', 'flac', 'ffmpeg', 'ffmpeg']);
    var rep = g.report();
    assert.strictEqual(rep.running, false); assert.strictEqual(rep.checked, 4); assert.strictEqual(rep.nomd5, 1);
    assert.strictEqual(rep.list.length, 1);
    assert.deepStrictEqual(rep.list[0], {dir: 'A', name: 'Alb', artist: 'Art', count: 1,
      files: [{uri: 'A/03.mp3', title: 'Drei', kind: 'decode', e: 'Header missing'}]});
    assert.deepStrictEqual(rep.tools, {flac: true, ffmpeg: true, mp3val: true});
    assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).open === false);
    log.length = 0;
    runRound(o, songs, function(g2){                       /* loaded from integrity.json: unchanged files are passed over */
      assert.strictEqual(log.filter(function(l){ return l[1] !== '--version' && l[2] !== '-version' && l[1] !== '-v'; }).length, 0);
      assert.strictEqual(g2.report().list.length, 1);
      fs.writeFileSync(path.join(root, 'A/03.mp3'), 'xx');  /* changed size: decoded again, now fine */
      log.length = 0;
      o.spawn = fakeSpawn(function(){ return {code: 0}; }, log);
      runRound(o, songs.filter(function(s){ return s.file !== 'B/01.m4a'; }), function(g3){
        assert.strictEqual(log.filter(function(l){ return l.indexOf('null') > 0; }).length, 1);   /* only the changed MP3 */
        var r3 = g3.report();
        assert.strictEqual(r3.list.length, 0); assert.strictEqual(r3.checked, 3);   /* B/01.m4a left the results */
        done();
      });
    });
  });
});

ta('without flac: FLAC through ffmpeg (CRC), counted as "no MD5"; without ffmpeg: other formats skipped, not kept', function(done){
  var root = tmpLib({'A/01.flac': streaminfo(true), 'A/02.mp3': 'x'});
  var log = [];
  var o = {root: root, file: path.join(root, 'i.json'), bins: {flac: 'flac', ffmpeg: 'ffmpeg'}, prio: noPrio, lower: function(){},
           spawn: fakeSpawn(function(bin){ return bin === 'flac' ? 'ENOENT' : {code: 0}; }, log)};
  runRound(o, [{file: 'A/01.flac'}, {file: 'A/02.mp3'}], function(g){
    var rep = g.report();
    assert.deepStrictEqual(rep.tools, {flac: false, ffmpeg: true, mp3val: true});
    assert.strictEqual(rep.noflac, 1); assert.strictEqual(rep.checked, 2);
    assert.ok(log.some(function(l){ return l[0] === 'ffmpeg' && l.indexOf('crccheck') > 0; }));
    var o2 = {root: root, file: path.join(root, 'j.json'), bins: o.bins, prio: noPrio, lower: function(){},
              spawn: fakeSpawn(function(){ return 'ENOENT'; }, [])};
    runRound(o2, [{file: 'A/01.flac'}, {file: 'A/02.mp3'}], function(g2){
      var r2 = g2.report();
      assert.deepStrictEqual(r2.tools, {flac: false, ffmpeg: false, mp3val: false});
      assert.strictEqual(r2.checked, 0); assert.deepStrictEqual(r2.skipped, {flac: 1, ffmpeg: 1});
      done();
    });
  });
});

ta('resume: an open round goes on with the songs of a new walk', function(done){
  var root = tmpLib({'A/01.mp3': 'x'}), file = path.join(root, 'i.json');
  fs.writeFileSync(file, JSON.stringify({v: 1, open: true, f: {}}));
  var g = new ig.Integrity({root: root, file: file, bins: {flac: 'flac', ffmpeg: 'ffmpeg'}, prio: noPrio, lower: function(){},
                            spawn: fakeSpawn(function(){ return {code: 0}; }, [])});
  assert.strictEqual(g.resume(function(cb){ cb(null, [{file: 'A/01.mp3'}]); }), true);
  (function wait() {
    if (g.run) return setTimeout(wait, 5);
    assert.strictEqual(g.report().checked, 1); assert.strictEqual(g.report().open, false);
    assert.strictEqual(g.resume(function(){ throw new Error('not again'); }), false);
    done();
  })();
});

/* real programs, when installed: a good FLAC, one with a broken frame, one without MD5, a broken MP3 */
function have(bin) { try { return cp.spawnSync(bin, [bin === 'flac' ? '--version' : '-version']).status === 0; } catch (e) { return false; } }
if (have('flac') && have('ffmpeg')) ta('real flac and ffmpeg: broken frame and broken MP3 found, missing MD5 counted', function(done){
  var root = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-real-')), d = path.join(root, 'Alb');
  fs.mkdirSync(d);
  var wav = path.join(d, 'x.wav');
  cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=10', '-ac', '2', '-ar', '44100', '-sample_fmt', 's16', wav]);
  cp.execFileSync('flac', ['-s', '-f', wav, '-o', path.join(d, '01.flac')], {stdio: 'ignore'});
  cp.execFileSync('flac', ['-s', '-f', '--no-md5-sum', wav, '-o', path.join(d, '02.flac')], {stdio: 'ignore'});
  var buf = fs.readFileSync(path.join(d, '01.flac'));
  for (var i = 0; i < 64; i++) buf[Math.floor(buf.length / 2) + i] ^= 0x5a;
  fs.writeFileSync(path.join(d, '03.flac'), buf);
  cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-b:a', '192k', path.join(d, '04.mp3')]);
  var mp3 = fs.readFileSync(path.join(d, '04.mp3'));
  for (var k = 0; k < 200; k++) mp3[20000 + k * 97] ^= 0xa5;
  fs.writeFileSync(path.join(d, '04.mp3'), mp3);
  fs.unlinkSync(wav);
  var g = new ig.Integrity({root: root, file: path.join(root, 'i.json'), bins: {flac: 'flac', ffmpeg: 'ffmpeg'}});
  g.feed(['01.flac', '02.flac', '03.flac', '04.mp3'].map(function(f){ return {file: 'Alb/' + f}; }));
  (function wait() {
    if (g.run) return setTimeout(wait, 20);
    var rep = g.report();
    assert.strictEqual(rep.checked, 4); assert.strictEqual(rep.nomd5, 1);
    assert.deepStrictEqual(rep.list[0].files.map(function(f){ return f.uri; }), ['Alb/03.flac', 'Alb/04.mp3']);
    done();
  })();
});
else console.log('skip real flac/ffmpeg test (not installed)');
if (have('ffmpeg') && cp.spawnSync('mp3val', ['-v']).status === 0) ta('real mp3val: "Header missing" repaired with backup, file decoded again', function(done){
  var root = fs.mkdtempSync(path.join(os.tmpdir(), 'integ-mp3-')), d = path.join(root, 'Alb');
  fs.mkdirSync(d);
  var f = path.join(d, '01.mp3');
  cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=10', '-b:a', '192k', f]);
  var b = fs.readFileSync(f), junk = Buffer.alloc(3000, 0x41);   /* junk between frames: "Header missing" */
  fs.writeFileSync(f, Buffer.concat([b.slice(0, 60000), junk, b.slice(60000)]));
  var g = new ig.Integrity({root: root, file: path.join(root, 'i.json'), bins: {flac: 'flac', ffmpeg: 'ffmpeg', mp3val: 'mp3val'}});
  g.feed([{file: 'Alb/01.mp3', album: 'Alb', title: 'Eins'}]);
  (function wait() {
    if (g.run) return setTimeout(wait, 20);
    assert.strictEqual(g.report().list.length, 1, 'found before');
    assert.strictEqual(g.report().tools.mp3val, true);
    g.repair('Alb/01.mp3', true, function(r){
      assert.strictEqual(r.ok, true); assert.strictEqual(r.fixed, true); assert.strictEqual(r.r, 'ok', r.e);
      assert.ok(fs.existsSync(f + '.bak'));
      assert.strictEqual(g.report().list.length, 0);
      done();
    });
  })();
});

(function next() {
  var p = pending.shift();
  if (!p) return console.log(n + ' checks');
  var timer = setTimeout(function(){ console.log('FAIL ' + p[0] + ': timeout'); process.exit(1); }, 20000);
  try {
    p[1](function(){ clearTimeout(timer); n++; console.log('ok   ' + p[0]); next(); });
  } catch (e) { console.log('FAIL ' + p[0] + ': ' + e.stack); process.exit(1); }
})();
process.on('uncaughtException', function(e){ console.log('FAIL ' + e.stack); process.exit(1); });
