/* Xplorio Art state (tags/art.js): cleaning, applying changes, renderers, the store with its file and events.
   Run: node tests/artstate.test.js */
var assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
var art = require('../tags/art.js');
var fail = 0;
function t(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); } }

t('clean: defaults, wrong values replaced, unknown keys dropped', function(){
  assert.deepStrictEqual(art.clean(null), art.DEFAULTS);
  var c = art.clean({on: 'yes', world: 'video', scene: 'city', dyn: 'x', mode: 'independent', title: false, cmd: 'rm -rf'});
  assert.deepStrictEqual(c, {on: false, world: 'fluid', scene: 'city', dyn: 'calm', mode: 'independent', title: false, lyrics: false, lyrMove: 'line', autoSkip: [], autoPer: 'album', fps: 24, width: 800});
});
t('apply: changes known keys, reports a change', function(){
  var r = art.apply(art.DEFAULTS, {on: true, world: 'landscape'});
  assert.strictEqual(r.changed, true); assert.strictEqual(r.state.on, true); assert.strictEqual(r.state.world, 'landscape');
  assert.strictEqual(art.apply(r.state, {world: 'landscape'}).changed, false);
  assert.strictEqual(art.apply(r.state, {lyrics: true}).state.lyrics, true);
  assert.ok(art.apply(r.state, {lyrics: 'ja'}).error);
  var k = art.apply(r.state, {autoSkip: ['topo', 'album', 'topo']});
  assert.deepStrictEqual(k.state.autoSkip, ['album', 'topo']); assert.ok(k.changed);
  assert.ok(art.apply(r.state, {autoSkip: ['auto']}).error); assert.ok(art.apply(r.state, {autoSkip: 'topo'}).error);
  assert.ok(art.apply(r.state, {autoSkip: ['fluid', 'geometric', 'particles', 'landscape', 'album', 'depth', 'ink', 'aurora', 'topo', 'glass', 'brush', 'fire', 'fractal', 'pieces']}).error);   /* none left */
});
t('apply: one wrong value rejects all', function(){
  var r = art.apply(art.DEFAULTS, {on: true, world: 'nope'});
  assert.strictEqual(r.error, 'world'); assert.strictEqual(r.state.on, false);
  assert.strictEqual(art.apply(art.DEFAULTS, {on: 1}).error, 'on');
});
t('renderer ids: short lower-case names only', function(){
  assert.strictEqual(art.rendererId('mac'), 'mac');
  assert.strictEqual(art.rendererId('ipad-wohnzimmer'), 'ipad-wohnzimmer');
  ['', 'Mac', '../x', 'a b', new Array(40).join('a')].forEach(function(x){ assert.strictEqual(art.rendererId(x), null, x); });
});
t('renderers: only those seen recently', function(){
  var now = 100000, map = {mac: {status: 'running', detail: 'TV', at: now - 1000}, old: {status: 'idle', detail: '', at: now - art.RENDERER_TTL_MS - 1}};
  assert.deepStrictEqual(art.renderers(map, now), [{id: 'mac', status: 'running', detail: 'TV'}]);
});
t('store: saves, loads again, sends events, rejects bad input', function(){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-')), file = path.join(dir, 'art.json');
  var writes = 0, st = art.store(file, function(f, txt){ writes++; fs.writeFileSync(f, txt); });
  var got = [], res = {write: function(x){ got.push(x); }};
  var stop = st.listen(res);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(st.set({on: true, world: 'album'}).ok, true);
  assert.strictEqual(got.length, 2); assert(/"world":"album"/.test(got[1]));
  st.set({on: true});                                       /* no change: no write, no event */
  assert.strictEqual(writes, 1); assert.strictEqual(got.length, 2);
  assert.strictEqual(st.set({world: 'x'}).ok, false);
  assert.strictEqual(st.seen({renderer: 'mac', status: 'running', detail: 'HDMI'}).renderers[0].status, 'running');
  assert.strictEqual(st.seen({renderer: '../x'}).ok, false);
  stop();
  var again = art.store(file, function(){});
  assert.strictEqual(again.get().world, 'album'); assert.strictEqual(again.get().on, true);
  assert.strictEqual(again.info().tv, false);                       /* no Mac program, nobody reported: no TV window */
  assert.strictEqual(art.store(file, function(){}, true).info().tv, true);
});

t('autoPer: album by default, track allowed, nonsense rejected', function(){
  assert.strictEqual(art.clean({}).autoPer, 'album');
  assert.strictEqual(art.apply(art.clean({}), {autoPer: 'track'}).state.autoPer, 'track');
  assert.strictEqual(art.apply(art.clean({}), {autoPer: 'disc'}).error, 'autoPer');
});
t('mood mixes: kept in memory, found by track, newest first, bad input rejected', function(){
  var st = art.store(path.join(os.tmpdir(), 'art-mix-none.json'), function(){});
  assert.strictEqual(st.mixSet({tracks: []}).ok, false);
  assert.strictEqual(st.mixSet(null).ok, false);
  var a = st.mixSet({moods: ['dreamy', '<x>'], emin: 4, emax: 1, styles: ['ambient'], tracks: [{ar: 'Air', ti: 'La Femme d\'Argent'}]});
  assert.strictEqual(a.ok, true);
  var f = st.mixFind('air', 'la  femme d\'argent').mix;
  assert.deepStrictEqual(f.moods, ['dreamy']); assert.strictEqual(f.emin, 1); assert.strictEqual(f.emax, 4);
  assert.strictEqual(st.mixFind('Air', 'Other').mix, null);
  var b = st.mixSet({moods: ['epic'], tracks: [{ar: 'Air', ti: 'La Femme d\'Argent'}]});
  assert.strictEqual(st.mixFind('Air', 'La Femme d\'Argent').mix.id, b.id);
  st.mixSet({tracks: [{ar: 'x', ti: '1'}]}); st.mixSet({tracks: [{ar: 'x', ti: '2'}]}); st.mixSet({tracks: [{ar: 'x', ti: '3'}]});
  assert.strictEqual(st.mixFind('Air', 'La Femme d\'Argent').mix, null);   /* only the last 3 mixes */
  assert.strictEqual(art.trackKey('A  B', 'C'), 'a b|c');
});

t('fps and width: light defaults, listed values only', function(){
  assert.strictEqual(art.clean({}).fps, 24); assert.strictEqual(art.clean({}).width, 800);
  assert.strictEqual(art.apply(art.clean({}), {fps: 20}).state.fps, 20);
  assert.strictEqual(art.apply(art.clean({}), {width: 1280}).state.width, 1280);
  assert.strictEqual(art.apply(art.clean({}), {fps: 60}).error, 'fps');
  assert.strictEqual(art.apply(art.clean({}), {width: '800'}).error, 'width');
  assert.strictEqual(art.clean({fps: 99, width: 7}).fps, 24);
});

if (fail) { console.log(fail + ' failed'); process.exit(1); }
process.exit(0);
