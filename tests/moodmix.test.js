/* Mood Mix: criteria, hit count, relaxing, history weight and order */
var assert = require('assert');
var mm = require('../tags/moodmix.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

/* library: artists A–F, 6 tracks each; mood, energy and style fixed */
var DATA = {
  A: {mood: ['relaxed'], energy: 2, style: ['ambient']},
  B: {mood: ['relaxed', 'dreamy'], energy: 2, style: ['trip-hop', 'electronic']},
  C: {mood: ['dreamy'], energy: 3, style: ['electronic']},
  D: {mood: ['happy'], energy: 4, style: ['pop']},
  E: {mood: ['relaxed'], energy: null, style: ['jazz']},
  F: {mood: ['dark'], energy: 5, style: ['metal'], src: 'artist'}
};
var lib = [];
Object.keys(DATA).forEach(function(a){ for (var i = 1; i <= 6; i++) lib.push({ar: a, ti: a + ' Titel ' + i, k: a.toLowerCase() + '|' + a.toLowerCase() + 'titel' + i, f: 'USB/' + a + '/' + i + '.flac', d: 200, al: 'Album ' + a, ge: a === 'A' || a === 'B' ? 'Electronic' : a === 'E' ? 'Jazz' : ''}); });
var coll = {libAt: 1, fetched: 1, loadLib: function(){ return lib; }, moodOf: function(ar){
  var d = DATA[ar]; return {mood: d.mood, energy: d.energy, style: d.style, src: d.src || 'track'};
}};
var seed = 3;
function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

t('parse criteria: limits and defaults', function(){
  var c = mm.parse({moods: 'Relaxed, dreamy', emin: '4', emax: '2', n: '999', disc: '7', match: 'x'});
  assert.deepStrictEqual(c, {maxd: 0, moods: ['relaxed', 'dreamy'], styles: [], genres: [], ds: [], dsp: [], fx: [], xg: [], xs: [], xds: [], xfx: [], xm: [], lang: [], xl: [], match: 'any', emin: 2, emax: 4, bmin: 0, bmax: 0, ymin: 0, ymax: 0, n: 200, disc: 0.5});
  assert.deepStrictEqual(mm.parse({}), {maxd: 0, moods: [], styles: [], genres: [], ds: [], dsp: [], fx: [], xg: [], xs: [], xds: [], xfx: [], xm: [], lang: [], xl: [], match: 'any', emin: 1, emax: 5, bmin: 0, bmax: 0, ymin: 0, ymax: 0, n: 50, disc: 0.5});
});

t('hit count and styles among the hits', function(){
  var r = mm.count(coll, mm.parse({moods: 'relaxed', emin: 2, emax: 3}));
  assert.strictEqual(r.count, 12);                        /* A and B; E without energy does not count when energy is restricted */
  assert.strictEqual(r.rated, 36);
  assert.deepStrictEqual(r.styles.map(function(s){ return s[0]; }), ['ambient', 'electronic', 'trip-hop']);
  assert.strictEqual(mm.count(coll, mm.parse({moods: 'relaxed', emin: 2, emax: 3, styles: 'electronic'})).count, 6);
  assert.strictEqual(mm.count(coll, mm.parse({moods: 'relaxed', emin: 2, emax: 3, styles: 'electronic,ambient', match: 'all'})).count, 0);
  assert.strictEqual(mm.count(coll, mm.parse({moods: 'relaxed'})).count, 18);   /* full energy range: E counts */
});

t('genre: chips among the hits, filter strict (also when relaxing)', function(){
  var r = mm.count(coll, mm.parse({moods: 'relaxed'}));
  assert.deepStrictEqual(r.genres, [['Electronic', 12], ['Jazz', 6]]);
  var g = mm.count(coll, mm.parse({moods: 'relaxed', genres: 'jazz'}));
  assert.strictEqual(g.count, 6);
  assert.deepStrictEqual(g.styles, [['jazz', 6]]);                       /* style chips only in the chosen genre */
  assert.deepStrictEqual(g.genres, r.genres);                            /* genre chips without genre filter */
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed', genres: 'Jazz', n: 30}), rnd);
  assert.ok(m.tracks.length === 6 && m.tracks.every(function(x){ return x.ge === 'Jazz'; }));
  assert.strictEqual(mm.build(coll, {}, mm.parse({moods: 'happy', genres: 'jazz'}), rnd).tracks.length, 0);
});

t('maximum length: long tracks (DJ mixes) are dropped, tracks without length stay', function(){
  lib.forEach(function(it){ if (it.ar === 'E') it.d = it.ti.slice(-1) === '1' ? 0 : 2400; });   /* E: 5 × 40 min, 1 × unknown */
  assert.strictEqual(mm.parse({maxd: '20'}).maxd, 20);
  assert.strictEqual(mm.parse({maxd: '-3'}).maxd, 0);
  var r = mm.count(coll, mm.parse({moods: 'relaxed', maxd: 20}));
  assert.strictEqual(r.count, 13);
  assert.deepStrictEqual(r.genres, [['Electronic', 12], ['Jazz', 1]]);
  assert.strictEqual(mm.count(coll, mm.parse({moods: 'relaxed'})).count, 18);
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed', genres: 'jazz', maxd: 20, n: 30}), rnd);
  assert.strictEqual(m.tracks.length, 1);
  lib.forEach(function(it){ it.d = 200; });
});

t('mix: only matching tracks, requested length, never the same artist twice in a row', function(){
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed,dreamy', emin: 2, emax: 3, n: 10}), rnd);
  assert.strictEqual(m.level, 0);
  assert.strictEqual(m.tracks.length, 10);
  m.tracks.forEach(function(x, i){
    assert.ok(['A', 'B', 'C'].indexOf(x.ar) >= 0);
    if (i) assert.notStrictEqual(x.ar, m.tracks[i - 1].ar);
  });
  assert.ok(m.tracks[0].f && m.tracks[0].d === 200 && m.tracks[0].al);
});

t('at most a few tracks per artist', function(){
  var m = mm.build(coll, {}, mm.parse({n: 12}), rnd);
  var per = {};
  m.tracks.forEach(function(x){ per[x.ar] = (per[x.ar] || 0) + 1; });
  Object.keys(per).forEach(function(a){ assert.ok(per[a] <= 2, a + ' ' + per[a]); });
});

t('too few hits: criteria are relaxed', function(){
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed', emin: 2, emax: 2, styles: 'ambient', n: 8}), rnd);
  assert.strictEqual(m.level, 2);                         /* level 1 (E without energy) is not enough yet, level 2 drops the styles */
  assert.ok(m.tracks.some(function(x){ return x.ar === 'E'; }));
  var none = mm.build(coll, {}, mm.parse({moods: 'romantic', n: 5}), rnd);
  assert.strictEqual(none.tracks.length, 0);
});

t('not enough exact hits: energy and tempo widen for the main mood first, exact hits play first', function(){
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed,dreamy,happy', emin: 2, emax: 4, n: 50}), rnd);
  assert.strictEqual(m.level, 1);                         /* E (no energy) comes in through level 1 */
  assert.strictEqual(m.tracks.length, 30);
  assert.ok(m.tracks.slice(0, 24).every(function(x){ return x.exact; }));
  assert.ok(m.tracks.slice(24).every(function(x){ return x.ar === 'E' && !x.exact; }));
});

t('discovery level: favorites prefer played, hidden gems unplayed', function(){
  var pc = {};
  lib.forEach(function(it){ if (it.ar === 'A') pc[it.k] = 40; });
  function share(disc) {
    var a = 0;
    for (var i = 0; i < 40; i++) {
      mm.build(coll, pc, mm.parse({moods: 'relaxed,dreamy', emin: 2, emax: 3, n: 4, disc: disc}), rnd).tracks
        .forEach(function(x){ if (x.ar === 'A') a++; });
    }
    return a / 160;
  }
  var fav = share(0), gem = share(1);
  assert.ok(fav > 0.4, 'favorites ' + fav);
  assert.ok(gem < 0.1, 'gems ' + gem);
});

t('tracks with only artist tags count less', function(){
  var c = mm.parse({});
  assert.ok(mm.fit({mood: ['dark'], energy: 5, style: [], src: 'artist'}, c, 0) < mm.fit({mood: ['dark'], energy: 5, style: [], src: 'track'}, c, 0));
});

t('"don\'t like" (skip) never gets into the mix', function(){
  var c = mm.parse({moods: 'relaxed', n: 50});
  c.skip = function(it){ return it.ar === 'A'; };
  var m = mm.build(coll, {}, c, rnd);
  assert.ok(m.tracks.length > 0);
  assert.ok(m.tracks.every(function(x){ return x.ar !== 'A'; }));
});

t('year range: album year, tracks without year are then dropped, never relaxed', function(){
  var YEARS = {A: 1979, B: 1985, C: 1992, D: 2004};                      /* E and F without year */
  function crit(q) { var c = mm.parse(q); c.yearOf = function(it){ return YEARS[it.ar] || 0; }; return c; }
  assert.deepStrictEqual([mm.parse({ymin: '1990', ymax: '1980'}).ymin, mm.parse({ymin: '1990', ymax: '1980'}).ymax], [1980, 1990]);
  assert.strictEqual(mm.parse({ymin: '42'}).ymin, 0);
  assert.strictEqual(mm.count(coll, crit({moods: 'relaxed,dreamy'})).count, 24);                   /* no limit: also without year */
  assert.strictEqual(mm.count(coll, crit({moods: 'relaxed,dreamy', ymin: 1980, ymax: 1989})).count, 6);   /* only B */
  assert.strictEqual(mm.count(coll, crit({moods: 'relaxed,dreamy', ymax: 1989})).count, 12);       /* A and B */
  assert.strictEqual(mm.count(coll, crit({moods: 'relaxed,dreamy', ymin: 1990})).count, 6);        /* C */
  var m = mm.build(coll, {}, crit({moods: 'relaxed,dreamy,happy', ymin: 2000, n: 30}), rnd);
  assert.ok(m.tracks.length === 6 && m.tracks.every(function(x){ return x.ar === 'D'; }));        /* too few, but not relaxed */
});

t('main mood first: "dreamy" brings tracks that are mainly dreamy, not mainly relaxed', function(){
  var m = mm.build(coll, {}, mm.parse({moods: 'dreamy', n: 6}), rnd);
  assert.strictEqual(m.tracks.length, 6);
  assert.ok(m.tracks.every(function(x){ return x.ar === 'C'; }));            /* B is relaxed first, dreamy second */
  var all = mm.build(coll, {}, mm.parse({moods: 'dreamy', n: 12}), rnd);   /* not enough main hits: B fills up */
  assert.strictEqual(all.tracks.length, 12);
  assert.ok(all.tracks.some(function(x){ return x.ar === 'B'; }));
});

t('main style first: a chosen style that is only second counts less and stays out while main hits suffice', function(){
  var c = mm.parse({styles: 'synthpop'});
  var main = mm.fit({mood: ['dark'], energy: 3, style: ['synthpop', 'ambient'], src: 'track'}, c, 0);
  var second = mm.fit({mood: ['dark'], energy: 3, style: ['ambient', 'synthpop'], src: 'track'}, c, 0);
  assert.ok(main > second, main + ' > ' + second);
  assert.strictEqual(mm.fit({mood: ['dark'], energy: 3, style: ['ambient', 'synthpop'], src: 'track'}, c, 0, 'style'), 0);
  assert.ok(mm.fit({mood: ['dark'], energy: 3, style: ['synthpop'], src: 'track'}, c, 0, 'style') > 0);
  var both = mm.parse({moods: 'dark', styles: 'synthpop'});              /* true: main mood and main style */
  assert.strictEqual(mm.fit({mood: ['dark'], energy: 3, style: ['ambient', 'synthpop'], src: 'track'}, both, 0, true), 0);
  assert.strictEqual(mm.fit({mood: ['dark'], energy: 3, style: ['ambient', 'synthpop'], src: 'track'}, both, 0, 'mood') > 0, true);
});

t('chosen mood far down: main hits first, second place fills up, third place only below the minimum', function(){
  var D = {I: ['sensual'], J: ['sensual', 'happy'], K: ['happy', 'sensual'], L: ['happy', 'uplifting', 'sensual'], M: ['uplifting', 'happy', 'sensual']};
  var lb = [];
  Object.keys(D).forEach(function(a){ for (var i = 1; i <= 8; i++) lb.push({ar: a, ti: a + i, k: a + '|' + i, f: a + '/' + i, d: 200}); });
  var cl = {libAt: 2, fetched: 1, loadLib: function(){ return lb; }, moodOf: function(ar){ return {mood: D[ar], energy: 3, style: [], src: 'track'}; }};
  function rank(x){ return x.mood.indexOf('sensual'); }
  var m = mm.build(cl, {}, mm.parse({moods: 'sensual', n: 25}), rnd);      /* 16 main + 8 second = 24 >= 20: no third place */
  assert.strictEqual(m.tracks.length, 24);
  assert.ok(m.tracks.every(function(x){ return rank(x) <= 1; }));
  assert.ok(m.tracks.slice(0, 16).every(function(x){ return rank(x) === 0; }));   /* main hits play first */
  var big = mm.build(cl, {}, mm.parse({moods: 'sensual', n: 50}), rnd);    /* 24 >= MIN_MATCHES: rather a shorter mix */
  assert.strictEqual(big.tracks.length, 24);
  var few = mm.build(cl, {}, mm.parse({moods: 'sensual', n: 12}), rnd);    /* main hits suffice */
  assert.ok(few.tracks.every(function(x){ return rank(x) === 0; }));
  /* explanation sheet: place of the chosen mood, exact hit, energy source */
  assert.ok(m.tracks.every(function(x){ return x.place === rank(x) && x.exact === true && x.esrc === 'tags'; }));
});

t('explanation fields: relaxed tracks are not exact, energy source from the audio analysis', function(){
  var m = mm.build(coll, {}, mm.parse({moods: 'relaxed', emin: 1, emax: 1, n: 30}), rnd);   /* nothing at energy 1: relaxed */
  assert.ok(m.level >= 1 && m.tracks.length);
  assert.ok(m.tracks.every(function(x){ return x.exact === false; }));
  assert.ok(m.tracks.filter(function(x){ return x.energy === null; }).every(function(x){ return x.esrc === null; }));
  var es = require('../tags/essentia.js');
  assert.strictEqual(es.merge({mood: ['happy'], energy: 2, style: [], src: 'track'}, {mood: [], energy: 4, style: []}).esrc, 'audio');
  assert.strictEqual(es.merge({mood: ['happy'], energy: 2, style: [], src: 'track'}, {mood: ['calm'], energy: null, style: []}).esrc, 'tags');
});

t('order of filling: main mood with wider energy before the mood at second place; count shows main hits only', function(){
  var D = {I: [['sensual'], 3], N: [['sensual'], 4], J: [['happy', 'sensual'], 3]};
  var lb = [];
  Object.keys(D).forEach(function(a){ for (var i = 1; i <= 8; i++) lb.push({ar: a, ti: a + i, k: a + '#' + i, f: a + '#' + i, d: 200}); });
  var cl = {libAt: 3, fetched: 1, loadLib: function(){ return lb; }, moodOf: function(ar){ return {mood: D[ar][0], energy: D[ar][1], style: [], src: 'track'}; }};
  var m = mm.build(cl, {}, mm.parse({moods: 'sensual', emin: 3, emax: 3, n: 16}), rnd);
  assert.deepStrictEqual(m.tracks.map(function(x){ return x.ar; }).sort().join(''), 'IIIIIIIINNNNNNNN');   /* no J yet */
  var all = mm.build(cl, {}, mm.parse({moods: 'sensual', emin: 3, emax: 3, n: 24}), rnd);
  assert.deepStrictEqual(all.tracks.map(function(x){ return x.ar; }).join('').replace(/(.)\1*/g, '$1'), 'INJ');   /* blocks in this order */
  assert.strictEqual(mm.count(cl, mm.parse({moods: 'sensual', emin: 3, emax: 3})).count, 8);
});

console.log(n + ' checks passed');
