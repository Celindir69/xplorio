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

t('album: lossless below CD rate, exact from the MPD format, also without analysis', function(){
  var list = [song('C/01.m4a', '16000:16:2', {track: '1'}), song('C/02.m4a', '44100:16:2', {track: '2'}), song('C/03.mp3', '16000:24:1', {track: '3'})];
  var r = ha.album(list, function(){ return null; });
  assert.deepStrictEqual(r.why, {lowrate: 1});
  assert.strictEqual(r.suspect, 1); assert.strictEqual(r.checked, 1);
  assert.strictEqual(r.bad[0].uri, 'C/01.m4a'); assert.strictEqual(r.bad[0].rate, 16000);
  assert.strictEqual(r.bad[0].format, 'ALAC 16/16');
  assert.strictEqual(ha.lowRate(song('a.flac', '22050:16:2')).why, 'lowrate');
  assert.strictEqual(ha.lowRate(song('a.flac', '44100:16:2')), null);
  assert.strictEqual(ha.lowRate(song('a.dsf', 'dsd64:2')), null);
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
  /* why none (quality panel): not in the file, only older lines, another version checked */
  assert.strictEqual(st.hrWhy('Nobody', 'Nothing'), 'track');
  assert.strictEqual(st.hrWhy('Old', 'Song'), 'old');
  assert.strictEqual(st.hrWhy('Pink Floyd', 'Time'), 'version');
  fs.unlinkSync(f);
});

t('playing track: MPD fields as mpdCommand gives them (lower case) find the analysis', function(){
  var f = path.join(os.tmpdir(), 'hiresauth-song-' + process.pid + '.jsonl');
  fs.writeFileSync(f, JSON.stringify({v: 2, p: 'x/03 From Under The Covers.m4a', ar: 'The Beautiful South', ti: 'From Under The Covers',
                                      hr: {v: 1, sr: 44100, b: 16, eb: 16, cut: 0}}) + '\n');
  var st = new essentia.Store(f);
  var song = {file: 'USB/Musik/x/03 From Under The Covers.m4a', artist: 'The Beautiful South', title: 'From Under The Covers', format: '44100:16:2'};
  var r = ha.forSong(st, song, {audio: '44100:16:2'});
  assert.strictEqual(r.sr, 44100); assert.strictEqual(r.b, 16); assert.strictEqual(r.padded, false);
  assert.strictEqual(ha.forSong(st, {file: song.file, artist: song.artist, title: song.title}, {audio: '44100:16:2'}).b, 16);   /* no format: status */
  assert.strictEqual(ha.whyForSong(st, {artist: 'Nobody', title: 'X'}), 'track');
  fs.unlinkSync(f);
});

t('essentia.jsonl: a failed quality check is told apart from an older analysis', function(){
  var f = path.join(os.tmpdir(), 'hiresauth-why-' + process.pid + '.jsonl');
  fs.writeFileSync(f, [JSON.stringify({v: 2, p: 'x/a.flac', ar: 'A', ti: 'T', hr: {v: 1, err: 'not readable'}}),
                       JSON.stringify({v: 2, p: 'x/b.flac', ar: 'B', ti: 'T', hr: {v: 1, na: 1}})].join('\n') + '\n');
  var st = new essentia.Store(f);
  assert.strictEqual(st.hrFor('A', 'T', '44100:16:2', 'x/a.flac'), null);
  assert.strictEqual(st.hrWhy('A', 'T'), 'err');
  assert.strictEqual(st.hrWhy('B', 'T'), 'old');
  fs.unlinkSync(f);
});

/* measured with analyse.py on pink noise (LAME, ffmpeg's AAC): honest encodes and a 128 kbps MP3 re-encoded */
var M320 = {v: 1, lossy: 1, sr: 44100, kbps: 320, cut: 19750}, M192 = {v: 1, lossy: 1, sr: 44100, kbps: 192, cut: 18250};
var M128 = {v: 1, lossy: 1, sr: 44100, kbps: 128, cut: 16250}, FAKE320 = {v: 1, lossy: 1, sr: 44100, kbps: 320, cut: 16250};
var FAKE256 = {v: 1, lossy: 1, sr: 44100, kbps: 240, cut: 16250}, AAC256 = {v: 1, lossy: 1, sr: 44100, kbps: 221, cut: 0};

t('lossy files: the content against the bitrate', function(){
  assert.deepStrictEqual(ha.fromLine(FAKE320), {lossy: true, sr: 44100, kbps: 320, cut: 16250});
  assert.deepStrictEqual(ha.verdict(song('a.mp3', '44100:24:2'), ha.fromLine(FAKE320)), {why: 'transcoded', kbps: 320, cut: 16250, rate: 44100});
  assert.strictEqual(ha.verdict(song('a.m4a', '44100:f:2'), ha.fromLine(FAKE256)).why, 'transcoded');
  [M320, M192, M128, AAC256].forEach(function(h){ assert.strictEqual(ha.verdict(song('a.mp3', '44100:24:2'), ha.fromLine(h)), null); });
  assert.strictEqual(ha.verdict(song('a.flac', '44100:16:2'), ha.fromLine(FAKE320)), null);   /* the analysis heard the MP3 version */
  assert.strictEqual(ha.verdict(song('a.mp3', '48000:24:2'), ha.fromLine(FAKE320)), null);    /* another rate: another file */
  assert.strictEqual(ha.transcoded(192, 16250), true); assert.strictEqual(ha.transcoded(160, 15000), false);
  assert.deepStrictEqual(ha.now(song('a.mp3', '44100:24:2'), FAKE320), {lossyFile: true, sr: 44100, kbps: 320, cut: 16250, transcoded: true});
  assert.strictEqual(ha.now(song('a.mp3', '44100:24:2'), M320).transcoded, false);
  assert.strictEqual(ha.now(song('a.flac', '44100:16:2'), M320), null);
});

t('encoder in the line: kept with hr, LAME filter in the library check', function(){
  var h = ha.fromLine(FAKE320, {v: 1, n: 'LAME 3.100.0+', s: '-b 320', lp: 20500});
  assert.deepStrictEqual(h, {lossy: true, sr: 44100, kbps: 320, cut: 16250, enc: 'LAME 3.100.0+', encs: '-b 320', lp: 20500});
  assert.deepStrictEqual(ha.verdict(song('a.mp3', '44100:24:2'), h), {why: 'transcoded', kbps: 320, cut: 16250, rate: 44100, lp: 20500});
  assert.strictEqual(ha.verdict(song('a.mp3', '44100:24:2'), ha.fromLine(M320, {v: 1, lp: 20500})), null);
  assert.deepStrictEqual(ha.fromLine(CD, {v: 1, err: 'x'}), {b: 16, eb: 16, sr: 44100, cut: 0});
});

t('essentia.jsonl: MP3 and FLAC of the same track, each finds its own', function(){
  var f = path.join(os.tmpdir(), 'hiresauth-test2-' + process.pid + '.jsonl');
  fs.writeFileSync(f, [JSON.stringify({v: 2, p: 'x/a.mp3', ar: 'A', ti: 'T', al: 'B', hr: FAKE320}),
                       JSON.stringify({v: 2, p: 'x/a.flac', ar: 'A', ti: 'T', al: 'B', hr: {v: 1, sr: 44100, b: 24, eb: 24, cut: 0}})].join('\n') + '\n');
  var st = new essentia.Store(f);
  assert.strictEqual(st.hrFor('A', 'T', '44100:24:2', 'y/a.mp3').kbps, 320);
  assert.strictEqual(st.hrFor('A', 'T', '44100:24:2', 'y/a.flac').b, 24);
  assert.strictEqual(st.hrFor('A', 'T', '44100:f:2', 'y/a.m4a').lossy, true);                 /* AAC */
  assert.strictEqual(st.hrFor('A', 'T', '44100:24:2', 'y/a.m4a').b, 24);                      /* ALAC */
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
