/* Mood Mix from a description (tags/mixtext.js): words, situations, genres from the library, years, length, negation */
var assert = require('assert');
var mt = require('../tags/mixtext.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

var VOCAB = {genres: ['Jazz', 'Acid Jazz', 'Rock', 'Pop/Rock', 'Electronic', 'Klassik', 'Soundtrack', 'Hip-Hop', 'Other', 'Drum & Bass'],
  styles: ['ambient', 'trip-hop', 'acoustic', 'chillout', 'bossa nova', 'atmospheric', 'driving'], bpm: true};
function p(q, v) { return mt.parse(q, v || VOCAB); }

t('the example: calm jazz for the evening', function(){
  var r = p('ruhiger Jazz für abends');
  assert.deepStrictEqual(r.crit.moods, ['relaxed', 'calm']);
  assert.deepStrictEqual([r.crit.emin, r.crit.emax], [1, 2]);
  assert.deepStrictEqual(r.crit.genres, ['jazz', 'acid jazz']);          /* whole word inside the library's genre names */
  assert.deepStrictEqual(r.unknown, []);
  assert.deepStrictEqual(r.skipped, []);
});

t('result has the shape of moodmix.parse', function(){
  var c = p('irgendwas').crit;
  assert.deepStrictEqual(c, {maxd: 0, moods: [], styles: [], genres: [], ds: [], dsp: [], fx: [], xg: [], xs: [], xds: [], xfx: [], xm: [], lang: [], xl: [], match: 'any', emin: 1, emax: 5, bmin: 0, bmax: 0, ymin: 0, ymax: 0, n: 50, disc: 0.5});
  assert.deepStrictEqual(p('irgendwas').found, []);
});

t('situation only when the text names no mood or energy', function(){
  var a = p('Musik für abends');
  assert.deepStrictEqual(a.crit.moods, ['relaxed', 'calm']);
  assert.deepStrictEqual([a.crit.emin, a.crit.emax], [1, 3]);
  var b = p('melancholisch für einen regnerischen Sonntag');
  assert.deepStrictEqual(b.crit.moods, ['melancholic']);                 /* the named mood wins over rain and Sunday */
  assert.deepStrictEqual([b.crit.emin, b.crit.emax], [1, 3]);            /* energy of the situations: range over both */
  var c = p('Upbeat 80s for the car');
  assert.deepStrictEqual(c.crit.moods, ['uplifting', 'happy']);
  assert.deepStrictEqual([c.crit.emin, c.crit.emax, c.crit.ymin, c.crit.ymax], [4, 5, 1980, 1989]);
});

t('umlauts with or without, endings, case', function(){
  assert.deepStrictEqual(p('VERTRÄUMT').crit.moods, ['dreamy']);
  assert.deepStrictEqual(p('vertraeumte Sachen').crit.moods, ['dreamy']);
  assert.deepStrictEqual(p('vertraumten').crit.moods, ['dreamy']);
  assert.deepStrictEqual(p('düster').crit.moods, ['dark']);
  assert.deepStrictEqual(p('duester').crit.moods, ['dark']);
});

t('at most three moods, in the order of the text', function(){
  assert.deepStrictEqual(p('traurig, romantisch, episch und düster').crit.moods, ['sad', 'romantic', 'epic']);
});

t('genres and styles from the library; missing ones are reported', function(){
  var a = p('Trip Hop und Bossa Nova');
  assert.deepStrictEqual(a.crit.styles, ['trip-hop', 'bossa nova']);
  assert.deepStrictEqual(a.crit.genres, []);
  assert.deepStrictEqual(p('etwas Klassik').crit.genres, ['klassik']);
  assert.deepStrictEqual(p('klassische Musik').crit.genres, ['klassik']);   /* German name -> spelling of the library */
  assert.deepStrictEqual(p('elektronisch').crit.genres, ['electronic']);
  assert.deepStrictEqual(p('Hip Hop').crit.genres, ['hip-hop']);
  assert.deepStrictEqual(p('drum & bass').crit.genres, ['drum & bass']);
  assert.deepStrictEqual(p('rockig').crit.genres, ['rock', 'pop/rock']);
  assert.deepStrictEqual(p('am Lagerfeuer, akustisch').crit.styles, ['acoustic']);
  var b = p('Oper');
  assert.deepStrictEqual(b.crit.genres, []);
  assert.deepStrictEqual(b.skipped, [{t: 'Oper', why: 'missing'}]);
  assert.deepStrictEqual(p('other').crit.genres, []);                    /* no real genre */
  assert.deepStrictEqual(p('reggae', {genres: ['Reggae']}).crit.genres, ['reggae']);
  assert.deepStrictEqual(p('Reggae', {genres: []}).skipped, [{t: 'Reggae', why: 'missing'}]);   /* a Discogs style, none of it in the library */
});

t('the named mood stays a mood when the library has the same style', function(){
  var r = p('atmospheric');
  assert.deepStrictEqual(r.crit.moods, ['atmospheric']);
  assert.deepStrictEqual(r.crit.styles, []);
});

t('years and decades', function(){
  function y(q) { var c = p(q).crit; return [c.ymin, c.ymax]; }
  assert.deepStrictEqual(y('80er'), [1980, 1989]);
  assert.deepStrictEqual(y('aus den 80ern und 90ern'), [1980, 1999]);
  assert.deepStrictEqual(y('1970er Jahre'), [1970, 1979]);
  assert.deepStrictEqual(y('70 er'), [1970, 1979]);
  assert.deepStrictEqual(y('Achtziger'), [1980, 1989]);
  assert.deepStrictEqual(y('nineties'), [1990, 1999]);
  assert.deepStrictEqual(y('2000s'), [2000, 2009]);
  assert.deepStrictEqual(y('10er'), [2010, 2019]);
  assert.deepStrictEqual(y('von 1970 bis 1985'), [1970, 1985]);
  assert.deepStrictEqual(y('1985-1970'), [1970, 1985]);
  assert.deepStrictEqual(y('zwischen 1990 und 1995'), [1990, 1995]);
  assert.deepStrictEqual(y('vor 1980'), [0, 1979]);
  assert.deepStrictEqual(y('bis 1980'), [0, 1980]);
  assert.deepStrictEqual(y('nach 2000'), [2001, 0]);
  assert.deepStrictEqual(y('seit 2015'), [2015, 0]);
  assert.deepStrictEqual(y('1977'), [1977, 1977]);
  assert.deepStrictEqual(y('85er'), [0, 0]);                              /* no decade */
});

t('length: tracks, hours, minutes', function(){
  assert.strictEqual(p('30 Titel').crit.n, 30);
  assert.strictEqual(p('eine Stunde').crit.n, 13);
  assert.strictEqual(p('zwei Stunden').crit.n, 27);
  assert.strictEqual(p('90 Minuten').crit.n, 20);
  assert.strictEqual(p('eine halbe Stunde').crit.n, 7);
  assert.strictEqual(p('half an hour').crit.n, 7);
  assert.strictEqual(p('anderthalb Stunden').crit.n, 20);
  assert.strictEqual(p('999 songs').crit.n, 200);
  assert.strictEqual(p('ein Song').crit.n, 5);
});

t('tempo: number only, slow and fast only with tempo data', function(){
  var a = p('120 bpm');
  assert.deepStrictEqual([a.crit.bmin, a.crit.bmax], [112, 128]);
  var b = p('schnell');
  assert.deepStrictEqual([b.crit.emin, b.crit.emax, b.crit.bmin, b.crit.bmax], [4, 5, 120, 0]);
  var c = p('langsam', {genres: [], styles: [], bpm: false});
  assert.deepStrictEqual([c.crit.emin, c.crit.emax, c.crit.bmin, c.crit.bmax], [1, 2, 0, 0]);
});

t('discovery: favorites or hidden gems', function(){
  assert.strictEqual(p('meine Lieblingssongs').crit.disc, 0);
  assert.strictEqual(p('unbekannte Perlen').crit.disc, 1);
  assert.strictEqual(p('lange nicht gehört').crit.disc, 1);
  assert.strictEqual(p('hidden gems').crit.disc, 1);
  assert.strictEqual(p('jazz').crit.disc, 0.5);
});

t('negation: "nicht zu laut" limits energy, "ohne Jazz" leaves out', function(){
  var a = p('nicht zu laut');
  assert.deepStrictEqual([a.crit.emin, a.crit.emax], [1, 3]);
  var b = p('nicht zu ruhig');
  assert.deepStrictEqual([b.crit.emin, b.crit.emax], [3, 5]);
  assert.deepStrictEqual(b.crit.moods, []);
  var c = p('keine traurigen Lieder, ohne Jazz');
  assert.deepStrictEqual(c.crit.moods, []);
  assert.deepStrictEqual(c.crit.genres, []);
  assert.deepStrictEqual([c.crit.xm, c.crit.xg], [['sad'], ['jazz', 'acid jazz']]);
  assert.deepStrictEqual(c.skipped, []);
  assert.deepStrictEqual(c.unknown, []);
  var k = p('entspannt, aber keine Klassik');
  assert.deepStrictEqual([k.crit.moods, k.crit.xg, k.crit.genres], [['relaxed'], ['klassik'], []]);
  assert.deepStrictEqual(p('kein Metal').skipped, []);           /* not in the library: nothing to leave out */
  assert.deepStrictEqual(p('ohne Xylofonquatsch').unknown, ['Xylofonquatsch']);
});

t('night and moon words', function(){
  assert.deepStrictEqual(p('Musik für Mitternacht').crit.moods, ['relaxed', 'calm']);
  assert.deepStrictEqual(p('bei Vollmond').crit.moods, ['dreamy', 'atmospheric']);
  assert.deepStrictEqual(p('im Mondlicht').unknown, []);
});

t('contemporary, zeitgenössisch, neo in front of a genre', function(){
  var v = {genres: ['Jazz', 'Classical', 'Rock'], styles: ['progressive rock'], ds: ['Contemporary Jazz', 'Neo-Classical', 'Contemporary'], fx: ['i:piano']};
  function c(q) { var r = mt.parse(q, v); return [r.crit.ds, r.crit.fx]; }
  assert.deepStrictEqual(c('zeitgenössischer Jazz'), [['contemporary jazz'], []]);
  assert.deepStrictEqual(c('zeitgenössische Klaviermusik'), [['contemporary'], ['i:piano']]);
  assert.deepStrictEqual(c('Neoklassik'), [['neo-classical'], []]);
  assert.deepStrictEqual(mt.parse('Neo-Prog', v).crit.styles, ['progressive rock']);   /* no Neo-Prog in the library: prog rock */
  assert.deepStrictEqual(mt.parse('ohne Neo Klassik', v).crit.xds, ['neo-classical']);
});

t('language of the vocals: "deutsche Titel", "keine deutschen Titel"', function(){
  var a = p('Musik für einen Regentag, keine deutschen Titel');
  assert.deepStrictEqual([a.crit.lang, a.crit.xl, a.unknown], [[], ['de'], []]);
  assert.deepStrictEqual(p('italienischer Jazz').crit.lang, ['it']);
  assert.deepStrictEqual(p('Deutschrock').crit.lang, []);                 /* a genre, not the language word */
});

t('words it does not know are listed, filler words not', function(){
  var r = p('verträumt wie ein Sonntag in Paris');
  assert.deepStrictEqual(r.crit.moods, ['dreamy']);
  assert.deepStrictEqual(r.unknown, ['Paris']);
});

t('the Discogs style tree: library genre or style first, else the Discogs style of the tracks', function(){
  var v = {genres: ['Rock', 'Electronic'], styles: ['trip-hop', 'ambient'], ds: ['Krautrock', 'Prog Rock', 'Trip Hop', 'Hard Bop'], bpm: false};
  var a = mt.parse('Krautrock und Prog Rock der 70er', v);
  assert.deepStrictEqual(a.crit.ds, ['krautrock', 'prog rock']);
  assert.deepStrictEqual(a.crit.genres, []);                                 /* "Rock" inside "Prog Rock" is not the genre */
  assert.deepStrictEqual([a.crit.ymin, a.crit.ymax], [1970, 1979]);
  assert.deepStrictEqual(a.unknown, []);
  assert.deepStrictEqual(mt.parse('Trip Hop', v).crit.styles, ['trip-hop']);  /* the library's style of that name */
  assert.deepStrictEqual(mt.parse('Trip Hop', v).crit.ds, []);
  assert.deepStrictEqual(mt.parse('Rock', v).crit.genres, ['rock']);
  var b = mt.parse('Jungle und Neofolk', v);
  assert.deepStrictEqual(b.crit.ds, []);
  assert.deepStrictEqual(b.skipped, [{t: 'Jungle', why: 'missing'}, {t: 'Neofolk', why: 'missing'}]);
  var c = mt.parse('instrumental, modern', v);                               /* everyday words, no Discogs style */
  assert.deepStrictEqual(c.crit.ds, []);
  assert.deepStrictEqual(c.unknown, ['modern']);                             /* "instrumental" is the audio analysis' vocals attribute */
  assert.deepStrictEqual(c.skipped, [{t: 'instrumental', why: 'noaudio'}]);
  assert.deepStrictEqual(mt.parse('hard bop', v).crit.ds, ['hard bop']);
});

t('compound words and the Discogs top categories', function(){
  var v = {genres: ['Rock', 'Stage & Screen', 'Jazz', 'Funk / Soul', 'Classical', 'Pop', 'Brass & Military', 'Latin'], styles: [], ds: ['Synth-pop']};
  function g(q) { return mt.parse(q, v).crit.genres; }
  assert.deepStrictEqual(g('Studiorock aus den 70er und 80er Jahren'), ['rock']);
  assert.deepStrictEqual(g('Deutschrock'), ['rock']);
  assert.deepStrictEqual(mt.parse('Kuscheljazz', v).crit.moods, ['romantic']);   /* both: the mood word and the genre at the end */
  assert.deepStrictEqual(g('Kuscheljazz'), ['jazz']);
  assert.deepStrictEqual(g('Barockklassik'), ['classical']);
  assert.deepStrictEqual(g('Filmmusik'), ['stage & screen']);
  assert.deepStrictEqual(g('Blasmusik'), ['brass & military']);
  assert.deepStrictEqual(g('Funk'), ['funk / soul']);
  assert.deepStrictEqual(mt.parse('Synthpop', v).crit.ds, ['synth-pop']);       /* Discogs style written as one word */
  assert.deepStrictEqual(mt.parse('kein Deutschrock', v).skipped, [{t: 'Deutschrock', why: 'neg'}]);
  assert.deepStrictEqual(g('Rocker'), []);
  assert.deepStrictEqual(g('entspannte Jazzmusik zum Abendessen'), ['jazz']);   /* a genre in front of a word for music */
  assert.deepStrictEqual(g('Rockplatten'), ['rock']);
  assert.deepStrictEqual(mt.parse('entspannte Jazzmusik zum Abendessen', v).unknown, []);                                       /* too short for a compound */
});

t('adjective + genre: a Discogs style, or the genre with the adjective listed as not understood', function(){
  var v = {genres: ['Rock', 'Classical', 'Jazz', 'Pop', 'Metal'], styles: ['progressive rock', 'jazz fusion'], ds: ['Symphonic Rock', 'Prog Rock', 'Jazz-Rock', 'Synth-pop']};
  function r(q, vv) { var x = mt.parse(q, vv || v); return [x.crit.genres, x.crit.styles, x.crit.ds, x.unknown]; }
  /* the test that gave Classical (and then Mozart) */
  var sy = mt.parse('symphonischer progressive Rock der 70er und 80er', v);
  assert.deepStrictEqual([sy.crit.styles, sy.crit.ds, sy.crit.dsp, sy.unknown], [['progressive rock'], [], ['symphonic rock'], []]);   /* prog required, Symphonic Rock only preferred */
  assert.deepStrictEqual(r('Symphonic Rock'), [[], [], ['symphonic rock'], []]);   /* the style's own name: filter by it, to see its tracks */
  assert.deepStrictEqual(r('jazziger Rock'), [[], [], ['jazz-rock'], []]);
  assert.deepStrictEqual(r('rockiger Jazz'), [[], ['jazz fusion'], [], []]);
  assert.deepStrictEqual(r('elektronischer Pop'), [[], [], ['synth-pop'], []]);
  assert.deepStrictEqual(r('progressive rock'), [[], ['progressive rock'], [], []]);
  assert.deepStrictEqual(r('symphonischer Metal'), [['metal'], [], [], ['symphonischer']]);        /* no such style: Metal, the adjective is not understood */
  var less = {genres: ['Rock', 'Classical'], styles: ['progressive rock'], ds: ['Prog Rock']};
  assert.deepStrictEqual(r('symphonischer progressive Rock', less), [[], ['progressive rock'], [], ['symphonischer']]);   /* no Symphonic Rock in the library: the adjective is not understood */
  assert.deepStrictEqual(r('etwas Klassisches'), [['classical'], [], [], []]);                    /* alone the adjective is the genre */
  assert.deepStrictEqual(r('klassische Musik und Rock'), [['classical', 'rock'], [], [], []]);
});

t('vocabulary from the Mood Mix index', function(){
  var idx = [{it: {ge: 'Jazz'}, r: {style: ['bebop'], bpm: 0, ds: ['Hard Bop']}}, {it: {ge: ''}, r: {style: ['bebop', 'swing'], bpm: 120}}];
  assert.deepStrictEqual(mt.vocabOf(idx), {genres: ['Jazz'], styles: ['bebop', 'swing'], ds: ['Hard Bop'], fx: [], bpm: true});
  assert.deepStrictEqual(mt.vocabOf([]), {genres: [], styles: [], ds: [], fx: [], bpm: false});
});


t('descriptions from playlist pages (Apple Music, Qobuz, AllMusic moods)', function(){
  var v = {genres: ['Jazz', 'Rock'], styles: [], ds: []};
  function p(q){ return mt.parse(q, v); }
  assert.deepStrictEqual(p('verträumte Musik für einen Sonnenuntergang am Meer').crit.moods, ['dreamy']);
  assert.deepStrictEqual(p('düstere, beklemmende Klänge für Halloween').unknown, []);
  assert.deepStrictEqual(p('zärtliche Balladen für einen Abend zu zweit').crit.moods, ['romantic', 'emotional']);
  assert.deepStrictEqual(p('Musik zum Aufräumen').crit.moods, ['happy', 'uplifting']);
  assert.deepStrictEqual(p('ausgelassene Gartenparty').crit.emin, 4);
  assert.deepStrictEqual(p('auf jeden Fall etwas Ruhiges').unknown, []);         /* "Fall" is no autumn */
  assert.deepStrictEqual(p('harter Rock').crit.moods, ['intense']);
  assert.deepStrictEqual(p('wistful and brooding').crit.moods, ['melancholic', 'dark']);
});

t('alternative: the indie / new wave branch, or one style before Rock or Pop', function(){
  var v = {genres: ['Rock', 'Pop'], styles: ['alternative rock', 'new wave'], ds: ['Alternative Rock', 'Indie Pop', 'New Wave', 'Post-Punk']};
  var r = mt.parse('Alternative Eighties', v);
  assert.deepStrictEqual(r.crit.ds, ['alternative rock', 'indie pop', 'new wave', 'post-punk']);
  assert.deepStrictEqual(r.crit.styles, ['alternative rock', 'new wave']);
  assert.strictEqual(r.crit.ymin, 1980); assert.deepStrictEqual(r.unknown, []);
  assert.deepStrictEqual(mt.parse('alternativer Rock der 80er', v).crit.ds, ['alternative rock']);
  assert.deepStrictEqual(mt.parse('Alternative Pop', v).crit.ds, ['indie pop']);
  assert.deepStrictEqual(mt.parse('Rock ohne Alternative', v).crit.xds, ['alternative rock', 'indie pop', 'new wave', 'post-punk']);
  assert.deepStrictEqual(mt.parse('Alternative Eighties', {genres: ['Rock'], styles: [], ds: []}).crit.genres, ['rock']);
});

console.log(n + ' tests ok');
