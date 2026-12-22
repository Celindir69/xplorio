/* Tests the pure parts of Xplorio Art (web/js/artcore.js): palette from the cover, character from Essentia's values,
   spectrum bands as bass/mids/highs, automatic gain, smoothing, the /vu line. Run: node tests/art.test.js */
var fs = require('fs'), vm = require('vm'), assert = require('assert');
vm.runInThisContext(fs.readFileSync(__dirname + '/../web/js/artcore.js', 'utf8'));

var fail = 0;
function t(name, fn) { try { fn(); console.log('ok   ' + name); } catch (e) { fail++; console.log('FAIL ' + name + ': ' + e.message.split('\n')[0]); } }
function field(parts) { var out = []; parts.forEach(function(p){ for (var i = 0; i < p[3]; i++) out.push(p[0], p[1], p[2], 255); }); return out; }
function hue(c) { return artRgb2hsl(c[0], c[1], c[2])[0]; }
function near(h, target, tol) { var d = Math.abs(h - target) % 360; return Math.min(d, 360 - d) <= tol; }
function lum(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }

t('palette: blue and orange cover -> blue first, orange second', function(){
  var p = artPalette(field([[40, 80, 180, 600], [220, 120, 40, 300], [20, 20, 20, 124]]));
  assert(p && p.length === 4);
  assert(near(hue(p[1]), 222, 15), 'A ' + hue(p[1]));
  assert(near(hue(p[2]), 28, 15), 'B ' + hue(p[2]));
});
t('palette: dark ground, light highlight', function(){
  var p = artPalette(field([[200, 40, 60, 500], [40, 160, 90, 500]]));
  assert(lum(p[0]) < 0.1 && lum(p[3]) > 0.6, JSON.stringify(p));
});
t('palette: one-colored cover gets a neighbour hue', function(){
  var p = artPalette(field([[50, 160, 70, 1024]]));
  var d = Math.abs(hue(p[2]) - hue(p[1]));
  assert(d > 10 && d < 60, d);
});
t('palette: grey or black/white cover -> null', function(){
  assert.strictEqual(artPalette(field([[120, 120, 120, 1024]])), null);
  assert.strictEqual(artPalette(field([[0, 0, 0, 512], [255, 255, 255, 512]])), null);
});
t('palette: values within 0..1', function(){
  var p = artPalette(field([[255, 0, 0, 400], [0, 0, 255, 400]]));
  p.forEach(function(c){ c.forEach(function(v){ assert(v >= 0 && v <= 1, v); }); });
});
t('calm palettes are well formed', function(){
  ART_CALM.forEach(function(p){ assert.strictEqual(p.length, 4); assert(lum(p[0]) < lum(p[3])); });
});

t('character: defaults without data', function(){
  var c = artCharacter(null, 'calm');
  ['warp', 'speed', 'react', 'contrast', 'sat', 'density'].forEach(function(k){ assert(typeof c[k] === 'number' && isFinite(c[k]), k); });
});
t('character: more energy -> more warp and speed', function(){
  var lo = artCharacter({energy: 1, bpm: 90, mood: []}, 'balanced'), hi = artCharacter({energy: 5, bpm: 90, mood: []}, 'balanced');
  assert(hi.warp > lo.warp && hi.speed > lo.speed && hi.density === 1 && lo.density === 0);
});
t('character: faster BPM -> faster flow, absurd BPM ignored', function(){
  assert(artCharacter({bpm: 160}, 'calm').speed > artCharacter({bpm: 70}, 'calm').speed);
  assert.strictEqual(artCharacter({bpm: 900}, 'calm').speed, artCharacter({}, 'calm').speed);
});
t('character: calm mood slows down, dynamics scale the reaction', function(){
  assert(artCharacter({mood: ['relaxed']}, 'calm').speed < artCharacter({mood: []}, 'calm').speed);
  assert(artCharacter(null, 'intense').react > artCharacter(null, 'calm').react);
  assert.strictEqual(artCharacter(null, 'nonsense').react, artCharacter(null, 'calm').react);
});

t('scene: energy and mood pick the landscape', function(){
  assert.strictEqual(artScene(null), 'plain');
  assert.strictEqual(artScene({energy: 2, mood: ['calm']}), 'plain');
  assert.strictEqual(artScene({energy: 5, mood: []}), 'mountains');
  assert.strictEqual(artScene({energy: 2, mood: ['aggressive']}), 'mountains');
  assert.strictEqual(artScene({energy: 2, mood: ['melancholic']}), 'city');
  assert.strictEqual(artScene({energy: 2, mood: [], style: ['Lounge', 'Downtempo']}), 'beach');
  assert.strictEqual(artScene({energy: 3, mood: ['relaxed', 'happy']}), 'beach');
  assert.strictEqual(artScene({energy: 2, mood: [], style: ['Folk', 'Acoustic']}), 'camp');
  assert.strictEqual(artScene({energy: 5, mood: [], style: ['bossa nova']}), 'mountains');
});
t('form: values within 0..1, defaults without data', function(){
  var f = artForm(null);
  ['edge', 'regular', 'fine', 'soft'].forEach(function(k){ assert(f[k] >= 0 && f[k] <= 1, k); });
});
t('form: rock more angular than ambient, ambient softer', function(){
  var rock = artForm({style: ['rock'], energy: 4}), amb = artForm({style: ['ambient'], energy: 2});
  assert(rock.edge > amb.edge + 0.3 && amb.soft > rock.soft + 0.3, JSON.stringify([rock, amb]));
});
t('form: electronic more regular than jazz, classical finer than rock', function(){
  assert(artForm({style: ['techno']}).regular > artForm({style: ['jazz']}).regular + 0.5);
  assert(artForm({style: ['classical']}).fine > artForm({style: ['rock']}).fine + 0.4);
});
t('form: slow melancholic jazz differs clearly from energetic fusion', function(){
  var a = artForm({style: ['jazz'], energy: 1, mood: ['melancholic'], dance: 0.2}),
      b = artForm({style: ['jazz fusion', 'progressive'], energy: 5, mood: ['intense'], dance: 0.7});
  var dist = Math.abs(a.edge - b.edge) + Math.abs(a.soft - b.soft) + Math.abs(a.regular - b.regular);
  assert(dist > 0.8, dist);
});
t('world auto: calm ambient -> abstract, danceable energy -> particles', function(){
  assert.strictEqual(artWorld({style: ['ambient'], energy: 1, mood: ['calm'], voice: 0.6}, true, '', 1), 'fluid');
  assert.strictEqual(artWorld({style: ['house'], energy: 5, mood: ['happy'], dance: 0.95, voice: 0.6}, false, '', 1), 'particles');
});
t('world auto: instrumental melancholic -> landscape, songs with a cover -> album art', function(){
  assert.strictEqual(artWorld({style: ['post-rock'], energy: 2, mood: ['melancholic'], voice: 0.05}, true, '', 1), 'landscape');
  assert.strictEqual(artWorld({style: ['singer-songwriter'], energy: 3, mood: [], voice: 0.95, dance: 0.4}, true, '', 1), 'album');
});
t('world auto: no album art without a readable cover, not twice in a row without analysis, same album same world', function(){
  for (var i = 0; i < 40; i++) {
    assert.notStrictEqual(artWorld({style: ['singer-songwriter'], energy: 3, voice: 0.95}, false, '', i), 'album');
    assert.notStrictEqual(artWorld(null, true, 'fluid', i), 'fluid');
  }
  assert.strictEqual(artWorld(null, true, '', 77), artWorld(null, true, '', 77));
});
t('groups: 32 bands, bass up to about 180 Hz, highs from about 2 kHz', function(){
  var g = artGroups();
  assert.strictEqual(g.length, 32);
  assert.deepStrictEqual(g.slice(0, 8), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.strictEqual(g[8], 1);
  assert.strictEqual(g.indexOf(2), 21);
  for (var i = 1; i < 32; i++) assert(g[i] >= g[i - 1]);
});
t('levels: power summed per group, silence stays -99', function(){
  var g = artGroups(), db = [];
  for (var i = 0; i < 32; i++) db.push(-99);
  assert.deepStrictEqual(artLevels(db, g), [-99, -99, -99]);
  db[0] = -10; db[1] = -10;
  var lv = artLevels(db, g);
  assert(Math.abs(lv[0] - (-10 + 3.01)) < 0.05, lv[0]);
});
t('gain: steady level settles high, much quieter part goes to 0', function(){
  var gn = artGain(), v = 0;
  for (var i = 0; i < 200; i++) v = gn.feed(-12, 25);
  assert(v > 0.9, v);
  assert.strictEqual(gn.feed(-60, 25), 0);
});
t('gain: quiet record also moves after a while', function(){
  var gn = artGain(), v = 0;
  for (var i = 0; i < 2400; i++) v = gn.feed(i % 2 ? -40 : -34, 25);   /* a minute of quiet music */
  assert(v > 0.5, v);
});
t('follow: rises fast, falls slowly', function(){
  var up = artFollow(0, 1, 50, 50, 500), down = artFollow(1, 0, 50, 50, 500);
  assert(up > 0.6 && down > 0.85, up + ' ' + down);
});
t('vu line parsed, broken line -> null', function(){
  var v = artParseVu('-20.1,-12,-21,-13,-30,-40');
  assert.deepStrictEqual(v, {rms: [-20.1, -21], bands: [-30, -40]});
  assert.strictEqual(artParseVu('x,y'), null);
  assert.strictEqual(artParseVu(''), null);
});
t('hash: same text same seed', function(){
  assert.strictEqual(artHash('a|b'), artHash('a|b'));
  assert.notStrictEqual(artHash('a|b'), artHash('a|c'));
});

t('mix: album playback changes per album, a mix holds the choice', function(){
  var m = artMixMem(), t0 = 0, r;
  r = artMixTrack(m, 'A', t0); assert.ok(r.due && !r.mix); artMixChosen(m, 'A', {energy: 2}, t0);
  assert.ok(!artMixTrack(m, 'A', 1).due);
  r = artMixTrack(m, 'B', 2); assert.ok(r.due && !r.mix); artMixChosen(m, 'B', {energy: 2}, 2);
  r = artMixTrack(m, 'C', 3); assert.ok(r.mix && !r.due);             /* second change in a row: mix */
  r = artMixTrack(m, 'D', 4); assert.ok(r.mix && !r.due);
  assert.ok(artMixJump(m, {energy: 4}) && !artMixJump(m, {energy: 3}) && !artMixJump(m, null));
  r = artMixTrack(m, 'E', 2 + ART_MIX_HOLD); assert.ok(r.mix && r.due);
  artMixChosen(m, 'E', {energy: 3}, 2 + ART_MIX_HOLD);
  artMixTrack(m, 'E', 0); r = artMixTrack(m, 'E', 0); assert.ok(!r.mix);   /* 3 tracks of one album: album playback again */
  assert.ok(artMixTrack(m, 'F', 0).due);
});
t('lyrics: lines, verses, the line to show', function(){
  var L = artLrc('[ti:x]\n[00:01.00]One\n[00:03.5]Two\n[00:05.20]Three\n[00:07.00]Four\n[00:09.00]Five\n[00:11.00]\n[00:30.00]Six\n[00:32.00][01:00.00]Again');
  assert.deepStrictEqual(L.map(function(l){ return l.t; }), [1000, 3500, 5200, 7000, 9000, 11000, 30000, 32000, 60000]);
  assert.deepStrictEqual(L.map(function(l){ return l.b; }), [0, 0, 0, 0, 1, 1, 2, 2, 3]);   /* 4 lines, empty line, gap */
  assert.strictEqual(artLyricAt(L, 500), -1);
  assert.strictEqual(L[artLyricAt(L, 3600)].text, 'Two');
  assert.strictEqual(artLyricAt(L, 12000), -1);                       /* empty line: nothing */
  assert.strictEqual(artLyricAt(L, 32000 + ART_LYR_HOLD + 1), -1);   /* held too long */
});
t('lyrics: brightness behind the line, bright spots count', function(){
  assert.strictEqual(artLyricLum([], 1), null);
  assert(artLyricLum(field([[10, 10, 10, 100]]), 1) < 0.1);
  assert(artLyricLum(field([[250, 250, 240, 100]]), 1) > 0.9);
  assert(artLyricLum(field([[10, 10, 10, 70], [240, 240, 240, 30]]), 1) > 0.8);   /* 30 % light: the letters sit on it */
  assert(artLyricLum(field([[10, 10, 10, 90], [240, 240, 240, 10]]), 1) < 0.1);
});
t('lyrics: light line on dark, dark line on light, with a gap against flicker', function(){
  var hi = [0.95, 0.85, 0.6], gr = [0.1, 0.05, 0.02];
  var d = artLyricLook(0.1, false, hi, gr, 0.5), m = artLyricLook(0.55, false, hi, gr, 0.5), l = artLyricLook(0.8, false, hi, gr, 0.5);
  assert(!d.dark && lum(d.color) > 0.8 && d.sh2[3] === 0 && d.glow[3] > 0.3);
  assert(!m.dark && lum(m.color) > 0.8 && m.sh2[3] > 0.5 && m.glow[3] < 0.1 && m.sh[3] > d.sh[3]);   /* stronger dark shadow */
  assert(l.dark && lum(l.color) < 0.2 && lum(l.sh) > 0.85 && l.glow[3] === 0);
  assert(!artLyricLook(0.58, false, hi, gr, 0).dark && artLyricLook(0.58, true, hi, gr, 0).dark);
  assert(!artLyricLook(0.45, true, hi, gr, 0).dark);
  assert(!artLyricLook(null, false, hi, gr, 0).dark);
});
t('lyrics: the place changes with every verse, never twice in a row', function(){
  for (var s = 0; s < 30; s++) {
    var prev = -1;
    for (var b = 0; b < 12; b++) {
      var p = artLyricSpot(b, 'track' + s);
      assert.ok(p.k !== prev && p.x > 0 && p.y > 0); prev = p.k;
      assert.deepStrictEqual(p, artLyricSpot(b, 'track' + s));
    }
  }
});
t('artWorld: the new worlds come up for fitting music', function(){
  assert.strictEqual(artWorld({style: ['techno'], energy: 4, mood: ['dark'], dance: 0.6, voice: 0.05}, false, '', 1), 'topo');
  assert.strictEqual(artWorld({style: ['ambient', 'drone'], energy: 1, mood: ['dreamy'], voice: 0.02}, true, '', 1), 'aurora');
  assert.strictEqual(artWorld({style: ['jazz', 'bossa nova'], energy: 3, mood: ['relaxed'], dance: 0.4, voice: 0.5}, true, '', 1), 'brush');
});
t('album art: cover, slowly into a style, over into the next, back to the cover', function(){
  var n = 3, L = artAlbumCycle(n);
  assert.strictEqual(L, 20 + 36 + 90 + 24);
  assert.deepStrictEqual(artAlbumPhase(5, n), {i: 0, j: 0, mix: 0, amt: 0});
  var r = artAlbumPhase(29, n); assert.ok(r.amt > 0.3 && r.amt < 0.7);
  assert.deepStrictEqual(artAlbumPhase(50, n), {i: 0, j: 0, mix: 0, amt: 1});
  r = artAlbumPhase(20 + 18 + 30 + 6, n); assert.strictEqual(r.i, 0); assert.strictEqual(r.j, 1); assert.ok(Math.abs(r.mix - 0.5) < 1e-9);
  r = artAlbumPhase(20 + 18 + 30 + 12 + 30 + 12 + 10, n); assert.strictEqual(r.i, 2); assert.strictEqual(r.amt, 1);
  r = artAlbumPhase(L - 0.01, n); assert.ok(r.amt < 0.01);
});
t('album art: four cycles show all ten styles, lively music starts with lively ones', function(){
  var calm = 0, lively = 0;
  for (var s = 0; s < 40; s++) {
    [{energy: 1, dance: 0.1}, {energy: 5, dance: 0.9}, null].forEach(function(info){
      var all = [4, 5, 6, 7].reduce(function(a, c){ return a.concat(artAlbumStyles(info, 'alb' + s, c)); }, []);
      var uniq = all.filter(function(x, i){ return all.indexOf(x) === i; }).sort(function(a, b){ return a - b; });
      assert.deepStrictEqual(uniq, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      assert.deepStrictEqual(all.slice(0, 9).slice().sort().join(), all.slice(0, 9).filter(function(x, i){ return all.indexOf(x) === i; }).sort().join());
    });
    artAlbumStyles({energy: 1, dance: 0.1}, 'alb' + s, 0).forEach(function(x){ if (ART_ALB_CALM.indexOf(x) >= 0) calm++; });
    artAlbumStyles({energy: 5, dance: 0.9}, 'alb' + s, 0).forEach(function(x){ if (ART_ALB_LIVELY.indexOf(x) >= 0) lively++; });
  }
  assert.ok(calm > 80 && lively > 80, calm + ' ' + lively);
});
t('artWorld: worlds left out are never chosen', function(){
  var info = {style: ['techno'], energy: 4, mood: ['dark'], dance: 0.6, voice: 0.05};
  assert.notStrictEqual(artWorld(info, false, '', 1, ['topo']), 'topo');
  for (var s = 0; s < 30; s++) {
    var w = artWorld(null, true, '', s, ['fluid', 'album', 'ink']);
    assert.ok(['fluid', 'album', 'ink'].indexOf(w) < 0, w);
  }
  assert.strictEqual(artWorld(info, true, 'glass', 1, ART_WORLDS_AUTO.filter(function(w){ return w !== 'glass'; })), 'glass');
});
t('artAuroraTint: green most often, calm leans to blue, energetic to red, stable per seed', function(){
  var n = [0, 0, 0, 0], calm = [0, 0, 0, 0], hot = [0, 0, 0, 0];
  for (var s = 0; s < 1000; s++) {
    n[artAuroraTint({energy: 3}, s)]++;
    calm[artAuroraTint({energy: 1, mood: ['calm']}, s)]++;
    hot[artAuroraTint({energy: 5, mood: ['epic']}, s)]++;
  }
  assert(n[0] > n[1] && n[0] > n[2] && n[0] > n[3], 'green first ' + n);
  assert(calm[2] > n[2] * 2, 'calm: more blue ' + calm);
  assert(hot[1] > n[1] * 2, 'energetic: more red ' + hot);
  assert.strictEqual(artAuroraTint({energy: 3}, 77), artAuroraTint({energy: 3}, 77));
  assert.strictEqual(ART_AURORA.length, 4);
});
t('artMixInfo and artTrackKey', function(){
  var i = artMixInfo({moods: ['dreamy'], emin: 1, emax: 2, styles: ['ambient']});
  assert.strictEqual(i.energy, 2); assert.strictEqual(i.mood[0], 'dreamy'); assert.strictEqual(i.style[0], 'ambient');
  assert.strictEqual(artMixInfo(null), null);
  assert.strictEqual(artTrackKey(' Pink  Floyd', 'Time '), artTrackKey('pink floyd', 'TIME'));
});
t('artWorld: the last three worlds get a penalty, rock no longer mostly geometric', function(){
  for (var k = 0; k < 40; k++) {
    var w = artWorld(null, true, ['fluid', 'geometric', 'ink'], k);
    assert(['fluid', 'geometric', 'ink'].indexOf(w) < 0, w);
  }
  var n = 0, recent = [];
  for (k = 0; k < 400; k++) {
    var h = artHash('r' + k);
    w = artWorld({style: [['rock'], ['indie', 'pop'], ['hard rock']][h % 3], energy: 1 + (h >>> 3) % 5, mood: [], dance: ((h >>> 6) % 10) / 10, voice: ((h >>> 9) % 10) / 10}, true, recent, h, []);
    recent = [w].concat(recent).slice(0, 3);
    if (w === 'geometric') n++;
  }
  assert(n < 400 * 0.32, 'geometric ' + n);
});
t('artGeoLayout: all three layouts appear, regular music leans to grid and kaleidoscope', function(){
  var reg = [0, 0, 0], free = [0, 0, 0];
  for (var k = 0; k < 997; k++) { reg[artGeoLayout({regular: 0.95, edge: 0.6}, k)]++; free[artGeoLayout({regular: 0.05, edge: 0.2}, k)]++; }
  assert(reg[0] > 0 && reg[1] > 0 && reg[2] > 0 && free[1] > 0, reg + ' ' + free);
  assert(free[1] > reg[1] * 2, 'spiral for free music ' + reg + ' ' + free);
  assert.strictEqual(artGeoLayout(null, 5), artGeoLayout(null, 5));
});
t('artWorld: camera flight needs a cover and leans to calm, cinematic music', function(){
  var calm = {style: ['ambient', 'cinematic'], energy: 1, mood: ['dreamy'], dance: 0.2, voice: 0.1};
  for (var sd = 0; sd < 40; sd++) assert.notStrictEqual(artWorld(calm, false, '', sd), 'depth');
  var n = 0;
  for (sd = 0; sd < 40; sd++) if (artWorld(calm, true, ['aurora', 'landscape'], sd, ['album']) === 'depth') n++;
  assert.ok(n > 0, 'depth chosen ' + n);
});
t('artWorld: fireplace for calm acoustic music', function(){
  var n = 0;
  for (var sd = 0; sd < 40; sd++) if (artWorld({style: ['acoustic', 'singer-songwriter'], energy: 1, mood: ['calm'], dance: 0.2, voice: 0.8}, false, ['brush', 'ink'], sd) === 'fire') n++;
  assert.ok(n > 0, 'fire chosen ' + n);
});
if (fail) { console.log(fail + ' failed'); process.exit(1); }
