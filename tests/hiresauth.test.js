/* Library check "Real quality" (tags/hiresauth.js) and the "hr" field of the audio analysis (tags/essentia.js).
   The hr values are what tools/essentia/analyse.py measured on generated files: real 24/96 noise, the same noise from
   44.1 kHz upsampled to 96 kHz, 16-bit content stored as 24 bit, and an MP3 (128 kbps) saved as FLAC.
   Run: node tests/hiresauth.test.js */
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
var ha = require('../tags/hiresauth.js'), essentia = require('../tags/essentia.js'), libcheck = require('../tags/libcheck.js'), n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

var REAL = {v: 1, sr: 96000, b: 24, eb: 24, cut: 0}, UP = {v: 1, sr: 96000, b: 24, eb: 24, cut: 21000};
var PAD = {v: 1, sr: 44100, b: 24, eb: 16, cut: 0}, MP3 = {v: 1, sr: 44100, b: 16, eb: 16, cut: 16250}, CD = {v: 1, sr: 44100, b: 16, eb: 16, cut: 0};
function song(file, format, extra) { var s = {file: file, format: format, title: 'T', artist: 'A', album: 'B', track: '1', time: '300'}; for (var k in extra || {}) s[k] = extra[k]; return s; }

t('verdicts from the measured values', function(){
  assert.strictEqual(ha.verdict(song('a.flac', '96000:24:2'), ha.fromLine(REAL)), null);
  assert.strictEqual(ha.verdict(song('a.flac', '96000:24:2'), ha.fromLine(UP)).why, 'upsampled');
  assert.deepStrictEqual(ha.verdict(song('a.flac', '44100:24:2'), ha.fromLine(PAD)), {why: 'padded', bits: 24, used: 16, rate: 44100});
  assert.strictEqual(ha.verdict(song('a.flac', '44100:16:2'), ha.fromLine(MP3)).why, 'lossy');
  assert.strictEqual(ha.verdict(song('a.flac', '44100:16:2'), ha.fromLine(CD)), null);
  assert.strictEqual(ha.verdict(song('a.flac', '44100:16:2'), ha.fromLine({v: 1, sr: 44100, b: 16, eb: 16, cut: 21000})), null);   /* CD master roll-off */
});

t('another version of the track, lossy files, DSD, errors: no verdict', function(){
  assert.strictEqual(ha.verdict(song('a.flac', '44100:16:2'), ha.fromLine(UP)), null);        /* analysis heard the hi-res, this is the CD */
  assert.strictEqual(ha.verdict(song('a.mp3', '44100:24:2'), ha.fromLine(MP3)), null);
  assert.strictEqual(ha.verdict(song('a.dsf', 'dsd64:2'), ha.fromLine(UP)), null);
  assert.strictEqual(ha.fromLine({v: 1, err: 'not readable'}), null);
  assert.strictEqual(ha.fromLine({v: 1, na: 1}), null);
  assert.strictEqual(ha.fromLine(undefined), null);
});

t('album: suspicious tracks in track order, counts', function(){
  var list = [song('B/02.flac', '96000:24:2', {track: '2'}), song('B/01.flac', '96000:24:2', {track: '1'}), song('B/03.flac', '96000:24:2', {track: '3'})];
  var hr = {'B/01.flac': UP, 'B/02.flac': UP, 'B/03.flac': REAL};
  var r = ha.album(list, function(s){ return ha.fromLine(hr[s.file]); });
  assert.strictEqual(r.suspect, 2); assert.strictEqual(r.checked, 3);
  assert.deepStrictEqual(r.why, {upsampled: 2});
  assert.deepStrictEqual(r.bad.map(function(f){ return f.uri; }), ['B/01.flac', 'B/02.flac']);
  assert.strictEqual(r.bad[0].format, 'FLAC 24/96');
  assert.strictEqual(ha.album(list.slice(2), function(s){ return ha.fromLine(hr[s.file]); }), null);
  assert.strictEqual(ha.album(list, function(){ return null; }), null);                      /* not analysed */
});

t('essentia.jsonl: hr kept, the version with the same format found', function(){
  var f = path.join(os.tmpdir(), 'hiresauth-test-' + process.pid + '.jsonl');
  fs.writeFileSync(f, [JSON.stringify({v: 2, p: 'x/cd.flac', ar: 'Pink Floyd', ti: 'Time', al: 'DSOTM', hr: CD}),
                       JSON.stringify({v: 2, p: 'x/hr.flac', ar: 'Pink Floyd', ti: 'Time', al: 'DSOTM', hr: UP}),
                       JSON.stringify({v: 2, p: 'x/old.flac', ar: 'Old', ti: 'Song', al: 'X'})].join('\n') + '\n');
  var st = new essentia.Store(f);
  assert.deepStrictEqual(st.hrFor('Pink Floyd', 'Time', '96000:24:2'), {b: 24, eb: 24, sr: 96000, cut: 21000});
  assert.deepStrictEqual(st.hrFor('Pink Floyd', 'Time', '44100:16:2'), {b: 16, eb: 16, sr: 44100, cut: 0});
  assert.strictEqual(st.hrFor('Pink Floyd', 'Time', '192000:24:2'), null);
  assert.strictEqual(st.hrFor('Old', 'Song', '44100:16:2'), null);                            /* analysed before the check existed */
  fs.unlinkSync(f);
});

t('library check: category hiresAuth per album', function(){
  var songs = [song('USB/A/B/01.flac', '96000:24:2', {track: '1', title: 'One'}), song('USB/A/B/02.flac', '96000:24:2', {track: '2', title: 'Two'})];
  var res = libcheck.analyze(songs, function(){ return true; }, null, {hrOf: function(s){ return s.track === '1' ? ha.fromLine(UP) : ha.fromLine(REAL); }});
  assert.strictEqual(res.hiresAuth.length, 1);
  var it = res.hiresAuth[0];
  assert.strictEqual(it.dir, 'USB/A/B'); assert.strictEqual(it.suspect, 1); assert.strictEqual(it.bad[0].name, 'One');
  assert.strictEqual(it.files.length, 2);
});

console.log(n + ' tests passed');
