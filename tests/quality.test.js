/* Tests classifyQuality. The first six cases are real getState answers from the MX-Stream (trimmed to
   the relevant fields), those marked "[assumed]" are not measured.
   Run: node tests/quality.test.js */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/quality.js', 'utf8'));

var cases = [
  ['MP3 (MPD reports 24 bit)', {trackType:'mp3', samplerate:'44.1 kHz', bitdepth:'24 bit', service:'mpd'},
    'lossy', 'Lossy', ['44.1 kHz', 'MP3']],
  ['M4A CD-Rip', {trackType:'m4a', samplerate:'44.1 kHz', bitdepth:'16 bit', service:'mpd'},
    'lossless', 'Lossless', ['44.1 kHz', '16 bit', 'M4A']],
  ['M4A Hi-Res 96 kHz', {trackType:'m4a', samplerate:'96 kHz', bitdepth:'32 bit', service:'mpd'},
    'hires', 'Hi-Res', ['96 kHz', 'M4A']],
  /* AAC 16 bit at 256 kbps, decoded by MPD to 32 bit float: the MPD depth alone must not make it Hi-Res */
  ['M4A without probe result, MPD reports 32 bit', {trackType:'m4a', samplerate:'44.1 kHz', bitdepth:'32 bit', channels:2, service:'mpd', fileCodec:false},
    'lossless', 'Lossless', ['2.0', '44.1 kHz', 'M4A']],
  ['M4A without probe result, Volumio reports 24 bit', {trackType:'m4a', samplerate:'44.1 kHz', bitdepth:'24 bit', service:'mpd'},
    'lossless', 'Lossless', ['44.1 kHz', 'M4A']],
  ['DSF (SACD rip)', {trackType:'dsf', samplerate:'2.82 MHz', bitdepth:'1 bit', service:'mpd'},
    'dsd', 'DSD64', ['2.82 MHz', '1 bit', 'DSF']],
  ['web radio 192 kbps', {trackType:'webradio', samplerate:'', bitdepth:'', bitrate:'192 Kbps', service:'webradio'},
    'radio', 'Radio', ['192 kbps']],
  ['Tidal 16/44.1, 571 kbps', {trackType:'tidal', samplerate:'44.1 kHz', bitdepth:'16 bit', bitrate:'571 Kbps', service:'tidal'},
    'lossless', 'Lossless', ['44.1 kHz', '16 bit', 'TIDAL']],
  ['[assumed] Tidal Hi-Res 24/96', {trackType:'tidal', samplerate:'96 kHz', bitdepth:'24 bit', bitrate:'2900 Kbps', service:'tidal'},
    'hires', 'Hi-Res', ['96 kHz', '24 bit', 'TIDAL']],
  ['[assumed] Tidal AAC 320 kbps', {trackType:'tidal', samplerate:'44.1 kHz', bitdepth:'16 bit', bitrate:'320 Kbps', service:'tidal'},
    'lossy', 'Lossy', ['44.1 kHz', 'TIDAL', '320 kbps']],
  ['[assumed] FLAC 24/192', {trackType:'flac', samplerate:'192 kHz', bitdepth:'24 bit', service:'mpd'},
    'hires', 'Hi-Res', ['192 kHz', '24 bit', 'FLAC']],
  ['[assumed] FLAC 16/48', {trackType:'flac', samplerate:'48 kHz', bitdepth:'16 bit', service:'mpd'},
    'lossless', 'Lossless', ['48 kHz', '16 bit', 'FLAC']],
  ['[assumed] DSD128 (.dff)', {trackType:'dff', samplerate:'5.64 MHz', bitdepth:'1 bit', service:'mpd'},
    'dsd', 'DSD128', ['5.64 MHz', '1 bit', 'DFF']],
  ['[assumed] Spotify', {trackType:'spotify', samplerate:'44.1 kHz', bitdepth:'16 bit', bitrate:'320 Kbps', service:'spotify'},
    'lossy', 'Lossy', ['44.1 kHz', 'SPOTIFY', '320 kbps']],
  ['[assumed] unknown type', {trackType:'xyz', samplerate:'44.1 kHz', bitdepth:'16 bit', service:'mpd'},
    '', '', ['44.1 kHz', '16 bit', 'XYZ']],
  ['[assumed] MQA (FLAC 24/44.1, original 192 kHz)', {trackType:'flac', samplerate:'44.1 kHz', bitdepth:'24 bit', service:'mpd', fileMqa:{orig:192000}},
    'mqa', 'MQA', ['44.1 kHz', '24 bit', 'FLAC', 'Original 192 kHz']],
  ['[assumed] MQA without original rate', {trackType:'flac', samplerate:'48 kHz', bitdepth:'24 bit', service:'mpd', fileMqa:{orig:null}},
    'mqa', 'MQA', ['48 kHz', '24 bit', 'FLAC']],
  ['[assumed] MP3 with bitrate from the file (CBR)', {trackType:'mp3', samplerate:'44.1 kHz', bitdepth:'24 bit', service:'mpd', fileKbps:{kbps:320, vbr:false}},
    'lossy', 'Lossy', ['44.1 kHz', 'MP3', '320 kbps']],
  ['[assumed] MP3 VBR: average from the file wins over MPD\'s bitrate of the moment', {trackType:'mp3', samplerate:'44.1 kHz', bitdepth:'24 bit', bitrate:'287 Kbps', service:'mpd', fileKbps:{kbps:245, vbr:true}},
    'lossy', 'Lossy', ['44.1 kHz', 'MP3', 'VBR 245 kbps']],
  ['[assumed] MP3 in MPD mode, file not readable: MPD\'s bitrate', {trackType:'mp3', samplerate:'44.1 kHz', bitdepth:'24 bit', bitrate:'256 Kbps', service:'mpd', fileKbps:null},
    'lossy', 'Lossy', ['44.1 kHz', 'MP3', '256 kbps']],
  ['[assumed] Opus', {trackType:'opus', samplerate:'48 kHz', bitdepth:'', service:'mpd', fileKbps:{kbps:134, vbr:false}},
    'lossy', 'Lossy', ['48 kHz', 'OPUS', '134 kbps']],
  ['[assumed] AAC m4a (probe) with bitrate', {trackType:'m4a', samplerate:'44.1 kHz', bitdepth:'16 bit', service:'mpd', fileCodec:{codec:'aac'}, fileKbps:{kbps:256, vbr:false}},
    'lossy', 'Lossy', ['44.1 kHz', 'AAC', '256 kbps']],
  ['[assumed] FLAC ignores a bitrate', {trackType:'flac', samplerate:'44.1 kHz', bitdepth:'16 bit', bitrate:'900 Kbps', service:'mpd', fileKbps:{kbps:900, vbr:false}},
    'lossless', 'Lossless', ['44.1 kHz', '16 bit', 'FLAC']],
  ['FLAC 5.1 (6 channels) from MPD', {trackType:'flac', samplerate:'48 kHz', bitdepth:'24 bit', channels:6, service:'mpd'},
    'hires', 'Hi-Res', ['5.1', '48 kHz', '24 bit', 'FLAC']],
  ['stereo and mono', {trackType:'flac', samplerate:'44.1 kHz', bitdepth:'16 bit', channels:2, service:'mpd'},
    'lossless', 'Lossless', ['2.0', '44.1 kHz', '16 bit', 'FLAC']],
  ['7.1 (8 channels)', {trackType:'wav', samplerate:'48 kHz', bitdepth:'16 bit', channels:'8', service:'mpd'},
    'lossless', 'Lossless', ['7.1', '48 kHz', '16 bit', 'WAV']],
  ['web radio: no channels', {trackType:'webradio', bitrate:'128 Kbps', channels:2, service:'webradio'},
    'radio', 'Radio', ['128 kbps']],
  ['DSD 5.1 version in a list (browse.js versionQuality)', {fileFormat:'dsf', samplerate:'', bitdepth:'', channels:6},
    'dsd', 'DSD64', ['5.1', 'DSF']],
  ['empty', {}, '', '', []]
];
var fail = 0;
cases.forEach(function(c){
  try {
    var r = classifyQuality(c[1]);
    assert.strictEqual(r.kind, c[2]); assert.strictEqual(r.label, c[3]); assert.deepStrictEqual(r.tech, c[4]);
    console.log('ok   ' + c[0] + '  ->  ' + (r.label || '(no badge)') + '  |  ' + r.tech.join(' · '));
  } catch (e) { fail++; console.log('FAIL ' + c[0] + ': ' + e.message.split('\n')[0]); }
});
// M4A configurable as unknown
var r = classifyQuality({trackType:'m4a', samplerate:'44.1 kHz', bitdepth:'16 bit'}, {M4A_LOSSLESS:false});
assert.strictEqual(r.kind, ''); console.log('ok   M4A_LOSSLESS=false  ->  (no badge)');
assert.strictEqual(qGainText(-6.53), '\u22126.5 dB');
assert.strictEqual(qGainText(1.2), '+1.2 dB');
assert.strictEqual(qGainText(0.04), '0.0 dB');
console.log('ok   ReplayGain text with sign');
// lossy album (offer the lossless version at a streaming service)
assert.deepStrictEqual(qAlbumLossy(['music-library/NAS/a/01.mp3', 'music-library/NAS/a/02.MP3']), {fmt:'MP3', probe:''});
assert.deepStrictEqual(qAlbumLossy(['music-library/NAS/a/01.m4a', 'music-library/NAS/a/02.m4a']), {fmt:'AAC', probe:'music-library/NAS/a/01.m4a'});
assert.deepStrictEqual(qAlbumLossy(['x/01.ogg', 'x/02.m4a']), {fmt:'OGG', probe:'x/02.m4a'});
assert.strictEqual(qAlbumLossy(['x/01.mp3', 'x/02.flac']), null);
assert.strictEqual(qAlbumLossy(['x/01.flac']), null);
assert.strictEqual(qAlbumLossy(['x/track']), null);
assert.strictEqual(qAlbumLossy([]), null);
console.log('ok   lossy album by file extension');
process.exit(fail ? 1 : 0);

