/* Xplorio Art (web/art.html): the pure parts, without page or WebGL, testable with tests/art.test.js.
   - artPalette(pixels): four colors from a small copy of the cover (dark ground, two colors, highlight)
   - artCharacter(info): how a track moves, from Essentia's energy, BPM and mood (tag service /moodtags)
   - artGroups / artLevels: the 32 spectrum bands of /vu?spec=1 (tags/vumeter.js) as bass, mids, highs 0..1
   - artGain: slow automatic gain, so quiet and loud records move alike
   - artFollow: smoothing with separate rise and fall time
   These are design choices, not a detection of instruments or emotions.
   Classic script, ES5, shared global scope (like the other web/js files). */

/* tags/vumeter.js: SPEC_BANDS bands spaced on a log scale from SPEC_LO to SPEC_HI Hz */
var ART_SPEC = {bands: 32, lo: 40, hi: 16000};
var ART_BASS_HZ = 180, ART_MID_HZ = 2000;      /* band whose middle lies below: bass, below the second: mids, above: highs */

/* calm palettes for the time without music (and covers without color): [ground, color, color, highlight], 0..1 */
var ART_CALM = [
  [[0.03, 0.05, 0.10], [0.10, 0.25, 0.42], [0.36, 0.22, 0.48], [0.85, 0.62, 0.45]],   /* dusk */
  [[0.02, 0.07, 0.07], [0.05, 0.30, 0.32], [0.18, 0.42, 0.30], [0.80, 0.78, 0.55]],   /* lagoon */
  [[0.08, 0.04, 0.05], [0.42, 0.14, 0.18], [0.60, 0.32, 0.16], [0.95, 0.75, 0.50]],   /* ember */
  [[0.04, 0.04, 0.08], [0.22, 0.20, 0.45], [0.10, 0.36, 0.52], [0.70, 0.80, 0.95]],   /* night */
  [[0.05, 0.06, 0.04], [0.30, 0.34, 0.16], [0.46, 0.30, 0.12], [0.90, 0.84, 0.62]]    /* moss */
];

/* FNV-1a, for a seed per album that stays the same */
function artHash(s) {
  s = String(s || '');
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) % 4294967296; }
  return h >>> 0;
}

function artClamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

function artRgb2hsl(r, g, b) {
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
  if (d > 0) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, s, l];
}
function artHsl2rgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return [r + m, g + m, b + m];
}

/* RGBA pixel list (e.g. 32×32 from a canvas) -> [ground, color A, color B, highlight] (0..1) or null when the cover
   has hardly any color (grey, black and white). Hues are counted in 12 sectors, weighted by saturation; the two strongest
   sectors far enough apart give the colors, the ground is a dark version of the first, the highlight a light one of the
   second. Colors are kept within a range that looks good large on a TV (not too pale, not neon). */
function artPalette(px) {
  var bins = [], i;
  for (i = 0; i < 12; i++) bins.push({w: 0, h: 0, hx: 0, hy: 0, s: 0, l: 0});
  var total = 0, colored = 0;
  for (i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    total++;
    var hsl = artRgb2hsl(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255);
    if (hsl[1] < 0.18 || hsl[2] < 0.08 || hsl[2] > 0.94) continue;
    colored++;
    var w = hsl[1] * (1 - Math.abs(hsl[2] - 0.5)), b = bins[Math.floor(hsl[0] / 30) % 12], a = hsl[0] * Math.PI / 180;
    b.w += w; b.hx += Math.cos(a) * w; b.hy += Math.sin(a) * w; b.s += hsl[1] * w; b.l += hsl[2] * w;
  }
  if (total < 16 || colored < total * 0.08) return null;
  var order = bins.map(function(b, k){ return {k: k, b: b}; }).filter(function(x){ return x.b.w > 0; })
    .sort(function(x, y){ return y.b.w - x.b.w; });
  function col(b) {
    var h = Math.atan2(b.hy, b.hx) * 180 / Math.PI;
    return {h: (h + 360) % 360, s: b.s / b.w, l: b.l / b.w};
  }
  var first = col(order[0].b), second = null;
  for (i = 1; i < order.length; i++) {
    var c = col(order[i].b), d = Math.abs(c.h - first.h) % 360;
    if (Math.min(d, 360 - d) >= 35 && order[i].b.w >= order[0].b.w * 0.12) { second = c; break; }
  }
  if (!second) second = {h: first.h + 28, s: first.s * 0.85, l: first.l};     /* one-colored cover: a neighbour hue */
  var sA = artClamp(first.s, 0.35, 0.75), sB = artClamp(second.s, 0.30, 0.70);
  return [
    artHsl2rgb(first.h, sA * 0.6, 0.06),
    artHsl2rgb(first.h, sA, artClamp(first.l, 0.28, 0.48)),
    artHsl2rgb(second.h, sB, artClamp(second.l, 0.32, 0.55)),
    artHsl2rgb(second.h, sB * 0.7, 0.78)
  ];
}

/* /moodtags result ({mood: [...], energy 1-5 or null, bpm or null}, may be null) and dynamics ('calm', 'balanced',
   'intense') -> {warp (shape distortion), speed (flow), react (how much the audio moves it), contrast, sat,
   density 0..1 (finer grid, more points)}.
   BPM only sets the long-term tempo (no beat detection); without data: calm defaults */
var ART_DYN = {calm: 0.55, balanced: 1, intense: 1.6};
function artCharacter(info, dyn) {
  info = info || {};
  var mood = info.mood || [], e = typeof info.energy === 'number' ? artClamp(info.energy, 1, 5) : 2.5;
  var bpm = typeof info.bpm === 'number' && info.bpm > 40 && info.bpm < 220 ? info.bpm : 100;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  var k = ART_DYN[dyn] || ART_DYN.calm;
  var c = {
    warp: 2.2 + 0.35 * (e - 1),
    speed: 0.6 * Math.sqrt(bpm / 100) * (0.8 + 0.1 * e),
    react: k,
    contrast: 1.0,
    sat: 1.0,
    density: (e - 1) / 4
  };
  if (has(['calm', 'relaxed', 'melancholic', 'sad'])) { c.speed *= 0.75; c.sat *= 0.85; c.contrast *= 0.92; }
  if (has(['happy', 'uplifting'])) { c.sat *= 1.1; c.contrast *= 1.04; }
  if (has(['dark', 'aggressive', 'intense'])) { c.contrast *= 1.12; c.warp += 0.4; }
  c.speed *= 0.6 + 0.4 * k;
  return c;
}

/* landscape scene for ?scene=auto, from Essentia's values (not from the genre, which is often imprecise):
   much energy or a hard mood -> mountains, a dark or melancholic mood -> city at night, else the wide plain */
function artScene(info) {
  info = info || {};
  var mood = info.mood || [], e = typeof info.energy === 'number' ? info.energy : null;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  if ((e !== null && e >= 4) || has(['aggressive', 'intense'])) return 'mountains';
  if (has(['dark', 'melancholic', 'sad'])) return 'city';
  return 'plain';
}

/* form language for the style "geometric", from several properties together (never one look per genre):
   info = /moodtags result {style: [...] strongest first, mood, energy, dance 0..1, voice 0..1}
   -> {edge (0 organic, rounded .. 1 angular), regular (0 free, asymmetric .. 1 strict repetition),
       fine (filigree lines and layering), soft (transparent, flowing fills)}, each 0..1.
   Styles push in a direction (the first counts fully, later ones less), energy, mood, danceability and an
   instrumental sound shift further. So a slow melancholic jazz piece and fast energetic fusion end up far apart */
var ART_FORM_STYLES = [
  [/ambient|atmospheric|chillout|downtempo|shoegaze|post-rock|cinematic|lo-fi|dub\b/, {soft: 0.8, edge: -0.3, regular: -0.1}],
  [/jazz|bop|soul|funk|bossa|r&b|groovy|smooth|psychedelic|experimental|avant-garde/, {edge: -0.45, regular: -0.6, fine: 0.1}],
  [/rock|metal|heavy|punk|industrial|noise|raw|driving|grunge/, {edge: 0.75, soft: -0.4, fine: -0.1}],
  [/electronic|techno|house|minimal|trance|dance|drum and bass|dubstep|breakbeat|disco|rhythmic|hip-hop/, {regular: 0.8, edge: 0.3}],
  [/classical|baroque|orchestral|soundtrack|acoustic|folk|singer-songwriter/, {fine: 0.8, soft: 0.2, regular: 0.2, edge: -0.1}]
];
function artForm(info) {
  info = info || {};
  var f = {edge: 0.4, regular: 0.5, fine: 0.35, soft: 0.4}, w = [1, 0.6, 0.4, 0.3];
  function push(d, k) { Object.keys(d).forEach(function(x){ f[x] += d[x] * k; }); }
  (info.style || []).slice(0, 4).forEach(function(st, i){
    for (var j = 0; j < ART_FORM_STYLES.length; j++) if (ART_FORM_STYLES[j][0].test(String(st).toLowerCase())) { push(ART_FORM_STYLES[j][1], w[i] * 0.6); break; }
  });
  if (typeof info.energy === 'number') { var e = (artClamp(info.energy, 1, 5) - 3) / 2; push({edge: 0.25, soft: -0.3, regular: 0.1}, e); }
  var mood = info.mood || [];
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  if (has(['calm', 'relaxed', 'melancholic', 'sad'])) push({soft: 0.3, edge: -0.2}, 1);
  if (has(['aggressive', 'intense', 'dark'])) push({edge: 0.3, soft: -0.15}, 1);
  if (has(['happy', 'uplifting'])) push({regular: 0.1, fine: 0.05}, 1);
  if (typeof info.dance === 'number') push({regular: 0.4}, info.dance - 0.5);
  if (typeof info.voice === 'number') push({fine: 0.25}, 0.5 - info.voice);
  Object.keys(f).forEach(function(x){ f[x] = artClamp(f[x], 0, 1); });
  return f;
}

/* art world for "auto", chosen once per album from several properties (never one world per genre):
   info = /moodtags result (may be null), hasCover = a cover from the own library (readable), prev = the world of the
   album before (not twice in a row if another fits nearly as well), seed = artHash of the album (small tie-break, so the
   choice stays the same for the same album). Without any analysis: by the seed, so albums still vary.
   Leanings: soft and calm -> abstract (fluid); strict rhythm or hard edges -> geometric; much energy and danceable ->
   particles; instrumental, cinematic or melancholic -> landscape; a readable cover with songs (voice) -> album art */
var ART_WORLDS_AUTO = ['fluid', 'geometric', 'particles', 'landscape', 'album'];
function artWorld(info, hasCover, prev, seed) {
  seed = seed >>> 0;
  var known = info && (info.energy != null || (info.mood || []).length || (info.style || []).length);
  if (!known) {
    var pool = ART_WORLDS_AUTO.filter(function(w){ return (hasCover || w !== 'album') && w !== prev; });
    return pool[seed % pool.length];
  }
  var f = artForm(info), mood = info.mood || [];
  var e = typeof info.energy === 'number' ? (artClamp(info.energy, 1, 5) - 1) / 4 : 0.5;
  var dance = typeof info.dance === 'number' ? info.dance : 0.5, voice = typeof info.voice === 'number' ? info.voice : 0.5;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  var styles = (info.style || []).join(' ').toLowerCase();
  var sc = {
    fluid: 0.6 * f.soft + 0.3 * (1 - e) + (has(['calm', 'relaxed']) ? 0.2 : 0),
    geometric: 0.5 * Math.max(f.regular, f.edge) + 0.2 * e + (/electronic|techno|house|minimal|rock|metal|industrial/.test(styles) ? 0.15 : 0),
    particles: 0.45 * e + 0.35 * dance + (has(['happy', 'uplifting', 'party']) ? 0.15 : 0),
    landscape: 0.45 * (1 - voice) + 0.25 * f.fine + (has(['melancholic', 'sad', 'dark']) ? 0.2 : 0) +
               (/cinematic|post-rock|soundtrack|ambient|classical|orchestral/.test(styles) ? 0.15 : 0),
    album: hasCover ? 0.3 + 0.35 * voice + (/singer-songwriter|soul|r&b|pop|folk|indie/.test(styles) ? 0.1 : 0) : -1
  };
  var best = null, bestV = -9;
  ART_WORLDS_AUTO.forEach(function(w, i){
    var v = sc[w] + ((seed >>> (i * 3)) & 7) / 7 * 0.08 - (w === prev ? 0.12 : 0);
    if (v > bestV) { bestV = v; best = w; }
  });
  return best;
}

/* band index -> 0 bass, 1 mids, 2 highs (by the band's middle frequency) */
function artGroups(spec) {
  spec = spec || ART_SPEC;
  var g = [];
  for (var i = 0; i < spec.bands; i++) {
    var mid = spec.lo * Math.pow(spec.hi / spec.lo, (i + 0.5) / spec.bands);
    g.push(mid < ART_BASS_HZ ? 0 : mid < ART_MID_HZ ? 1 : 2);
  }
  return g;
}

/* band values in dB (a full-scale sine about 0, silence -99) -> [bass, mids, highs] in dB (power summed per group) */
function artLevels(db, groups) {
  var p = [0, 0, 0];
  for (var i = 0; i < db.length && i < groups.length; i++) if (db[i] > -99) p[groups[i]] += Math.pow(10, db[i] / 10);
  return p.map(function(x){ return x > 1e-10 ? 10 * Math.log(x) / Math.LN10 : -99; });
}

/* automatic gain per group: a slowly falling reference follows the loud parts; a value in dB -> 0..1 relative to it
   (RANGE dB below the reference is 0). Holds quiet and loud records alike, without pumping within a song */
var ART_RANGE = 30;
function artGain() {
  var ref = -20;
  return {
    feed: function(dbv, dtMs) {
      if (dbv > ref) ref += (dbv - ref) * Math.min(1, dtMs / 400);              /* rises within about half a second */
      else ref -= Math.min(ref - dbv, 1.2 * dtMs / 1000);                        /* falls about 1.2 dB per second */
      if (ref < -45) ref = -45;
      return artClamp((dbv - ref + ART_RANGE) / ART_RANGE, 0, 1);
    },
    ref: function(){ return ref; }
  };
}

/* smoothing: towards the target with a rise and a fall time constant (ms) */
function artFollow(prev, target, dtMs, riseMs, fallMs) {
  var tau = target > prev ? riseMs : fallMs;
  return prev + (target - prev) * (1 - Math.exp(-dtMs / Math.max(1, tau)));
}

/* the line of /vu?spec=1 ("rmsL,peakL,rmsR,peakR,b0,…,b31") -> {rms: [L, R], bands: [...]} or null */
function artParseVu(line) {
  var v = String(line || '').split(',').map(Number);
  if (v.length < 4 || v.some(isNaN)) return null;
  return {rms: [v[0], v[2]], bands: v.slice(4)};
}


/* Mixes: tracks from changing albums. Per album the picture would change with every track, so in a mix the place,
   the art world and the landscape stay and change only after ART_MIX_HOLD, or when the energy jumps by 2 or more.
   A mix starts when the album changes on two tracks in a row and ends after 3 tracks in a row from one album.
   mem = {last: album of the last track, changed, mix, run, chosen: album of the last choice, at: ms, energy}. */
var ART_MIX_HOLD = 20 * 60 * 1000;
function artMixMem() { return {last: null, changed: false, mix: false, run: 0, chosen: null, at: 0, energy: null}; }
function artMixTrack(mem, album, now) {
  var change = mem.last !== null && album !== mem.last;
  if (change) { if (mem.changed) mem.mix = true; mem.run = 1; }
  else if (++mem.run >= 3) mem.mix = false;
  mem.changed = change; mem.last = album;
  return {mix: mem.mix, due: mem.chosen === null || (mem.mix ? now - mem.at >= ART_MIX_HOLD : album !== mem.chosen)};
}
function artMixJump(mem, info) {
  return !!(info && info.energy != null && mem.energy != null && Math.abs(info.energy - mem.energy) >= 2);
}
function artMixChosen(mem, album, info, now) {
  mem.chosen = album; mem.at = now; mem.energy = info && info.energy != null ? info.energy : null;
}
