/* language of the vocals (moodtags.langOf from tags, genre names) and the audio analysis in the sound profile:
   "Passt zusammen" and the gems' "Like X" never join artists singing in different languages */
var assert = require('assert');
var moodtags = require('../tags/moodtags.js'), gems = require('../tags/gems.js'), discover = require('../tags/discover.js'), together = require('../tags/together.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

t('langOf: German, French … from the tags; weak tags and other tags do not count', function(){
  assert.strictEqual(moodtags.langOf([['pop', 100], ['german', 40], ['80s', 30]]), 'de');
  assert.strictEqual(moodtags.langOf([['Deutschrock', 100]]), 'de');
  assert.strictEqual(moodtags.langOf([['chanson', 80], ['pop', 100]]), 'fr');
  assert.strictEqual(moodtags.langOf([['rock', 100], ['german', 5]]), '');            /* below 10 % of the strongest */
  assert.strictEqual(moodtags.langOf([['rock', 100], ['new wave', 60]]), '');
  assert.strictEqual(moodtags.langOfGenre('Schlager'), 'de');
  assert.strictEqual(moodtags.langOfGenre('Rock'), '');
});

t('langOk: mostly different languages do not fit, unknown and mixed do', function(){
  assert.ok(!gems.langOk({de: 0.9}, {}));
  assert.ok(!gems.langOk({de: 0.8}, {fr: 0.7}));
  assert.ok(gems.langOk({de: 0.9}, {de: 0.6}));
  assert.ok(gems.langOk({}, {}));
  assert.ok(gems.langOk({de: 0.3}, {}));                  /* some German songs: still fits */
});

t('Mood Mix: language filter (file tag, Last.fm, genre name; without one: English)', function(){
  var mm = require('../tags/moodmix.js');
  var no = mm.parse({xl: 'de'}), en = mm.parse({lang: 'en'});
  assert.strictEqual(mm.langOk({ge: 'Rock'}, {lang: 'de'}, no), false);
  assert.strictEqual(mm.langOk({ge: 'Deutschrock'}, {}, no), false);
  assert.strictEqual(mm.langOk({ge: 'Rock'}, {lang: ''}, no), true);
  assert.strictEqual(mm.langOk({ge: 'Rock'}, {lang: 'fr'}, en), false);
  assert.strictEqual(mm.langOk({ge: 'Rock'}, {}, en), true);
});
t('trackVec: Discogs styles, sound attributes and language are part of the profile', function(){
  var v = gems.trackVec('Pop', {mood: ['relaxed'], style: ['soul'], energy: 2, ds: ['Neo Soul'], fx: ['v:male', 'i:piano', 'bg', 't:christmas'], lang: 'de'});
  assert.ok(v['d:neo soul'] > 0 && v['x:v:male'] > 0 && v['x:i:piano'] > 0 && v['l:de'] > 0);
  assert.ok(!v['x:bg'] && !v['x:t:christmas']);           /* use, not sound */
});

/* Soul by Seal-like S1, S2 (English) and G1 (German, same tags and sound otherwise) */
var lib = [], moods = {}, albumList = [];
[['S1', ''], ['S2', ''], ['G1', 'de'], ['G2', 'de']].forEach(function(x){
  var al = x[0] + 'a', dir = 'USB/' + x[0] + '/' + al;
  albumList.push({dir: dir, al: al, ar: x[0], ge: 'Soul'});
  for (var i = 1; i <= 8; i++) {
    var f = dir + '/' + i + '.flac';
    lib.push([x[0], al + ' ' + i, f, 200, al, 'Soul']);
    moods[f] = {mood: ['relaxed'], style: ['soul'], energy: 2, bpm: 90, src: 'track', ds: ['Soul'], fx: ['v:male'], lang: x[1]};
  }
});
function prep() {
  var plays = [];
  ['S1', 'G1'].forEach(function(ar){ for (var j = 0; j < 5; j++) plays.push({t: 1000 + j, ar: ar, ti: ar + 'a 1', al: ar + 'a', u: 'USB/' + ar + '/' + ar + 'a/1.flac'}); });
  return gems.prepare({lib: lib, moodOf: function(f){ return moods[f] || null; }, albums: albumList,
    artists: ['S1', 'S2', 'G1', 'G2'].map(function(a){ return {ar: a, n: 1, dir: 'USB/' + a}; }),
    rated: {artists: {}, albums: {}, tracks: {}}, favs: {}, stats: discover.statIndex(plays)});
}

t('Passt zusammen: same sound but another language never goes together, even listed as similar on Last.fm', function(){
  var g = prep(), sim = {s1: {g1: true, g2: true}, g1: {s1: true, s2: true}};
  var out = together.build(g, {rnd: together.seeded('x'), similar: sim});
  assert.ok(out.length >= 1);
  out.forEach(function(m){
    var de = m.artists.map(function(a){ return /^G/.test(a.ar); });
    assert.ok(de.every(function(x){ return x === de[0]; }), m.key);
  });
});

t('the sung language from the file (analyse.py "lg": LANGUAGE tag or a word in the comment) wins over Last.fm', function(){
  var ess = require('../tags/essentia.js'), fs = require('fs'), os = require('os'), path = require('path');
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-lg-')), file = path.join(dir, 'essentia.jsonl');
  fs.writeFileSync(file, JSON.stringify({v: 2, p: 'a.flac', ar: 'Pur', ti: 'Lena', d: 200, bpm: 100, mood: {happy: 0.7}, lg: 'de'}) + '\n' +
    JSON.stringify({v: 2, p: 'b.flac', ar: 'INXS', ti: 'Never', d: 200, bpm: 100, mood: {happy: 0.7}}) + '\n');
  var st = new ess.Store(file);
  assert.strictEqual(st.combine({mood: [], energy: null, style: [], ds: [], lang: ''}, 'Pur', 'Lena').lang, 'de');
  assert.strictEqual(st.combine({mood: [], energy: null, style: [], ds: [], lang: 'fr'}, 'INXS', 'Never').lang, 'fr');
});

console.log(n + ' tests ok');
