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

/* the drive on the country road: the pace as a real speed. uT runs at flow units per second, the road moves 14 m per
   unit. Energy sets the speed (1: ~45 km/h, 3: ~70, 4: ~80, 5: ~90), the BPM nudges it a little, the mids still
   speed up and slow down gently; never above 100 km/h, the limit on a German country road. Takes the smoothed flow,
   returns the flow for the road */
var ART_ROAD_MAX = 100 / 3.6 / 14;
function artRoadFlow(info, flowS, speed) {
  info = info || {};
  var e = typeof info.energy === 'number' ? artClamp(info.energy, 1, 5) : 2.5;
  var bpm = typeof info.bpm === 'number' && info.bpm > 40 && info.bpm < 220 ? info.bpm : 100;
  var v = (9 + 3.5 * e) * Math.pow(bpm / 100, 0.25);   /* m/s */
  return Math.min(ART_ROAD_MAX, flowS * v / 14 / Math.max(0.05, speed || 0.5));
}

/* landscape scene for ?scene=auto, from Essentia's values (not from the genre, which is often imprecise):
   much energy or a hard mood -> mountains, a dark or melancholic mood -> city at night, lounge, chillout, bossa and
   the like or a relaxed and happy mood -> the beach at sunset, folk, country and acoustic songs -> the campfire,
   else the wide plain */
function artScene(info) {
  info = info || {};
  var mood = info.mood || [], e = typeof info.energy === 'number' ? info.energy : null;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  if ((e !== null && e >= 4) || has(['aggressive', 'intense'])) return 'mountains';
  if (has(['dark', 'melancholic', 'sad'])) return 'city';
  if (/folk|country|americana|acoustic|singer-songwriter/.test((info.style || []).join(' ').toLowerCase())) return 'camp';
  var styles = (info.style || []).join(' ').toLowerCase();
  if (/lounge|chill|downtempo|bossa|latin|reggae|tropical|balearic|smooth jazz|nu jazz|exotica/.test(styles) ||
      (has(['relaxed', 'calm']) && has(['happy', 'uplifting']))) return 'beach';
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
   particles; instrumental, cinematic or melancholic -> landscape; a readable cover with songs (voice) -> album art;
   a readable cover with calm, cinematic or dreamy music -> camera flight (depth); a readable cover with lively music
   -> pieces; psychedelic, progressive, trance, IDM, space or fusion -> fractal */
var ART_WORLDS_AUTO = ['fluid', 'geometric', 'particles', 'landscape', 'album', 'depth', 'ink', 'aurora', 'topo', 'glass', 'brush', 'fire', 'fractal', 'pieces'];
var ART_COVER_WORLDS = ['album', 'depth', 'pieces'];   /* need a readable cover */
function artWorld(info, hasCover, prev, seed, skip) {
  seed = seed >>> 0; skip = skip || [];
  var recent = Array.isArray(prev) ? prev : prev ? [prev] : [];   /* newest first: the last three worlds get a penalty */
  prev = recent[0] || '';
  var worlds = ART_WORLDS_AUTO.filter(function(w){ return skip.indexOf(w) < 0; });
  if (!worlds.length) worlds = ART_WORLDS_AUTO;
  var known = info && (info.energy != null || (info.mood || []).length || (info.style || []).length);
  if (!known) {
    var pool = worlds.filter(function(w){ return (hasCover || ART_COVER_WORLDS.indexOf(w) < 0) && recent.slice(0, 3).indexOf(w) < 0; });
    if (!pool.length) pool = worlds.filter(function(w){ return (hasCover || ART_COVER_WORLDS.indexOf(w) < 0) && w !== prev; });
    if (!pool.length) pool = worlds;
    return pool[seed % pool.length];
  }
  var f = artForm(info), mood = info.mood || [];
  var e = typeof info.energy === 'number' ? (artClamp(info.energy, 1, 5) - 1) / 4 : 0.5;
  var dance = typeof info.dance === 'number' ? info.dance : 0.5, voice = typeof info.voice === 'number' ? info.voice : 0.5;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  var styles = (info.style || []).join(' ').toLowerCase();
  var sc = {
    fluid: 0.5 * f.soft + 0.25 * (1 - e) + (has(['calm', 'relaxed']) ? 0.15 : 0) + (/rock|pop|indie|alternative|grunge/.test(styles) ? 0.15 : 0),
    geometric: 0.5 * (f.regular + f.edge) / 2 + 0.2 * e + (/electronic|techno|house|minimal|metal|industrial/.test(styles) ? 0.15 : 0),
    particles: 0.45 * e + 0.35 * dance + (has(['happy', 'uplifting', 'party']) ? 0.15 : 0),
    landscape: 0.45 * (1 - voice) + 0.25 * f.fine + (has(['melancholic', 'sad', 'dark']) ? 0.2 : 0) +
               (/cinematic|post-rock|soundtrack|ambient|classical|orchestral/.test(styles) ? 0.15 : 0),
    album: hasCover ? 0.3 + 0.35 * voice + (/singer-songwriter|soul|r&b|pop|folk|indie/.test(styles) ? 0.1 : 0) : -1,
    depth: hasCover ? 0.3 + 0.25 * (1 - e) + 0.15 * f.fine + (/ambient|cinematic|soundtrack|post-rock|dream pop|shoegaze|trip hop/.test(styles) ? 0.2 : 0) +
           (has(['dreamy', 'relaxed']) ? 0.1 : 0) : -1,
    ink: 0.45 * f.soft + 0.25 * (1 - e) + (has(['sad', 'melancholic', 'dark']) ? 0.1 : 0) +
         (/piano|singer-songwriter|chamber|modern classical|neoclassical/.test(styles) ? 0.35 : 0) +
         (/rock|pop|indie|alternative|grunge/.test(styles) ? 0.15 : 0),
    aurora: 0.35 * (1 - voice) + 0.25 * (1 - e) + (/ambient|chill|downtempo|new age|space|drone|trance/.test(styles) ? 0.35 : 0) +
            (has(['dreamy', 'relaxed']) ? 0.1 : 0),
    topo: 0.3 * e + 0.3 * f.regular + (/electronic|techno|idm|post-punk|industrial|krautrock|synth/.test(styles) ? 0.35 : 0),
    glass: 0.35 * f.fine + 0.2 * (1 - e) + (/classical|choral|baroque|organ|sacred|gospel|chamber/.test(styles) ? 0.35 : 0),
    brush: 0.3 * f.soft + 0.2 * (1 - dance) + 0.1 * e + (/jazz|blues|folk|impressionis|bossa|piano/.test(styles) ? 0.35 : 0),
    fire: 0.35 * (1 - e) + 0.2 * f.soft + (/acoustic|singer-songwriter|folk|country|americana|blues|christmas|holiday/.test(styles) ? 0.4 : 0) +
          (has(['calm', 'relaxed', 'romantic']) ? 0.1 : 0),
    fractal: 0.25 * f.fine + 0.15 * e + 0.15 * (1 - voice) +
             (/psychedeli|progressive|trance|idm|space|experimental|fusion|krautrock|downtempo/.test(styles) ? 0.35 : 0) +
             (/psychedeli/.test(styles) ? 0.15 : 0) + (has(['dreamy']) ? 0.1 : 0),
    pieces: hasCover ? 0.25 + 0.25 * e + 0.15 * dance + (/rock|punk|hip hop|rap|electronic|pop/.test(styles) ? 0.1 : 0) : -1
  };
  var best = null, bestV = -9;
  worlds.forEach(function(w){
    var i = ART_WORLDS_AUTO.indexOf(w);
    var r = recent.slice(0, 3).indexOf(w);
    var v = sc[w] + ((seed >>> ((i * 3) % 29)) & 7) / 7 * 0.08 - (r < 0 ? 0 : [0.14, 0.09, 0.05][r]);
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

/* Lyrics (optional): synchronized lines from LRCLIB, one line at a time. artLrc(text) -> [{t: ms, text, b: block}].
   A block is a verse: it starts after an empty line, a gap of ART_LYR_GAP or 4 lines; with each block the line moves
   to another place on the screen (artLyricSpot). */
var ART_LYR_GAP = 7000, ART_LYR_HOLD = 9000;
var ART_LYR_SPOTS = [                                     /* x, y (centre of the line, 0..1), alignment; bottom left stays */
  [0.5, 0.76, 'center'], [0.32, 0.28, 'left'], [0.68, 0.64, 'right'], [0.5, 0.2, 'center'],   /* free for the title */
  [0.66, 0.36, 'right'], [0.36, 0.5, 'left'], [0.5, 0.48, 'center'], [0.7, 0.8, 'right']
];
function artLrc(text) {
  var out = [], re = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  String(text || '').split(/\r?\n/).forEach(function(raw){
    var m, times = [];
    re.lastIndex = 0;
    while ((m = re.exec(raw)) !== null) {
      var f = m[3] || '0', ms = f.length === 1 ? +f * 100 : f.length === 2 ? +f * 10 : +f.slice(0, 3);
      times.push(+m[1] * 60000 + +m[2] * 1000 + ms);
    }
    var txt = raw.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    times.forEach(function(t){ out.push({t: t, text: txt}); });
  });
  out.sort(function(a, b){ return a.t - b.t; });
  var b = 0, n = 0;
  for (var i = 0; i < out.length; i++) {
    var prev = out[i - 1];
    if (prev && (!prev.text || out[i].t - prev.t > ART_LYR_GAP || n >= 4)) { b++; n = 0; }
    if (out[i].text) n++;
    out[i].b = b;
  }
  return out;
}
/* key of a track for the lyrics offset, the same as Xplorio's (web/js/lyrics.js lyrKeyOf) */
function artLyrKey(artist, title) {
  function k(s) { s = String(s || ''); if (s.normalize) s = s.normalize('NFKD'); return s.replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  return k(artist) + '|' + k(title);
}
/* index of the line to show at pos (ms) or -1: none yet, an empty line, or held too long (instrumental part) */
function artLyricAt(lines, pos) {
  var i = -1;
  for (var k = 0; k < lines.length && lines[k].t <= pos; k++) i = k;
  if (i < 0 || !lines[i].text || pos - lines[i].t > ART_LYR_HOLD) return -1;
  return i;
}
/* place of a block: from the seed of the track, never the same place twice in a row -> {x, y, align} */
function artLyricSpot(block, seed) {
  var n = ART_LYR_SPOTS.length, k = -1;
  for (var b = 0; b <= block; b++) {                       /* each block from the one before: never twice in a row */
    var j = artHash(seed + ':' + b) % n;
    if (j === k) j = (j + 1 + artHash(seed + '+' + b) % (n - 1)) % n;
    k = j;
  }
  var s = ART_LYR_SPOTS[k];
  return {x: s[0], y: s[1], align: s[2], k: k};
}

/* Lyrics on a light background. artLyricLum(px, step): brightness behind the line from RGBA bytes (every step-th
   pixel), the 80th percentile of the luminance (0..1): bright spots behind the letters count, not the average with
   the dark rest. artLyricLook(lum, dark, hi, ground, bass) -> {dark, color, sh, sh2, glow}, each [r, g, b, a] 0..1:
   on a dark ground the light line as before (palette highlight, shadow from the ground color, soft white glow); the
   brighter the ground, the darker and tighter the shadow and the less glow; on a light ground a dark line (the hue of
   the highlight) with a light halo. dark: the look so far, the switch has a gap so the line does not flicker. */
var ART_LYR_DARK_ON = 0.62, ART_LYR_DARK_OFF = 0.5;
function artLyricLum(px, step) {
  var bins = new Array(32), n = 0, i, s = Math.max(1, step || 1) * 4;
  for (i = 0; i < 32; i++) bins[i] = 0;
  for (i = 0; i + 2 < px.length; i += s) {
    var y = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    bins[Math.min(31, Math.floor(y * 32))]++; n++;
  }
  if (!n) return null;
  var want = n * 0.8, sum = 0;
  for (i = 0; i < 32; i++) { sum += bins[i]; if (sum >= want) return (i + 0.5) / 32; }
  return 1;
}
function artLyricLook(lum, dark, hi, ground, bass) {
  lum = lum == null || !(lum >= 0) ? 0 : Math.min(1, lum);
  dark = dark ? lum > ART_LYR_DARK_OFF : lum > ART_LYR_DARK_ON;
  var hl = artRgb2hsl(hi[0], hi[1], hi[2]);
  if (dark) return {dark: true, color: artHsl2rgb(hl[0], Math.min(hl[1], 0.5), 0.12).concat(0.95),
                    sh: artHsl2rgb(hl[0], Math.min(hl[1], 0.3), 0.94).concat(0.75), sh2: [1, 1, 1, 0.5], glow: [1, 1, 1, 0]};
  var k = Math.max(0, Math.min(1, (lum - 0.3) / 0.3));   /* 0 dark ground .. 1 almost light: more shadow, less glow */
  var g = (80 / 255) * (1 - k);
  return {dark: false, color: artHsl2rgb(hl[0], Math.min(hl[1], 0.45), 0.9).concat(0.95),
          sh: [ground[0] * g, ground[1] * g, ground[2] * g, 0.75 + 0.2 * k], sh2: [0, 0, 0, 0.75 * k],
          glow: [1, 1, 1, (0.25 + 0.35 * Math.min(1, bass || 0)) * (1 - k)]};
}

/* Living Album Art: the cover turns step by step into paintings. Styles (index in the shader): 0 impressionism,
   1 expressionism, 2 cubism, 3 pointillism, 4 op art, 5 pop art, 6 watercolor, 7 Warhol grid, 8 comic, 9 mosaic. One cycle: the cover as it is (ART_ALB.plain s),
   slowly into a first style (ramp), held (hold), then over (cross) into the next ones, at the end slowly back.
   artAlbumPhase(sec, n) -> {i: style slot (0..n-1), j: next slot, mix: 0..1 from i to j, amt: 0 cover .. 1 painting},
   sec counted from the start of the cycle; artAlbumCycle(n) = its length. */
var ART_ALB = {plain: 20, ramp: 18, hold: 30, cross: 12};
var ART_ALB_CALM = [0, 3, 2, 6, 9], ART_ALB_LIVELY = [5, 4, 1, 7, 8], ART_ALB_N = 10;
function artAlbumCycle(n) { var A = ART_ALB; return A.plain + 2 * A.ramp + n * A.hold + (n - 1) * A.cross; }
function artAlbumPhase(sec, n) {
  var A = ART_ALB, s = sec - A.plain;
  function ease(x) { x = artClamp(x, 0, 1); return x * x * (3 - 2 * x); }
  if (s < 0) return {i: 0, j: 0, mix: 0, amt: 0};
  if (s < A.ramp) return {i: 0, j: 0, mix: 0, amt: ease(s / A.ramp)};
  s -= A.ramp;
  for (var k = 0; k < n; k++) {
    if (s < A.hold) return {i: k, j: k, mix: 0, amt: 1};
    s -= A.hold;
    if (k < n - 1) {
      if (s < A.cross) return {i: k, j: k + 1, mix: ease(s / A.cross), amt: 1};
      s -= A.cross;
    }
  }
  return {i: n - 1, j: n - 1, mix: 0, amt: 1 - ease(s / A.ramp)};
}
/* three styles for one cycle. Four cycles in a row show all ten: the livelier the music (energy, danceability), the
   sooner pop art, op art, expressionism, Warhol and comic come; with calm music impressionism, pointillism, cubism,
   watercolor and mosaic first. The order is drawn per four cycles from the album (seed), so it differs between
   albums; the fourth cycle shows the last one and the first two again */
function artAlbumStyles(info, seed, cycle) {
  var e = info && typeof info.energy === 'number' ? (artClamp(info.energy, 1, 5) - 1) / 4 : 0.5;
  if (info && typeof info.dance === 'number') e = 0.7 * e + 0.3 * info.dance;
  var left = ART_ALB_CALM.concat(ART_ALB_LIVELY), order = [], pair = Math.floor(cycle / 4);
  for (var k = 0; left.length; k++) {
    var w = left.map(function(st){ return ART_ALB_LIVELY.indexOf(st) >= 0 ? e + 0.15 : 1.15 - e; });
    var sum = w.reduce(function(a, b){ return a + b; }, 0), r = (artHash(seed + ':' + pair + ':' + k) % 10000) / 10000 * sum, i = 0;
    while (i < left.length - 1 && r >= w[i]) { r -= w[i]; i++; }
    order.push(left.splice(i, 1)[0]);
  }
  var at = (cycle % 4) * 3;
  return [order[at % ART_ALB_N], order[(at + 1) % ART_ALB_N], order[(at + 2) % ART_ALB_N]];
}

/* Pieces: the cover falls apart and the pieces leave the picture, each round another way, while the whole cover comes
   forward behind them: whole (seconds), then going. The ways: 0 puzzle, 1 sand, 2 split-flap tiles, 3 polaroids,
   4 glass, 5 explosion; calm music leans to the first, lively music to the last. A new cover starts a round at once
   (the pieces show the old cover, the new one comes up behind), so does a clear jump in loudness while the cover is
   whole. artPiecesStep is called every frame (also on the Apple TV) and returns [way, gone 0..1, old cover 1/0, seed]
   for uSt */
var ART_PCS = {whole: 11, go: 22};   /* thirds: whole, the pieces leave (first half of go), the new cover comes in */
/* the tempo of the music sets the pace: seconds above are for 110 BPM, slower music takes longer (up to 1.6x),
   faster music is quicker (down to 0.65x); without BPM the energy decides; fixed per round so nothing jumps */
function artPiecesPace(info) {
  var bpm = info && typeof info.bpm === 'number' && info.bpm > 40 && info.bpm < 220 ? info.bpm : 0;
  if (!bpm) bpm = info && typeof info.energy === 'number' ? 70 + 15 * artClamp(info.energy, 1, 5) : 110;
  return artClamp(110 / bpm, 0.65, 1.6);
}
var ART_PCS_CALM = [0, 1, 3, 8, 10, 11], ART_PCS_LIVELY = [4, 5, 2, 6, 7, 9];
var artPcs = {key: null, start: 0, round: 0, way: 0, pace: 1, slow: 0, quick: 0, t: 0, jumpAt: 0, cov: 1, old: 0};
function artPiecesWay(info, seed, round) {
  var e = info && typeof info.energy === 'number' ? (artClamp(info.energy, 1, 5) - 1) / 4 : 0.5;
  if (info && typeof info.dance === 'number') e = 0.7 * e + 0.3 * info.dance;
  var r = (artHash(seed + ':pcs:' + round) % 10000) / 10000, lively = r < 0.2 + 0.6 * e;
  var list = lively ? ART_PCS_LIVELY : ART_PCS_CALM;
  return list[artHash(seed + ':pcw:' + round) % list.length];
}
function artPiecesStep(now, lvl, covMix, live, info, key) {
  var st = artPcs;
  if (st.key !== key) { if (st.key === null) st.start = now; st.key = key; st.round = 0; st.way = artPiecesWay(info, key, 0); st.pace = artPiecesPace(info); }
  var P = {whole: ART_PCS.whole * (st.pace || 1), go: ART_PCS.go * (st.pace || 1)}, total = P.whole + P.go;
  var sec = (now - st.start) / 1000;
  if (sec >= total) { st.start = now; st.round++; st.way = artPiecesWay(info, key, st.round); st.old = 0; sec = 0; st.pace = artPiecesPace(info); }
  var fd = Math.min(250, now - (st.t || now)); st.t = now;
  st.slow = artFollow(st.slow, lvl, fd, 8000, 8000); st.quick = artFollow(st.quick, lvl, fd, 500, 500);
  var fresh = covMix < st.cov - 0.3; st.cov = covMix;   /* a new cover has just come */
  if (sec < P.whole && (fresh || (sec > 4 && live && now - st.jumpAt > 25000 && st.quick > 0.45 && st.quick > st.slow * 1.3 + 0.08))) {
    if (!fresh) st.jumpAt = now;
    if (fresh) { st.pace = artPiecesPace(info); P = {whole: ART_PCS.whole * st.pace, go: ART_PCS.go * st.pace}; }
    st.old = fresh ? 1 : 0; st.start = now - P.whole * 1000; sec = P.whole;
  }
  var a = sec < P.whole ? 0 : artClamp((sec - P.whole) / P.go, 0, 1);
  return [st.way, a, st.old, (artHash(key + ':' + st.round) % 1000) / 100];
}

/* Aurora colors: one of four natural looks, per album (never the cover's own colors: a brown or orange aurora looks
   false). 0 green (most often), 1 green with red (energetic, epic), 2 teal and blue (calm), 3 violet and pink
   (dreamy, romantic, melancholic). Weighted draw with the seed, so an album keeps its look.
   ART_AURORA[i] = [low band, high band, glow at the horizon], rgb 0..1 */
var ART_AURORA = [
  [[0.2, 1, 0.5], [0.6, 0.3, 1], [0.8, 0.35, 0.45]],
  [[0.25, 1, 0.42], [1, 0.22, 0.28], [0.95, 0.3, 0.3]],
  [[0.1, 0.85, 0.95], [0.3, 0.42, 1], [0.3, 0.45, 0.9]],
  [[0.72, 0.35, 1], [1, 0.4, 0.72], [0.85, 0.35, 0.6]]
];
function artAuroraTint(info, seed) {
  info = info || {};
  var mood = info.mood || [], e = typeof info.energy === 'number' ? info.energy : 3;
  function has(list) { return list.some(function(m){ return mood.indexOf(m) >= 0; }); }
  var w = [1.2, 0.25, 0.3, 0.3];
  if (e >= 4 || has(['intense', 'epic', 'aggressive', 'uplifting'])) w[1] += 0.9;
  if (e <= 2 || has(['calm', 'relaxed', 'atmospheric', 'reflective'])) w[2] += 0.7;
  if (has(['dreamy', 'romantic', 'sensual', 'melancholic', 'sad', 'emotional'])) w[3] += 0.7;
  var sum = w.reduce(function(a, b){ return a + b; }, 0), r = ((seed >>> 0) % 1000) / 1000 * sum;
  for (var i = 0; i < w.length; i++) { r -= w[i]; if (r < 0) return i; }
  return 0;
}

/* Mood mixes: the criteria of a mix that plays (moods, energy range, styles) as an "info" for artWorld, artScene and
   artAuroraTint, so the whole mix gets one fitting world instead of one per track */
function artMixInfo(c) {
  if (!c) return null;
  var lo = +c.emin || 1, hi = +c.emax || 5;
  return {mood: (c.moods || []).slice(), energy: Math.round((lo + hi) / 2), style: (c.styles || []).slice()};
}
/* track key for matching a playing track to the tracks of a mix */
function artTrackKey(artist, title) {
  return (String(artist || '') + '|' + String(title || '')).toLowerCase().replace(/\s+/g, ' ').trim();
}

/* Geometric: the layout of the small shapes, per album: 0 grid, 1 spiral (log-polar: rings of shapes that flow
   slowly into the centre), 2 kaleidoscope (the grid mirrored into six segments around the centre). Strictly regular
   music leans to grid and kaleidoscope, free and organic music to the spiral; the seed decides between them */
function artGeoLayout(form, seed) {
  form = form || {regular: 0.5, edge: 0.4};
  var w = [0.5 + 0.6 * form.regular, 0.35 + 0.6 * (1 - form.regular), 0.3 + 0.4 * form.regular + 0.2 * form.edge];
  var sum = w[0] + w[1] + w[2], r = ((seed >>> 0) % 997) / 997 * sum;
  for (var i = 0; i < 3; i++) { r -= w[i]; if (r < 0) return i; }
  return 0;
}
