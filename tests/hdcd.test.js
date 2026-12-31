/* HDCD: background probe (tags/hdcdprobe.js), badge in versions, lists and the player (quality.js), decoding on the Mac
   through twin outputs with MPD's hdcd filter and without ReplayGain (macaudio.js, hdcdauto.js) */
var assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
var EventEmitter = require('events').EventEmitter;
var hp = require('../tags/hdcdprobe.js'), duplicates = require('../tags/duplicates.js'), albums = require('../tags/albums.js');
var ma = require('../tags/macaudio.js'), HdcdAuto = require('../tags/hdcdauto.js').HdcdAuto;
var n = 0, pending = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function ta(name, fn) { pending++; fn(function(){ n++; console.log('ok   ' + name); if (!--pending) console.log(n + ' checks'); }); }
var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdcd-'));

var YES_PE = '[Parsed_hdcd_0 @ 0x7f8] HDCD detected: yes, peak_extend: enabled permanently, max_gain_adj: 0.0 dB, transient_filter: not detected, detectable errors: 0\n';
var YES_GAIN = 'HDCD detected: yes, peak_extend: never enabled, max_gain_adj: -7.5 dB, transient_filter: not detected, detectable errors: 0';
var YES_NONE = 'HDCD detected: yes, peak_extend: never enabled, max_gain_adj: 0.0 dB, transient_filter: not detected, detectable errors: 0';

t('ffmpeg\'s result line: effect (peak extend or gain), codes without effect, no HDCD, no line', function(){
  assert.deepStrictEqual(hp.parse('Input #0 …\n' + YES_PE), {r: 2, pe: 2, gain: 0});
  assert.deepStrictEqual(hp.parse(YES_GAIN), {r: 2, pe: 0, gain: -7.5});
  assert.deepStrictEqual(hp.parse(YES_NONE), {r: 1, pe: 0, gain: 0});
  assert.deepStrictEqual(hp.parse('[Parsed_hdcd_0 @ 0x1] HDCD detected: no'), {r: -1, pe: 0, gain: 0});
  assert.strictEqual(hp.parse('Error opening input file'), null);
  /* m4a: FFmpeg sets the filter up twice, the first one answers "no" (Mike Oldfield, Incantations) */
  assert.deepStrictEqual(hp.parse('[Parsed_hdcd_0 @ 0x7fa5] HDCD detected: no\n[Parsed_hdcd_0 @ 0x7fa6] HDCD detected: yes, peak_extend: enabled permanently, max_gain_adj: 0.0 dB, transient_filter: not detected, detectable errors: 0\n'),
    {r: 2, pe: 2, gain: 0});
  assert.ok(hp.noFilter("[AVFilterGraph @ 0x1] No such filter: 'hdcd'"));
});

var SONGS = [
  {file: 'A/CD/02.flac', format: '44100:16:2', 'last-modified': 't1', album: 'Rumours', albumartist: 'Fleetwood Mac', time: '200'},
  {file: 'A/CD/01.flac', format: '44100:16:2', 'last-modified': 't1', album: 'Rumours', albumartist: 'Fleetwood Mac', time: '200'},
  {file: 'A/HiRes/01.flac', format: '96000:24:2', album: 'Rumours', albumartist: 'Fleetwood Mac', time: '200'},
  {file: 'B/MP3/01.mp3', format: '44100:24:2', album: 'X', albumartist: 'Y'},
  {file: 'C/Wav/01.wav', format: '44100:16:2', 'last-modified': 't2', album: 'Z', albumartist: 'Q'}
];
t('results of version 1: HDCD kept, "no" probed again', function(){
  var f = path.join(dir, 'old.json');
  fs.writeFileSync(f, JSON.stringify({v: 1, n: 3, d: {'A/CD': ['A/CD/01.flac', 't', 2, 2, 0], 'B/CD': ['B/CD/01.m4a', 't', -1, 0, 0]}}));
  var s = new hp.HdcdScan({file: f});
  assert.strictEqual(s.of('A/CD'), 2);
  assert.strictEqual(s.info('B/CD'), null);
  assert.strictEqual(s.stamp(), 4);
});

t('candidates: lossless folders in CD format, their first track', function(){
  var c = hp.candidates(SONGS);
  assert.deepStrictEqual(Object.keys(c).sort(), ['A/CD', 'C/Wav']);
  assert.strictEqual(c['A/CD'].file, 'A/CD/01.flac');
});

/* fake ffmpeg: answers by file name, counts the runs */
function fakeSpawn(answers, runs) {
  return function(bin, args){
    var ch = new EventEmitter(), file = args[args.indexOf('-i') + 1];
    ch.stderr = new EventEmitter(); ch.pid = 0;
    runs.push({file: file, args: args});
    setImmediate(function(){
      var a = answers(file);
      ch.stderr.emit('data', a.err);
      ch.emit('close', a.code === undefined ? 0 : a.code);
    });
    return ch;
  };
}
var noPrio = function(bin, args){ return [bin, args]; };

ta('probe: one track per folder, results kept, unchanged folders not decoded again, changes reported', function(done){
  var runs = [], changes = 0, file = path.join(dir, 'hdcd.json');
  var answers = function(f){ return /CD\/01/.test(f) ? {err: 'Stream #0\n' + YES_PE} : {err: 'HDCD detected: no'}; };
  var opts = {root: '/m', file: file, ffmpeg: 'ffmpeg', spawn: fakeSpawn(answers, runs), prio: noPrio, lower: function(){},
              changeMs: 0, onChange: function(){ changes++; }};
  var s = new hp.HdcdScan(opts);
  s.feed(SONGS);
  setTimeout(function(){
    assert.strictEqual(runs.length, 2);
    assert.ok(runs[0].args.indexOf('hdcd') > 0 && runs[0].args.indexOf('pcm_s32le') > 0, 'the filter, 32 bit out');
    assert.strictEqual(s.of('A/CD'), 2);
    assert.strictEqual(s.of('C/Wav'), 0);
    assert.deepStrictEqual(s.info('A/CD'), {r: 2, pe: 2, gain: 0});
    assert.ok(changes >= 1);
    var st = s.stamp();
    assert.ok(st > 0);
    var copy = SONGS.map(function(x){ return Object.assign({}, x); });
    s.apply(copy);
    assert.strictEqual(copy[0].hdcd, 2);
    assert.strictEqual(copy[2].hdcd, undefined, 'the hi-res folder: not probed');
    (function again() {
      /* kept on disk: a new scan with the same songs decodes nothing */
      var runs2 = [], s2 = new hp.HdcdScan(Object.assign({}, opts, {spawn: fakeSpawn(answers, runs2)}));
      s2.feed(SONGS);
      setTimeout(function(){
        assert.strictEqual(runs2.length, 0);
        assert.strictEqual(s2.of('A/CD'), 2);
        assert.strictEqual(s2.stamp(), st);
        /* the folder gone from the library: result gone, stamp changes */
        s2.feed(SONGS.filter(function(x){ return !/^A\/CD/.test(x.file); }));
        assert.strictEqual(s2.of('A/CD'), 0);
        assert.ok(s2.stamp() > st);
        done();
      }, 50);
    })();
  }, 100);
});

ta('probe: without the hdcd filter it stops; a failed run counts as nothing', function(done){
  var runs = [], s = new hp.HdcdScan({root: '/m', file: path.join(dir, 'h2.json'), ffmpeg: 'ffmpeg', prio: noPrio, lower: function(){},
    spawn: fakeSpawn(function(){ return {err: "No such filter: 'hdcd'\nHDCD detected: no", code: 1}; }, runs)});
  s.feed(SONGS);
  setTimeout(function(){
    assert.strictEqual(runs.length, 1);
    assert.ok(s.report().missing);
    assert.strictEqual(s.info('A/CD'), null);
    done();
  }, 50);
});

t('album quality: HDCD badge for lossless CD folders, in file info and versions', function(){
  var songs = [{file: 'A/1.flac', format: '44100:16:2', hdcd: 2}, {file: 'A/2.flac', format: '44100:16:2', hdcd: 2}];
  var q = duplicates.quality(songs);
  assert.strictEqual(q.hdcd, 2);
  assert.strictEqual(q.format, 'FLAC 16/44.1 HDCD');
  assert.strictEqual(albums.fileInfo(songs, 2, 400).hdcd, 2);
  assert.strictEqual(duplicates.quality([{file: 'A/1.flac', format: '44100:16:2'}]).hdcd, undefined);
  assert.strictEqual(duplicates.quality([{file: 'A/1.mp3', format: '44100:24:2', hdcd: 1}]).hdcd, undefined, 'lossy: no');
});

vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'quality.js'), 'utf8'));
t('player: HDCD badge only in CD format; decoded: 20 bit in the tech line', function(){
  var st = {trackType: 'flac', samplerate: '44.1 kHz', bitdepth: '16 bit', service: 'mpd', fileHdcd: {r: 2, dec: true}};
  var q = classifyQuality(st);
  assert.strictEqual(q.kind, 'hdcd'); assert.strictEqual(q.label, 'HDCD');
  assert.deepStrictEqual(q.info.hdcd, {r: 2, dec: true});
  assert.ok(q.tech.indexOf('HDCD 20 bit') >= 0);
  st.fileHdcd = {r: 1};
  assert.strictEqual(classifyQuality(st).tech.indexOf('HDCD 20 bit'), -1);
  assert.strictEqual(classifyQuality({trackType: 'flac', samplerate: '96 kHz', bitdepth: '24 bit', fileHdcd: {r: 2}}).kind, 'hires');
  assert.strictEqual(classifyQuality({trackType: 'mp3', samplerate: '44.1 kHz', fileHdcd: {r: 2}}).kind, 'lossy');
});

var DEVS = [{name: 'RME', kind: 'usb'}, {name: 'Lautsprecher', kind: 'builtin'}];
var BASE = 'music_directory "/m"\n';
t('mpd.conf: twins with the filter for every sound output, kept by a scan, gone when switched off', function(){
  var c = ma.writeConf(BASE, DEVS, {hdcd: true, exclusive: true, device: 'RME'});
  assert.ok(/filter \{\n  plugin     "hdcd"\n  name       "HDCD"\n\}/.test(c));
  var b = ma.blocks(c);
  assert.deepStrictEqual(b.map(function(x){ return [x.name, ma.isTwin(x), x.hog]; }), [
    [ma.SYSTEM, false, false], ['RME', false, true], ['Lautsprecher', false, false],
    [ma.SYSTEM + ma.TWIN, true, false], ['RME' + ma.TWIN, true, true], ['Lautsprecher' + ma.TWIN, true, false]]);
  assert.ok(/name       "RME · HDCD"\n  device     "RME"\n  hog_device "yes"\n  mixer_type "software"\n  replay_gain_handler "none"\n  filters    "HDCD"\n  enabled    "no"/.test(c));
  assert.strictEqual(ma.writeConf(c, DEVS, {}), c, 'a scan keeps them (and each device its settings)');
  var off = ma.writeConf(c, DEVS, {hdcd: false});
  assert.ok(!ma.blocks(off).some(ma.isTwin) && off.indexOf('plugin     "hdcd"') < 0);
  assert.strictEqual(ma.baseName('RME' + ma.TWIN), 'RME');
  assert.strictEqual(ma.baseName(ma.twinName('Doppelt ')), 'Doppelt ');
  assert.ok(ma.linksAvfilter('/opt/local/bin/mpd:\n\t/opt/local/lib/libavfilter.12.dylib (compatibility version 12.0.0)'));
  assert.ok(!ma.linksAvfilter('\t/usr/lib/libSystem.B.dylib'));
});

/* fake MPD with outputs from the conf */
function fakeMpd(conf, enabledName) {
  var outs = ma.blocks(conf).map(function(b, i){ return {id: i, name: b.name, enabled: b.name === enabledName}; });
  var sent = [];
  function mpd(cmds, cb) {
    var lists = cmds.map(function(c){
      sent.push(c);
      var m;
      if (c === 'outputs') {
        var l = [];
        outs.forEach(function(o){ l.push('outputid: ' + o.id, 'outputname: ' + o.name, 'plugin: osx', 'outputenabled: ' + (o.enabled ? 1 : 0)); });
        return l;
      }
      if (c === 'status') return ['volume: 42', 'state: play'];
      if ((m = /^(en|dis)ableoutput (\d+)$/.exec(c))) outs[+m[2]].enabled = m[1] === 'en';
      return [];
    });
    setImmediate(function(){ cb(null, lists); });
  }
  return {mpd: mpd, outs: outs, sent: sent};
}

ta('useTwin: to the twin of the playing output and back, volume along; the settings page sees the output itself', function(done){
  var c = ma.writeConf(BASE, DEVS, {hdcd: true}), file = path.join(dir, 'mpd.conf');
  fs.writeFileSync(file, c);
  var f = fakeMpd(c, 'RME');
  var audio = new ma.MacAudio({mpd: f.mpd, confFile: file, linked: function(cb){ cb(null, 'libavfilter.12.dylib'); }});
  audio.useTwin(true, function(e, switched, twin){
    assert.ok(!e && switched && twin);
    var on = f.outs.filter(function(o){ return o.enabled; }).map(function(o){ return o.name; });
    assert.deepStrictEqual(on, ['RME' + ma.TWIN]);
    assert.deepStrictEqual(f.sent.slice(-3), ['enableoutput 4', 'disableoutput 1', 'setvol 42']);
    audio.status(function(e2, st){
      assert.ok(!e2);
      assert.deepStrictEqual(st.outputs.map(function(o){ return [o.name, o.enabled]; }), [[ma.SYSTEM, false], ['RME', true], ['Lautsprecher', false]]);
      assert.deepStrictEqual(st.hdcd, {ok: true, on: true, playing: true});
      assert.strictEqual(st.currentName, 'RME');
      audio.useTwin(true, function(e3, sw2, twin2){
        assert.ok(!sw2 && twin2, 'already there');
        /* choosing another output switches the twin off too */
        audio.select(2, function(){
          assert.deepStrictEqual(f.outs.filter(function(o){ return o.enabled; }).map(function(o){ return o.name; }), ['Lautsprecher']);
          audio.useTwin(false, function(e4, sw3, twin3){
            assert.ok(!sw3 && !twin3);
            done();
          });
        });
      });
    });
  });
});

ta('hdcdauto: an album with effect goes through the twin, others not', function(done){
  var scan = {of: function(d){ return d === 'A/CD' ? 2 : d === 'B/CD' ? 1 : 0; }};
  var song = {file: 'A/CD/01.flac'}, twinNow = false, calls = [];
  var audio = {useTwin: function(on, cb){ calls.push(on); var sw = on !== twinNow; twinNow = on; setImmediate(function(){ cb(null, sw, twinNow); }); }};
  var mpd = function(cmd, cb){ setImmediate(function(){ cb(null, cmd === 'status' ? {state: 'play', audio: '44100:16:2'} : song); }); };
  var auto = new HdcdAuto({mpd: mpd, scan: scan, audio: audio, on: function(){ return true; }});
  auto.check(function(){
    assert.deepStrictEqual(calls, [true]);
    assert.ok(auto.decoding('A/CD/01.flac') && !auto.decoding('A/CD/02.flac'));
    song = {file: 'B/CD/01.flac'};                                  /* codes without effect: plain */
    auto.check(function(){
      assert.deepStrictEqual(calls, [true, false]);
      assert.ok(!auto.decoding('B/CD/01.flac'));
      assert.ok(!auto.want('http://radio/x.mp3', ''));
      assert.ok(!auto.want('A/CD/01.flac', '96000:24:2'));
      done();
    });
  });
});
