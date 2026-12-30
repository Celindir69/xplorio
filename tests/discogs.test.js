/* Discogs style tree (tags/discogs.js) and the Mood Mix filter by Discogs style (moodmix.dsOk) */
var assert = require('assert');
var dc = require('../tags/discogs.js'), mm = require('../tags/moodmix.js'), es = require('../tags/essentia.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

t('the tree: 15 top categories, style names once', function(){
  assert.strictEqual(Object.keys(dc.TREE).length, 15);
  assert.strictEqual(Object.keys(dc.TREE).reduce(function(s, k){ return s + dc.TREE[k].length; }, 0), 400);
  assert.strictEqual(dc.NAMES.filter(function(x){ return x === 'Trip Hop'; }).length, 1);   /* in Electronic and Hip Hop */
  assert.strictEqual(dc.byKey('trip-hop'), 'Trip Hop');
  assert.strictEqual(dc.byKey('nonsense'), null);
});

t('styles from the audio analysis: probability, strongest first, at most four', function(){
  assert.deepStrictEqual(dc.fromAudio([['Rock---Punk', 0.1], ['Rock---Krautrock', 0.2], ['Electronic---Trip Hop', 0.4], ['Hip Hop---Trip Hop', 0.3]]), ['Trip Hop', 'Krautrock']);
  assert.deepStrictEqual(dc.fromAudio([['A---B', 0.9], null]), []);
  var five = ['Rock---Krautrock', 'Rock---Punk', 'Rock---Prog Rock', 'Rock---Glam', 'Rock---Grunge'].map(function(s){ return [s, 0.5]; });
  assert.strictEqual(dc.fromAudio(five).length, 4);
});

t('styles from Last.fm tags of the same name', function(){
  assert.deepStrictEqual(dc.fromTags([['krautrock', 100], ['german', 90], ['Psychedelic Rock', 30], ['prog rock', 10]]), ['Krautrock', 'Psychedelic Rock']);
  assert.deepStrictEqual(dc.fromTags([]), []);
  assert.deepStrictEqual(dc.union(['Krautrock'], ['Krautrock', 'Punk']), ['Krautrock', 'Punk']);
});

t('audio analysis and tags together in the track result', function(){
  var r = es.merge({mood: ['happy'], energy: 3, style: ['rock'], src: 'track', ds: ['Punk']},
    {mood: ['relaxed'], energy: 2, style: [], ds: ['Krautrock'], bpm: 120, key: null, dance: null, voice: null});
  assert.deepStrictEqual(r.ds, ['Krautrock', 'Punk']);
});

t('Mood Mix: filter by Discogs style, never relaxed', function(){
  var c = mm.parse({ds: 'Krautrock, hard bop'});
  assert.deepStrictEqual(c.ds, ['krautrock', 'hard bop']);
  assert.strictEqual(mm.dsOk({ds: ['Krautrock']}, c), true);
  assert.strictEqual(mm.dsOk({ds: ['Punk']}, c), false);
  assert.strictEqual(mm.dsOk({}, c), false);
  assert.strictEqual(mm.dsOk({}, mm.parse({})), true);
  var lib = [1, 2, 3, 4].map(function(i){ return {ar: 'A' + i, ti: 'T' + i, k: 'k' + i, f: 'USB/' + i + '.flac', d: 200, al: 'X', ge: 'Rock'}; });
  var coll = {libAt: 1, fetched: 1, loadLib: function(){ return lib; }, moodOf: function(ar){
    return {mood: ['happy'], energy: 3, style: ['rock'], src: 'track', ds: ar === 'A1' || ar === 'A2' ? ['Krautrock'] : ['Punk']};
  }};
  var m = mm.build(coll, {}, mm.parse({ds: 'krautrock', n: '10'}), function(){ return 0.5; });
  assert.deepStrictEqual(m.tracks.map(function(x){ return x.ar; }).sort(), ['A1', 'A2']);
  assert.deepStrictEqual(m.tracks[0].ds, ['Krautrock']);
  assert.strictEqual(mm.count(coll, mm.parse({ds: 'krautrock'})).count, 2);
});

t('Mood Mix: preferred Discogs style only brings tracks forward', function(){
  var lib = [1, 2, 3, 4, 5, 6].map(function(i){ return {ar: 'A' + i, ti: 'T' + i, k: 'k' + i, f: 'USB/' + i + '.flac', d: 200, al: 'X', ge: 'Rock'}; });
  var coll = {libAt: 1, fetched: 1, loadLib: function(){ return lib; }, moodOf: function(ar){
    return {mood: ['epic'], energy: 3, style: ['progressive rock'], src: 'track', ds: ar === 'A5' ? ['Symphonic Rock'] : ['Prog Rock']};
  }};
  var m = mm.build(coll, {}, mm.parse({styles: 'progressive rock', dsp: 'symphonic rock', n: '2'}), function(){ return 0.99; });
  assert.ok(m.tracks.some(function(x){ return x.ar === 'A5'; }));            /* always among the two */
  assert.strictEqual(mm.build(coll, {}, mm.parse({styles: 'progressive rock', dsp: 'symphonic rock', n: '10'})).tracks.length, 6);   /* no filter */
});

console.log(n + ' tests ok');
