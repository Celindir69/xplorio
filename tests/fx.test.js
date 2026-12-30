/* Instruments, themes, voice and sound from the audio analysis (essentia.js fxOf, analyse.py XF_VERSION) and the
   Mood Mix filter on them (moodmix.fxOk) */
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
var ess = require('../tags/essentia.js'), mm = require('../tags/moodmix.js'), mt = require('../tags/mixtext.js');
var n = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }

function line(i, x) {
  return JSON.stringify(Object.assign({v: 2, p: 'm/' + i + '.flac', ar: 'A' + i, ti: 'T' + i, al: 'X', d: 200, bpm: 100, key: 'C', scale: 'major',
    mood: {happy: 0.1, sad: 0.1, relaxed: 0.1, aggressive: 0.1, party: 0.1}, voice: 0.9, val: 5, aro: 5, styles: []}, x));
}

t('fxOf: strong instruments and themes, voice gender only with vocals, thirds of the collection', function(){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplorio-fx-')), file = path.join(dir, 'essentia.jsonl'), rows = [];
  for (var i = 0; i < 20; i++) {
    rows.push(line(i, {xv: 1, fem: i < 10 ? 0.9 : 0.1, acou: i % 2 ? 0.8 : 0.2, elec: 0.1, brig: 0.5, eng: i / 20, appr: 1 - i / 20,
      inst: i === 0 ? [['piano', 0.7], ['voice', 0.6], ['drums', 0.12]] : i === 1 ? [['piano', 0.08], ['saxophone', 0.12]] : [['drums', 0.05]],
      theme: i === 2 ? [['christmas', 0.4]] : []}));
  }
  rows.push(line(99, {voice: 0.1}));                    /* older analysis: only vocals/instrumental */
  rows.push(line(98, {xv: 1, xerr: 'crash', inst: [['piano', 0.9]]}));
  fs.writeFileSync(file, rows.join('\n') + '\n');
  var st = new ess.Store(file);
  function fx(i) { return st.classify(st.get('A' + i, 'T' + i)).fx; }
  assert.deepStrictEqual(fx(0).filter(function(f){ return f.indexOf('i:') === 0; }), ['i:piano', 'i:drums']);   /* "voice" is no instrument */
  assert.ok(fx(1).indexOf('i:saxophone') >= 0);         /* weak, but among the strongest of the collection */
  assert.ok(fx(1).indexOf('i:piano') < 0);              /* below FX_MIN */
  assert.ok(fx(2).indexOf('t:christmas') >= 0);
  assert.ok(fx(0).indexOf('v:female') >= 0 && fx(15).indexOf('v:male') >= 0 && fx(0).indexOf('v:vocal') >= 0);
  assert.ok(fx(1).indexOf('s:acoustic') >= 0 && fx(2).indexOf('s:acoustic') < 0);
  assert.ok(fx(0).indexOf('bg') >= 0 && fx(19).indexOf('fg') >= 0);
  assert.ok(fx(0).indexOf('main') >= 0 && fx(19).indexOf('niche') >= 0);
  assert.ok(fx(0).indexOf('c:bright') < 0 && fx(0).indexOf('c:dark') < 0);
  assert.deepStrictEqual(fx(99), ['v:instr']);
  assert.deepStrictEqual(fx(98), ['v:vocal']);          /* the newer heads crashed: none of them */
});

t('Mood Mix: every asked attribute, never relaxed', function(){
  var c = mm.parse({fx: 'i:piano,v:female'});
  assert.deepStrictEqual(c.fx, ['i:piano', 'v:female']);
  assert.ok(mm.fxOk({fx: ['i:piano', 'v:female', 'bg']}, c));
  assert.ok(!mm.fxOk({fx: ['i:piano']}, c));
  assert.ok(mm.fxOk({}, mm.parse({})));
});

t('word list: instruments and voices, "kein Klavier" cannot exclude, not analysed yet', function(){
  var v = {genres: ['Jazz'], styles: [], ds: [], fx: ['i:piano', 'i:saxophone', 'v:female', 'v:instr', 'bg', 's:acoustic', 'i:orchestra']};
  function p(q, vv) { return mt.parse(q, vv || v); }
  assert.deepStrictEqual(p('Jazz mit Klavier und Saxophon').crit.fx, ['i:piano', 'i:saxophone']);
  assert.deepStrictEqual(p('ruhige Lieder einer Sängerin').crit.fx, ['v:female']);
  assert.deepStrictEqual(p('Jazz ohne Gesang').crit.fx, ['v:instr']);
  assert.deepStrictEqual(p('kein Klavier').skipped, [{t: 'Klavier', why: 'neg'}]);
  assert.deepStrictEqual(p('Hintergrundmusik').crit.fx, ['bg']);
  assert.deepStrictEqual(p('Hintergrundmusik', {genres: [], styles: [], ds: [], fx: []}).crit.fx, []);    /* energy only, no note */
  assert.deepStrictEqual(p('akustisch').crit.fx, ['s:acoustic']);
  assert.deepStrictEqual(p('mit Orchester').crit.fx, ['i:orchestra']);
  assert.deepStrictEqual(p('mit Orchester', {genres: ['Classical'], styles: [], ds: [], fx: []}).crit.genres, ['classical']);
  assert.deepStrictEqual(p('Harfe').skipped, [{t: 'Harfe', why: 'noaudio'}]);
  assert.deepStrictEqual(mt.vocabOf([{it: {ge: 'Jazz'}, r: {style: [], fx: ['i:piano']}}]).fx, ['i:piano']);
});

console.log(n + ' tests ok');
