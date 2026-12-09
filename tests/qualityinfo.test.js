/* Quality panel in the player (web/js/qualityinfo.js) and the analysis of the playing file (tags/hiresauth.js now).
   Run: node tests/qualityinfo.test.js */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var ha = require('../tags/hiresauth.js'), n = 0;
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/quality.js', 'utf8'));
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/qualityinfo.js', 'utf8'));
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function keys(j) { return j.steps.map(function(x){ return x.s + ':' + x.k; }); }

var REAL = {v: 1, sr: 96000, b: 24, eb: 24, cut: 0}, UP = {v: 1, sr: 96000, b: 24, eb: 24, cut: 21000};
var PAD = {v: 1, sr: 44100, b: 24, eb: 16, cut: 0}, MP3 = {v: 1, sr: 44100, b: 16, eb: 16, cut: 16250};
var CD = {v: 1, sr: 44100, b: 16, eb: 16, cut: 21000}, HI20 = {v: 1, sr: 96000, b: 24, eb: 20, cut: 34000};

t('now: the playing file against the analysis', function(){
  assert.deepStrictEqual(ha.now({file: 'a.flac', format: '96000:24:2'}, REAL),
    {sr: 96000, b: 24, eb: 24, cut: 0, padded: false, upsampled: false, lossy: false});
  assert.strictEqual(ha.now({file: 'a.flac', format: '96000:24:2'}, UP).upsampled, true);
  assert.strictEqual(ha.now({file: 'a.flac', format: '44100:24:2'}, PAD).padded, true);
  assert.strictEqual(ha.now({file: 'a.flac', format: '44100:16:2'}, MP3).lossy, true);
  assert.strictEqual(ha.now({file: 'a.flac', format: '44100:16:2'}, CD).lossy, false);
  assert.strictEqual(ha.now({file: 'a.flac', format: '44100:16:2'}, REAL), null);            /* another version */
  assert.strictEqual(ha.now({file: 'a.mp3', format: '44100:24:2'}, MP3), null);              /* lossy file */
  assert.strictEqual(ha.now({file: 'a.dsf', format: 'dsd64:2'}, REAL), null);
  assert.deepStrictEqual(ha.now({file: 'a.flac', format: '44100:16:2'}, {v: 1, err: 'not readable'}), {err: 1});
  assert.strictEqual(ha.now({file: 'a.m4a', format: '44100:f:2'}, {v: 1, na: 1}), null);
  assert.strictEqual(ha.now({file: 'a.flac', format: '44100:16:2'}, null), null);
});

function hires() { return classifyQuality({trackType: 'flac', samplerate: '96 kHz', bitdepth: '24 bit', channels: 2}); }
function cd() { return classifyQuality({trackType: 'flac', samplerate: '44.1 kHz', bitdepth: '16 bit', channels: 2}); }
function now(fmt, raw) { return ha.now({file: 'a.flac', format: fmt}, raw); }

t('hi-res confirmed by the analysis', function(){
  var j = qiJudge(hires(), now('96000:24:2', REAL));
  assert.deepStrictEqual(keys(j), ['info:qi.what.hires', 'info:qi.fileHead', 'ok:qi.bitsAll', 'ok:qi.noCut']);
  assert.strictEqual(j.sum, 'qi.sum.ok');
  assert.deepStrictEqual(j.steps[1].rows.map(function(r){ return [r.k, r.t, r.v]; }), [
    ['qi.row.ch', 'qi.ch.stereo', {n: '2.0'}], ['qi.row.rate', 'qi.khz', {v: '96'}], ['qi.row.bits', 'qi.bits', {n: 24}],
    ['qi.row.codec', 'qi.plain', {v: 'FLAC'}]]);
  j = qiJudge(hires(), now('96000:24:2', HI20));
  assert.deepStrictEqual(keys(j).slice(2), ['ok:qi.bitsUsed', 'ok:qi.cutHires']);
});

t('hi-res only on the label: upsampled, padded', function(){
  var j = qiJudge(hires(), now('96000:24:2', UP));
  assert.deepStrictEqual(keys(j).slice(2), ['ok:qi.bitsAll', 'bad:qi.upsampled']);
  assert.deepStrictEqual(j.steps[3].v, {rate: '96', cut: '21', nyq: '48'});
  assert.strictEqual(j.sum, 'qi.sum.bad');
  var pad = classifyQuality({trackType: 'flac', samplerate: '44.1 kHz', bitdepth: '24 bit', channels: 2});
  j = qiJudge(pad, now('44100:24:2', PAD));
  assert.deepStrictEqual(keys(j).slice(2), ['bad:qi.padded', 'ok:qi.noCut']);
  assert.deepStrictEqual(j.steps[2].v, {b: 24, eb: 16});
});

t('CD quality: from MP3, or a normal master', function(){
  var j = qiJudge(cd(), now('44100:16:2', MP3));
  assert.deepStrictEqual(keys(j).slice(2), ['bad:qi.lossy']);
  assert.strictEqual(j.steps[2].v.cut, '16.25');
  j = qiJudge(cd(), now('44100:16:2', CD));
  assert.deepStrictEqual(keys(j).slice(2), ['ok:qi.cutCd']);
  assert.strictEqual(j.sum, 'qi.sum.ok');
});

t('not analysed, unreadable, not a local file', function(){
  assert.deepStrictEqual(keys(qiJudge(cd(), null)).slice(2), ['open:qi.none']);
  assert.strictEqual(qiJudge(cd(), null).sum, 'qi.sum.none');
  assert.deepStrictEqual(keys(qiJudge(cd(), {err: 1})).slice(2), ['open:qi.err']);
  /* why there is no result (tag service hrWhy) */
  assert.deepStrictEqual(keys(qiJudge(cd(), null, 'old')).slice(2), ['open:qi.old']);
  assert.strictEqual(qiJudge(cd(), null, 'old').sum, 'qi.sum.old');
  assert.deepStrictEqual(keys(qiJudge(cd(), null, 'track')).slice(2), ['open:qi.notIn']);
  assert.deepStrictEqual(keys(qiJudge(cd(), null, 'err')).slice(2), ['open:qi.err']);
  assert.deepStrictEqual(keys(qiJudge(cd(), null, 'version')).slice(2), ['open:qi.otherVersion']);
  assert.strictEqual(qiJudge(cd(), null, 'version').sum, 'qi.sum.none');
  var j = qiJudge(cd(), undefined);
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossless', 'info:qi.fileHead']);
  assert.strictEqual(j.sum, '');
});

t('lossy: does the content fit the bitrate?', function(){
  var mp3 = classifyQuality({trackType: 'mp3', samplerate: '44.1 kHz', bitdepth: '24 bit', bitrate: '320 kbps', channels: 2});
  assert.deepStrictEqual(qiRows(mp3).map(function(r){ return r.k + '=' + JSON.stringify(r.v); }),
    ['qi.row.ch={"n":"2.0"}', 'qi.row.rate={"v":"44.1"}', 'qi.row.codec={"v":"MP3"}', 'qi.row.kbps={"n":320}']);   /* no bit depth for MP3 */
  var vbr = classifyQuality({trackType: 'mp3', samplerate: '44.1 kHz', fileKbps: {kbps: 245, vbr: true}});
  assert.strictEqual(qiRows(vbr).pop().t, 'qi.kbpsVbr');
  var dsd = qiRows(classifyQuality({trackType: 'dsf', samplerate: '2.82 MHz', channels: 6}));
  assert.deepStrictEqual(dsd.map(function(r){ return r.t + '=' + JSON.stringify(r.v); }), ['qi.ch.surround={"n":"5.1"}', 'qi.mhz={"v":"2.82"}', 'qi.bits={"n":1}', 'qi.plain={"v":"DSF"}']);
  var fake = ha.now({file: 'a.mp3', format: '44100:24:2'}, {v: 1, lossy: 1, sr: 44100, kbps: 320, cut: 16250});
  var j = qiJudge(mp3, fake);
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossy', 'info:qi.fileHead', 'bad:qi.transcoded']);
  assert.deepStrictEqual(j.steps[2].v, {cut: '16.25', kbps: 320, lp: ''});
  assert.strictEqual(j.sum, 'qi.sum.badLossy');
  j = qiJudge(mp3, ha.now({file: 'a.mp3', format: '44100:24:2'}, {v: 1, lossy: 1, sr: 44100, kbps: 320, cut: 19750}));
  assert.deepStrictEqual(keys(j).slice(2), ['ok:qi.cutLossy']);
  assert.strictEqual(j.sum, 'qi.sum.okLossy');
  assert.deepStrictEqual(keys(qiJudge(mp3, null)).slice(2), ['open:qi.none']);
  assert.deepStrictEqual(keys(qiJudge(mp3, undefined)), ['info:qi.what.lossy', 'info:qi.fileHead']);
  assert.deepStrictEqual(keys(qiJudge(cd(), fake)).slice(2), ['open:qi.none']);              /* MP3 analysis, FLAC playing */
});

/* LAME 3.100 on pink noise: -b 320 (filter 20.5 kHz, music to 19.75), the same from a decoded 128 kbps MP3 (16.25), -V 0 */
var EN320 = {v: 1, n: 'LAME 3.100.0+', s: '-b 320', lp: 20500}, ENV0 = {v: 1, n: 'LAME 3.100.0+', s: '-V 0', lp: 22100};
function lame(cut, kbps, en) { return ha.now({file: 'a.mp3', format: '44100:24:2'}, ha.fromLine({v: 1, lossy: 1, sr: 44100, kbps: kbps, cut: cut}, en)); }

t('encoder from the file: shown, and LAME\'s own filter judges the cut-off', function(){
  var mp3 = classifyQuality({trackType: 'mp3', samplerate: '44.1 kHz', bitdepth: '24 bit', bitrate: '320 kbps'});
  var j = qiJudge(mp3, lame(19750, 320, EN320));
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossy', 'info:qi.fileHead', 'ok:qi.cutLossyLp']);
  assert.deepStrictEqual(j.steps[1].rows.pop(), {k: 'qi.row.enc', t: 'qi.encSet', v: {v: 'LAME 3.100.0+', set: '-b 320'}});
  assert.deepStrictEqual(j.steps[2].v, {cut: '19.75', kbps: 320, lp: '20.5'});
  j = qiJudge(mp3, lame(16250, 320, EN320));
  assert.deepStrictEqual(keys(j).slice(2), ['bad:qi.transcodedLp']);
  assert.strictEqual(j.sum, 'qi.sum.badLossyLp');
  /* with the filter known, a low bitrate is judged too: 128 kbps set to 17 kHz, music to 16.25 = fine; to 13 = re-encoded */
  assert.strictEqual(lame(16250, 128, {v: 1, n: 'LAME 3.100.0+', s: '-b 128', lp: 17000}).transcoded, false);
  assert.strictEqual(lame(13000, 128, {v: 1, n: 'LAME 3.100.0+', s: '-b 128', lp: 17000}).transcoded, true);
  /* -V 0 writes 22.1 kHz (no filter at 44.1 kHz): back to the bitrate table */
  assert.strictEqual(lame(0, 153, ENV0).transcoded, false); assert.strictEqual(lame(0, 153, ENV0).lp, undefined);
  /* ffmpeg's name, a FLAC's vendor */
  j = qiJudge(mp3, lame(19750, 320, {v: 1, n: 'Lavf60.16.100'}));
  assert.deepStrictEqual(j.steps[1].rows.pop().v, {v: 'ffmpeg (Lavf60.16.100)', set: ''});
  j = qiJudge(cd(), ha.now({file: 'a.flac', format: '44100:16:2'}, ha.fromLine({v: 1, sr: 44100, b: 16, eb: 16, cut: 0}, {v: 1, n: 'reference libFLAC 1.3.2 20170101'})));
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossless', 'info:qi.fileHead', 'ok:qi.noCut']);
  assert.strictEqual(j.steps[1].rows.pop().v.v, 'reference libFLAC 1.3.2 20170101');
});

t('lossless below CD rate: 16 kHz ALAC (exact, from the header)', function(){
  var low = classifyQuality({trackType: 'm4a', samplerate: '16 kHz', bitdepth: '16 bit', channels: 2, fileCodec: {codec: 'alac', bits: 16}});
  assert.strictEqual(low.kind, 'lossless');
  var j = qiJudge(low, now('16000:16:2', {v: 1, sr: 16000, b: 16, eb: 16, cut: 0}));
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossless', 'info:qi.fileHead', 'bad:qi.lowRate']);   /* no "no steep filter" */
  assert.deepStrictEqual(j.steps[2].v, {rate: '16', nyq: '8'});
  assert.strictEqual(j.sum, 'qi.sum.lowRate');
  j = qiJudge(low, undefined);                                     /* without analysis: still said */
  assert.deepStrictEqual(keys(j), ['info:qi.what.lossless', 'info:qi.fileHead', 'bad:qi.lowRate']);
  assert.strictEqual(j.sum, 'qi.sum.lowRate');
  j = qiJudge(low, null, 'track');                                 /* not analysed: that summary stays */
  assert.strictEqual(j.sum, 'qi.sum.none');
  assert.strictEqual(qiJudge(cd(), now('44100:16:2', CD)).steps.some(function(x){ return x.k === 'qi.lowRate'; }), false);
});

t('lossy, DSD, radio, stream: explanation only', function(){
  var dsd = classifyQuality({trackType: 'dsf', samplerate: '2.82 MHz', bitdepth: '1 bit'});
  var j = qiJudge(dsd, null);
  assert.deepStrictEqual(keys(j), ['info:qi.what.dsd', 'info:qi.fileHead']);
  assert.strictEqual(j.steps[0].v.label, 'DSD64');
  assert.deepStrictEqual(keys(qiJudge(classifyQuality({trackType: 'webradio', bitrate: '128 kbps'}), undefined)), ['info:qi.what.radio', 'info:qi.radioHead']);
  assert.deepStrictEqual(keys(qiJudge({kind: 'stream', label: 'Stream', tech: ['MP3', '320 kbps']}, undefined)), ['info:qi.what.stream', 'info:qi.stream']);
  assert.strictEqual(qiJudge({kind: '', label: '', tech: []}, null), null);
});

console.log(n + ' checks');
