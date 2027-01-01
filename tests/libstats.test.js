/* library overview (tags/libstats.js): rows from the track list, filter, counts, album and track lists */
var assert = require('assert');
var ls = require('../tags/libstats.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function dirOf(f) { return f.replace(/\/[^\/]*$/, ''); }

var albumList = [
  {dir: 'USB/A/Blue', al: 'Blue', ar: 'Anna', ge: 'Jazz', y: 1959, fi: {ext: 'flac', bits: 24, rate: 96000}},
  {dir: 'USB/A/Red', al: 'Red', ar: 'Anna', ge: 'Jazz', y: 1964, fi: {ext: 'flac', bits: 16, rate: 44100}},
  {dir: 'USB/B/Loud', al: 'Loud', ar: 'Bert', ge: 'Rock', y: 1991, fi: {ext: 'mp3'}},
  {dir: 'USB/C/Nothing', al: 'Nothing', ar: 'Carl', fi: {ext: 'dsf', bits: 1, rate: 2822400}}
];
var tl = [
  ['Anna', 'One', 'USB/A/Blue/1.flac', 300, 'Blue', 'Jazz'],
  ['Anna', 'Two', 'USB/A/Blue/2.flac', 200, 'Blue', 'Jazz'],
  ['Anna', 'Three', 'USB/A/Red/1.flac', 100, 'Red', 'Jazz'],
  ['Bert', 'Four', 'USB/B/Loud/1.mp3', 240, 'Loud', 'Rock'],
  ['Carl', 'Five', 'USB/C/Nothing/1.dsf', 60, 'Nothing', '']
];
var MOOD = {
  'Anna|One':   {mood: ['relaxed', 'dreamy'], energy: 2, style: ['cool jazz'], bpm: 92, key: 'Am', lang: '', fx: ['v:instr', 'i:piano', 'i:sax'], src: 'track', audio: true},
  'Anna|Two':   {mood: ['relaxed'], energy: 1, style: ['cool jazz'], bpm: 61, key: 'C', lang: 'en', fx: ['v:vocal', 'v:female', 'i:piano'], src: 'audio', audio: true},
  'Anna|Three': {mood: ['sad'], energy: 2, style: ['hard bop'], src: 'artist'},
  'Bert|Four':  {mood: ['intense'], energy: 5, style: ['grunge'], bpm: 190, fx: ['v:vocal', 'v:male', 's:electronic'], lang: 'en', src: 'track', audio: true}
};
var idx = ls.build(tl, albumList, function(ar, ti){ return MOOD[ar + '|' + ti] || null; }, dirOf);
function vals(list) { return list.map(function(x){ return x[0]; }); }

t('rows: album values from the album list, track values from the mood result', function(){
  var r = idx.rows[0];
  assert.strictEqual(r.ge, 'Jazz'); assert.strictEqual(r.dec, 1950); assert.strictEqual(r.q, 'hires'); assert.strictEqual(r.fmt, 'FLAC');
  assert.strictEqual(r.mood, 'relaxed'); assert.strictEqual(r.st, 'cool jazz'); assert.strictEqual(r.bpm, 80); assert.strictEqual(r.voice, 'instr');
  assert.deepStrictEqual(r.inst, ['piano', 'sax']);
  assert.strictEqual(idx.rows[1].voice, 'female'); assert.strictEqual(idx.rows[1].bpm, 60);
  assert.strictEqual(idx.rows[3].bpm, 180);                                  /* 180 and more: one step */
  assert.strictEqual(idx.rows[3].q, 'lossy'); assert.strictEqual(idx.rows[4].q, 'dsd');
  assert.strictEqual(idx.rows[4].mood, ''); assert.strictEqual(idx.rows[4].dec, 0);
});

t('quality classes: lossy, CD, hi-res, DSD, AAC in m4a', function(){
  assert.strictEqual(ls.qualityOf({ext: 'flac', bits: 16, rate: 48000}), 'cd');
  assert.strictEqual(ls.qualityOf({ext: 'm4a', codec: 'aac'}), 'lossy');
  assert.strictEqual(ls.qualityOf({ext: 'm4a', codec: 'alac', bits: 24, rate: 44100}), 'hires');
  assert.strictEqual(ls.qualityOf(null), '');
});

t('overview of the whole library: totals and completeness', function(){
  var o = ls.overview(idx, {});
  assert.deepStrictEqual(o.total, {tracks: 5, albums: 4, artists: 3, sec: 900});
  assert.strictEqual(o.library, 5);
  assert.strictEqual(o.done.ge, 4); assert.strictEqual(o.done.yr, 4); assert.strictEqual(o.done.au, 3); assert.strictEqual(o.done.mood, 4);
  assert.strictEqual(o.done.tags, 3);                                        /* audio-only results do not count as tags */
  var j = ls.build([['Dora', 'Six', 'USB/D/X/1.flac', 100, 'X', '']], [], function(){
    return {mood: ['happy'], energy: 3, style: [], src: 'audio', tags: 'artist', audio: true};   /* analysed, artist tags behind it */
  }, dirOf);
  assert.strictEqual(ls.overview(j, {}).done.tags, 1);
  assert.strictEqual(o.done.vocal, 2); assert.strictEqual(o.done.lang, 2);
});

t('counts: albums per genre (most first), decades by value, tracks per mood', function(){
  var d = ls.overview(idx, {}).dims;
  assert.deepStrictEqual(d.ge, [['Jazz', 3, 2], ['Rock', 1, 1]]);
  assert.deepStrictEqual(vals(d.dec), [1950, 1960, 1990]);
  assert.deepStrictEqual(d.mood[0], ['relaxed', 2, 1]);
  assert.deepStrictEqual(vals(d.q), ['dsd', 'hires', 'cd', 'lossy']);
  assert.deepStrictEqual(vals(d.voice), ['female', 'male', 'vocal', 'instr'].filter(function(v){ return v !== 'vocal'; }));
  assert.deepStrictEqual(d.inst[0], ['piano', 2, 1]);
  assert.deepStrictEqual(vals(d.ar), ['Anna', 'Bert', 'Carl']);
});

t('filter: a chosen dim drops out of the counts, multi-valued ones keep the other values', function(){
  var o = ls.overview(idx, {ge: 'Jazz'});
  assert.strictEqual(o.total.tracks, 3); assert.strictEqual(o.dims.ge, undefined);
  assert.deepStrictEqual(vals(o.dims.dec), [1950, 1960]);
  var p = ls.overview(idx, {inst: ['piano']});
  assert.strictEqual(p.total.tracks, 2);
  assert.deepStrictEqual(p.dims.inst, [['sax', 1, 1]]);
  assert.strictEqual(ls.overview(idx, {inst: ['piano', 'sax']}).total.tracks, 1);
  assert.strictEqual(ls.overview(idx, {ar: 'anna'}).total.tracks, 3);       /* artist: spelling does not matter */
  assert.strictEqual(ls.overview(idx, {dec: 1990, mood: 'intense'}).total.tracks, 1);
});

t('parse: JSON or object, unknown dims and bad values left out, invalid -> null', function(){
  assert.deepStrictEqual(ls.parse('{"ge":"Jazz","dec":"1950","x":1,"inst":"piano"}'), {ge: 'Jazz', dec: 1950, inst: ['piano']});
  assert.deepStrictEqual(ls.parse(''), {});
  assert.deepStrictEqual(ls.parse({en: 'x'}), {});
  assert.strictEqual(ls.parse('[1]'), null);
  assert.strictEqual(ls.parse('{oops'), null);
});

t('album list: by artist and year; with a track filter the best matching first', function(){
  assert.deepStrictEqual(ls.albumList(idx, {ge: 'Jazz'}).albums.map(function(a){ return a.al; }), ['Blue', 'Red']);
  var r = ls.albumList(idx, {mood: 'relaxed'});
  assert.strictEqual(r.total, 1);
  assert.deepStrictEqual(r.albums[0], {dir: 'USB/A/Blue', al: 'Blue', ar: 'Anna', nm: 2, y: 1959, fi: {ext: 'flac', bits: 24, rate: 96000}, of: 2});
  var s = ls.albumList(idx, {st: 'cool jazz'});
  assert.strictEqual(s.albums[0].nm, 2);
});

t('track list: matching tracks, limited, with total', function(){
  var r = ls.trackList(idx, {ge: 'Jazz'}, 2);
  assert.strictEqual(r.total, 3); assert.strictEqual(r.tracks.length, 2);
  assert.deepStrictEqual(r.tracks[0], {f: 'USB/A/Blue/1.flac', ar: 'Anna', ti: 'One', al: 'Blue', d: 300});
  assert.ok(ls.hasTrackDim({en: 2})); assert.ok(!ls.hasTrackDim({ge: 'Jazz', dec: 1950}));
});

console.log(n + ' checks');
