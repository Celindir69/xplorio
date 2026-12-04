/* Signal path: facts from MPD and mpd.conf (tags/signalpath.js) and the verdict in the browser (web/js/signalpath.js).
   Run: node tests/signalpath.test.js */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
var sp = require('../tags/signalpath.js'), n = 0;
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/quality.js', 'utf8'));
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/signalpath.js', 'utf8'));
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

/* Volumio 2 style */
var VOLUMIO = '# Volumio MPD Configuration\nmusic_directory "/var/lib/mpd/music"\n#audio_output_format "192000:24:2"\n' +
  'resampler {\n  plugin "soxr"\n  quality "very high"\n}\n' +
  'audio_output {\n\t\ttype\t\t"alsa"\n\t\tname\t\t"alsa"\n\t\tdevice\t\t"hw:1,0"\n\t\tmixer_type\t"none"\n\t\tdop\t\t\t"yes"\n\t\t}\n' +
  'audio_output {\n  type "httpd"\n  name "Mobile"\n  port "8000"\n}\n';
/* Mac, macaudio.js style */
var MAC = 'audio_output {\n  type       "osx"\n  name       "Systemausgabe"\n  mixer_type "software"\n}\n' +
  'audio_output {\n  type       "osx"\n  name       "FiiO K11"\n  device     "FiiO K11"\n  hog_device "yes"\n  dop        "yes"\n  mixer_type "none"\n}\n';
var OUTS = ['outputid: 0', 'outputname: alsa', 'plugin: alsa', 'outputenabled: 1', 'outputid: 1', 'outputname: Mobile', 'plugin: httpd', 'outputenabled: 1'];
var MAC_OUTS = ['outputid: 0', 'outputname: Systemausgabe', 'outputenabled: 0', 'outputid: 1', 'outputname: FiiO K11', 'outputenabled: 1'];
function facts(o) {
  o = o || {};
  return sp.facts({state: 'play', audio: o.audio || '96000:24:2', volume: o.volume === undefined ? '100' : o.volume, xfade: o.xfade || '0', error: o.error},
                  {file: o.file || 'USB/A/01.flac'}, sp.parseOutputs(o.outs || OUTS), sp.parseConf(o.conf || VOLUMIO),
                  o.rgMode || 'off', o.gain || null, o.norm === undefined ? false : o.norm, o.hw);
}
function keys(j) { return j.steps.map(function(x){ return x.s + ':' + x.k; }); }

t('mpd.conf: outputs, global settings, comments and blocks', function(){
  var c = sp.parseConf(VOLUMIO);
  assert.deepStrictEqual(c.outputs.map(function(o){ return [o.type, o.name, o.device, o.mixer, o.dop]; }),
    [['alsa', 'alsa', 'hw:1,0', 'none', true], ['httpd', 'Mobile', '', '', false]]);
  assert.strictEqual(c.global.audio_output_format, undefined);          /* commented out */
  assert.strictEqual(c.global.music_directory, '/var/lib/mpd/music');
  assert.strictEqual(c.global.plugin, undefined);                       /* resampler block is not global */
});

t('facts: only enabled sound outputs, mixer default hardware', function(){
  var f = facts();
  assert.deepStrictEqual(f.outputs.map(function(o){ return o.name; }), ['alsa']);
  var g = facts({conf: VOLUMIO.replace('\t\tmixer_type\t"none"\n', '')});
  assert.strictEqual(g.outputs[0].mixer, 'hardware');
});

t('Volumio: hw device, fixed volume, no ReplayGain -> bit-perfect', function(){
  var j = spJudge(facts());
  assert.strictEqual(j.verdict, 'bitperfect');
  assert.deepStrictEqual(keys(j), ['info:sp.source', 'ok:sp.rgOff', 'ok:sp.noResample', 'ok:sp.fixedVol', 'ok:sp.alsaHw']);
  assert.strictEqual(j.steps[0].v.what, 'FLAC · 96 kHz · 24 bit');
});

t('ReplayGain with a gain changes the samples, 0 dB does not', function(){
  assert.strictEqual(spJudge(facts({rgMode: 'album', gain: {mode: 'album', db: -6.2}})).verdict, 'altered');
  assert.strictEqual(spJudge(facts({rgMode: 'album', gain: {mode: 'album', db: -6.2}})).steps[1].v.db, '−6.2 dB');
  assert.strictEqual(spJudge(facts({rgMode: 'album', gain: {mode: 'album', db: 0}})).verdict, 'bitperfect');
  assert.strictEqual(spJudge(facts({rgMode: 'track'})).verdict, 'bitperfect');            /* file without tags, no missing preamp */
  var m = spJudge(facts({rgMode: 'track', conf: 'replaygain_missing_preamp "-3"\n' + VOLUMIO}));
  assert.strictEqual(m.verdict, 'altered');
});

t('software volume: 100 % unchanged, less changes the samples', function(){
  var conf = VOLUMIO.replace('"none"', '"software"');
  assert.strictEqual(spJudge(facts({conf: conf})).verdict, 'bitperfect');
  var j = spJudge(facts({conf: conf, volume: '70'}));
  assert.strictEqual(j.verdict, 'altered');
  assert.ok(keys(j).indexOf('bad:sp.softVol') >= 0);
});

t('resampling and word length from audio_output_format', function(){
  var j = spJudge(facts({conf: 'audio_output_format "192000:24:2"\n' + VOLUMIO}));
  assert.strictEqual(j.verdict, 'altered');
  assert.deepStrictEqual(j.steps.filter(function(x){ return x.k === 'sp.resample'; })[0].v, {from: '96 kHz', to: '192 kHz'});
  var pad = spJudge(facts({audio: '44100:16:2', conf: 'audio_output_format "44100:24:2"\n' + VOLUMIO}));
  assert.strictEqual(pad.verdict, 'bitperfect');
  assert.ok(keys(pad).indexOf('ok:sp.pad') >= 0);
  assert.strictEqual(spJudge(facts({conf: 'audio_output_format "*:16:*"\n' + VOLUMIO})).verdict, 'altered');   /* 24 -> 16 */
  assert.strictEqual(spJudge(facts({conf: 'audio_output_format "96000:*:*"\n' + VOLUMIO})).verdict, 'bitperfect');
});

t('DSD: DoP unchanged, without DoP converted to PCM', function(){
  var j = spJudge(facts({audio: 'dsd64:2', file: 'USB/A/01.dsf'}));
  assert.strictEqual(j.verdict, 'bitperfect');
  assert.strictEqual(j.steps[0].v.what, 'DSF · DSD64');
  assert.ok(keys(j).indexOf('ok:sp.dop') >= 0);
  assert.strictEqual(spJudge(facts({audio: 'dsd64:2', file: 'USB/A/01.dsf', conf: VOLUMIO.replace('\t\tdop\t\t\t"yes"\n', '')})).verdict, 'altered');
});

t('lossy file: decoded unchanged, no bit depth in the line', function(){
  var j = spJudge(facts({audio: '44100:24:2', file: 'USB/A/01.mp3'}));
  assert.strictEqual(j.steps[0].k, 'sp.sourceLossy');
  assert.strictEqual(j.steps[0].v.what, 'MP3 · 44.1 kHz');
});

t('m4a: ALAC (whole bits) is lossless, AAC (float) lossy', function(){
  var alac = spJudge(facts({audio: '48000:32:2', file: 'USB/A/01.m4a'}));
  assert.strictEqual(alac.steps[0].k, 'sp.source');
  assert.strictEqual(alac.steps[0].v.what, 'M4A · 48 kHz · 32 bit');
  assert.strictEqual(spJudge(facts({audio: '44100:f:2', file: 'USB/A/01.m4a'})).steps[0].k, 'sp.sourceLossy');
});

t('plughw or a sound server: not checkable', function(){
  assert.strictEqual(spJudge(facts({conf: VOLUMIO.replace('hw:1,0', 'plughw:1,0')})).verdict, 'open');
  assert.strictEqual(spJudge(facts({conf: VOLUMIO.replace('hw:1,0', 'volumio')})).verdict, 'open');
});

t('Mac: exclusive device bit-perfect, system output and shared device not checkable', function(){
  var f = facts({conf: MAC, outs: MAC_OUTS});
  assert.strictEqual(spJudge(f).verdict, 'bitperfect');
  assert.ok(keys(spJudge(f)).indexOf('ok:sp.macHog') >= 0);
  assert.strictEqual(spJudge(facts({conf: MAC.replace('  hog_device "yes"\n', ''), outs: MAC_OUTS})).verdict, 'open');
  var sys = facts({conf: MAC, outs: ['outputid: 0', 'outputname: Systemausgabe', 'outputenabled: 1', 'outputid: 1', 'outputname: FiiO K11', 'outputenabled: 0']});
  assert.strictEqual(spJudge(sys).verdict, 'open');
});

t('5.1: channels named in the source line, a fixed stereo output format mixes them down', function(){
  var j = spJudge(facts({audio: '48000:24:6', conf: MAC, outs: MAC_OUTS}));
  assert.strictEqual(j.steps[0].v.what, 'FLAC · 48 kHz · 24 bit · 5.1');
  assert.strictEqual(j.verdict, 'bitperfect');
  var d = spJudge(facts({audio: '48000:24:6', conf: VOLUMIO.replace('#audio_output_format "192000:24:2"', 'audio_output_format "48000:24:2"')}));
  assert.ok(keys(d).indexOf('bad:sp.channels') >= 0, keys(d).join(' '));
  assert.deepStrictEqual(d.steps.filter(function(x){ return x.k === 'sp.channels'; })[0].v, {from: '5.1', to: '2.0'});
  assert.strictEqual(spJudge(facts()).steps[0].v.what, 'FLAC · 96 kHz · 24 bit');   /* stereo: not named */
});

t('normalization, crossfade, nothing playing', function(){
  assert.strictEqual(spJudge(facts({norm: true})).verdict, 'altered');
  var x = spJudge(facts({xfade: '5'}));
  assert.strictEqual(x.verdict, 'bitperfect');
  assert.strictEqual(x.steps[x.steps.length - 1].k, 'sp.xfade');
  assert.strictEqual(spJudge(sp.facts({state: 'stop'}, {}, [], null, 'off', null, false)), null);
  assert.strictEqual(spJudge(facts({outs: ['outputid: 0', 'outputname: alsa', 'plugin: alsa', 'outputenabled: 0']})), null);   /* only listening on a phone */
});

t('Linux, Volumio: hw_params of the open streams from /proc/asound', function(){
  var os = require('os'), path = require('path');
  var d = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-asound-'));
  function w(rel, text) { var f = path.join(d, rel); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, text); }
  w('card0/id', 'Headphones\n'); w('card0/pcm0p/sub0/hw_params', 'closed\n');
  w('card1/id', 'K11\n'); w('card1/pcm0p/sub0/hw_params', 'access: RW_INTERLEAVED\nformat: S32_LE\nsubformat: STD\nchannels: 2\nrate: 96000 (96000/1)\nperiod_size: 1024\n');
  assert.deepStrictEqual(sp.hwStreams(d), [{format: 'S32_LE', rate: 96000, channels: 2, card: 1, id: 'K11', dev: 0}]);
  assert.strictEqual(sp.hwStreams(path.join(d, 'nicht-da')), null);
  assert.strictEqual(sp.parseHwParams('closed\n'), null);
});

t('card values: Volumio\'s "volumio" device checked at the card; resampling and lost bits found there', function(){
  var VOL3 = VOLUMIO.replace('hw:1,0', 'volumio');
  var hw = [{format: 'S32_LE', rate: 96000, channels: 2, card: 1, id: 'K11', dev: 0}];
  var j = spJudge(facts({conf: VOL3, hw: hw}));
  assert.strictEqual(j.verdict, 'bitperfect', keys(j).join(' '));
  assert.ok(keys(j).indexOf('ok:sp.hwOk') >= 0 && keys(j).indexOf('ok:sp.alsaVia') >= 0);
  var r = spJudge(facts({conf: VOL3, hw: [{format: 'S32_LE', rate: 48000, channels: 2, card: 1, id: 'K11', dev: 0}]}));
  assert.strictEqual(r.verdict, 'altered');
  assert.deepStrictEqual(r.steps.filter(function(x){ return x.k === 'sp.hwResample'; })[0].v, {from: '96 kHz', to: '48 kHz', card: 'K11'});
  assert.ok(keys(r).indexOf('open:sp.alsaPlug') >= 0);
  assert.ok(keys(spJudge(facts({conf: VOL3, hw: [{format: 'S16_LE', rate: 96000, channels: 2, card: 1, id: 'K11', dev: 0}]}))).indexOf('bad:sp.hwTruncate') >= 0);
  /* hw:1,0 names the card: another card's stream does not count */
  var other = spJudge(facts({hw: [{format: 'S16_LE', rate: 48000, channels: 2, card: 0, id: 'HDMI', dev: 0}]}));
  assert.strictEqual(other.verdict, 'bitperfect');
  /* several streams and no card named: unknown, stays open */
  assert.strictEqual(spJudge(facts({conf: VOL3, hw: hw.concat([{format: 'S16_LE', rate: 48000, card: 0, id: 'HDMI', dev: 0}])})).verdict, 'open');
  /* DSD native at the card */
  assert.ok(keys(spJudge(facts({audio: 'dsd64:2', file: 'USB/A/01.dsf', hw: [{format: 'DSD_U32_BE', rate: 88200, card: 1, id: 'K11', dev: 0}]}))).indexOf('ok:sp.hwDsd') >= 0);
});

t('card busy (PipeWire holds it) and the buffer hint for hi-res', function(){
  var b = spJudge(facts({error: 'Failed to open "alsa" (alsa); Failed to open ALSA device "hw:1,0": Device or resource busy'}));
  assert.strictEqual(b.verdict, 'altered');
  assert.ok(keys(b).indexOf('bad:sp.devBusy') >= 0);
  var hi = spJudge(facts({audio: '192000:24:2'}));
  assert.strictEqual(hi.verdict, 'bitperfect');
  assert.deepStrictEqual(hi.steps.filter(function(x){ return x.k === 'sp.buffer'; })[0].v, {s: '2.7'});
  assert.ok(keys(spJudge(facts({audio: '192000:24:2', conf: 'audio_buffer_size "16384"\n' + VOLUMIO}))).indexOf('info:sp.buffer') < 0);
  assert.ok(keys(spJudge(facts())).indexOf('info:sp.buffer') < 0);            /* 96 kHz: 5.5 s */
});

t('collect: MPD and file together', function(){
  var got = null;
  sp.collect({
    fields: function(cmd, cb){ cb(null, cmd === 'status' ? {state: 'play', audio: '44100:16:2', volume: '-1', xfade: '0'} : {file: 'USB/A/01.flac'}); },
    lines: function(cmds, cb){ cb(null, OUTS); },
    confText: function(){ return VOLUMIO; },
    normalization: function(){ return false; },
    gain: function(cb){ cb({ok: true, mode: 'album', gain: {mode: 'album', db: -3}}); }
  }, function(o){ got = o; });
  assert.strictEqual(got.ok, true);
  assert.strictEqual(got.path.file, 'USB/A/01.flac');
  assert.strictEqual(got.path.rgMode, 'album');
  assert.strictEqual(spJudge(got.path).verdict, 'altered');
});

console.log(n + ' tests passed');

t('Windows: WASAPI exclusive bit-perfect, shared not checkable', function(){
  var WIN = 'audio_output {\n  type            "wasapi"\n  name            "Windows"\n  exclusive       "yes"\n  enumerate       "yes"\n  mixer_type      "software"\n}\n';
  var outs = ['outputid: 0', 'outputname: Windows', 'plugin: wasapi', 'outputenabled: 1'];
  var f = facts({conf: WIN, outs: outs, audio: '44100:16:2'});
  assert.strictEqual(spJudge(f).verdict, 'bitperfect');
  assert.ok(keys(spJudge(f)).indexOf('ok:sp.winExcl') >= 0);
  var sh = spJudge(facts({conf: WIN.replace('"yes"\n  enumerate', '"no"\n  enumerate'), outs: outs, audio: '44100:16:2'}));
  assert.strictEqual(sh.verdict, 'open');
  assert.ok(keys(sh).indexOf('open:sp.winShared') >= 0);
});

