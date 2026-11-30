/* VU meter: two backlit needle instruments (left and right channel). Levels from the tag service (GET /vu, tags/vumeter.js),
   which reads MPD's "VU" fifo output while someone watches. Where: in the stage view below the lyrics or track list
   ("VU" button at the bottom right, next to "Lyrics | Track list"); in the classic landscape layout below the controls,
   on the phone side by side below a smaller cover (a tap on the cover switches them on and off, a tap on the meters
   switches their color, the last one is a digital LED bar meter). ?vu=true (default) | false (off) | nodsd (off while DSD plays, saves the player converting it) |
   demo (simulated signal, without fifo); remembered per device.
   Needle fast by default; APP_CONFIG.VU_NEEDLE = 'classic': like a real VU meter, about 300 ms with a slight overshoot; the lamp in the middle
   lights while the needle is past 0 VU and stays on for a second. APP_CONFIG.VU_REF_DBFS: level (dBFS RMS) shown as 0 VU,
   VU_RG_OFF_DB: added while MPD's ReplayGain mode is off ('auto': the track's own gain);
   APP_CONFIG.VU_DELAY_MS: MPD fills the fifo before the sound reaches the amplifier, the needle waits this long.
   Classic script, shared global scope; loaded after stage.js. */
var VU_KEY = 'xplorioVu', VU_PANE_KEY = 'mxStagePane', VU_ON_KEY = 'xplorioVuOn';
var VU_REF = vuNum((window.APP_CONFIG || {}).VU_REF_DBFS, -8);
var VU_RG_OFF = (window.APP_CONFIG || {}).VU_RG_OFF_DB === 'auto' ? 'auto' : vuNum((window.APP_CONFIG || {}).VU_RG_OFF_DB, 0);
/* dB added while ReplayGain is off (poll.js: rgState.mode); 'auto': the gain the track would get with ReplayGain */
function vuRgOff() {
  if (typeof rgState === 'undefined' || rgState.mode !== 'off') return 0;
  return VU_RG_OFF === 'auto' ? rgState.unused || 0 : VU_RG_OFF;
}
var VU_DELAY = vuNum((window.APP_CONFIG || {}).VU_DELAY_MS, 400);
var VU_CLASSIC = (window.APP_CONFIG || {}).VU_NEEDLE === 'classic';   /* needle: 'fast' (default) or 'classic' (VU standard, ~300 ms) */
var VU_SCALE = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
var VU_ANGLE = 45;                       /* degrees left and right of the middle */
var VU_P0 = Math.pow(10, -23 / 20);      /* deflection at -20 VU (deflection is proportional to the voltage, +3 VU = full) */
var VU_REST = -0.045;                    /* needle at the stop, left of -20 */
var VU_POS0 = vuPos(0);
var VU_LAMP_MS = 1000, VU_SILENT_MS = 250;

/* face colors, a tap on the meters switches to the next one (per device); ?vustyle=… sets it */
var VU_STYLES = ['accent', 'amberAccent', 'amber', 'white', 'blue', 'digital'], VU_STYLE_KEY = 'xplorioVuStyle';
var vuStyle = vuStyleStored();
function vuStyleStored() {
  try {
    var m = /[?&]vustyle=(\w+)/.exec(location.search);
    if (m && VU_STYLES.indexOf(m[1]) >= 0) localStorage.setItem(VU_STYLE_KEY, m[1]);
    var s = localStorage.getItem(VU_STYLE_KEY);
    return VU_STYLES.indexOf(s) >= 0 ? s : 'amber';
  } catch (e) { return 'amber'; }
}
function vuSetStyle(s) {
  vuStyle = s;
  document.documentElement.setAttribute('data-vu', s);
  try { localStorage.setItem(VU_STYLE_KEY, s); } catch (e) { /* private mode */ }
  vuMeters.forEach(function(m){ m.faces.forEach(function(f){ f.shownDeg = f.shownLamp = null; }); });   /* draw the other style anew */
  if (typeof vuWake === 'function') vuWake();
}
document.documentElement.setAttribute('data-vu', vuStyle);

var vuOpt = vuOption(), vuAvail = vuOpt === 'demo', vuDsd = false, vuPlaying = false;
var vuSrc = null, vuQueue = [], vuLastAt = 0, vuRaf = 0, vuT = 0;
var vuMeters = [];                       /* {needle:[x, v, target, el], lamp:{el, until}} per instrument set */
var vuPane = vuPaneStored() === 'tracks' ? 'tracks' : 'lyrics';
var vuWanted = vuStored(VU_ON_KEY) === '1';         /* instruments shown (per device) */

function vuNum(v, d) { return typeof v === 'number' && isFinite(v) ? v : d; }
function vuOption() {
  try {
    var m = /[?&]vu=(true|false|nodsd|demo|1|0|on|off)\b/.exec(location.search);
    if (m) localStorage.setItem(VU_KEY, {'1': 'true', on: 'true', '0': 'false', off: 'false'}[m[1]] || m[1]);
    return localStorage.getItem(VU_KEY) || 'true';
  } catch (e) { return 'true'; }
}
function vuStored(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function vuPaneStored() { return vuStored(VU_PANE_KEY) || 'lyrics'; }
function vuOn() { return vuOpt !== 'false' && vuAvail; }

/* VU value -> needle position 0 (-20) … 1 (+3) */
function vuPos(vu) { return (Math.pow(10, (vu - 3) / 20) - VU_P0) / (1 - VU_P0); }
function vuDeg(p) { return -VU_ANGLE + 2 * VU_ANGLE * p; }

/* ---------- Drawing: one face in a 200 × 130 box, needle pivot below the visible part ---------- */
var VU_NS = 'http://www.w3.org/2000/svg', VU_CX = 100, VU_CY = 150, VU_R = 98;
var vuGradN = 0;
function vuEl(name, attrs, parent) {
  var e = document.createElementNS(VU_NS, name);
  for (var k in attrs) {
    if (/^var\(/.test(attrs[k])) e.style.setProperty(k, attrs[k]);   /* CSS variable: as a style, not every browser reads it in an attribute */
    else e.setAttribute(k, attrs[k]);
  }
  if (parent) parent.appendChild(e);
  return e;
}
function vuPt(deg, r) {
  var a = deg * Math.PI / 180;
  return [VU_CX + r * Math.sin(a), VU_CY - r * Math.cos(a)];
}
function vuArc(d0, d1, r) {
  var a = vuPt(d0, r), b = vuPt(d1, r);
  return 'M' + a[0].toFixed(2) + ' ' + a[1].toFixed(2) + ' A' + r + ' ' + r + ' 0 0 1 ' + b[0].toFixed(2) + ' ' + b[1].toFixed(2);
}
function vuFace(label) {
  var id = 'vuGlow' + (++vuGradN);
  var svg = vuEl('svg', {viewBox: '0 0 200 130', 'class': 'vuFace', 'aria-hidden': 'true'});
  var defs = vuEl('defs', {}, svg);
  var g = vuEl('radialGradient', {id: id, cx: '50%', cy: '62%', r: '75%'}, defs);
  vuEl('stop', {offset: '0', 'stop-color': 'var(--vu-g0)'}, g);       /* colors from the style (CSS, html[data-vu]) */
  vuEl('stop', {offset: '.55', 'stop-color': 'var(--vu-g1)'}, g);
  vuEl('stop', {offset: '1', 'stop-color': 'var(--vu-g2)'}, g);
  vuEl('rect', {x: 0, y: 0, width: 200, height: 130, rx: 6, fill: 'url(#' + id + ')'}, svg);
  var ink = 'var(--vu-ink)', red = 'var(--vu-red)';
  vuEl('path', {d: vuArc(vuDeg(0), vuDeg(vuPos(0)), VU_R), fill: 'none', stroke: ink, 'stroke-width': 1.4}, svg);
  vuEl('path', {d: vuArc(vuDeg(vuPos(0)), vuDeg(1), VU_R + 2.5), fill: 'none', stroke: red, 'stroke-width': 6}, svg);
  VU_SCALE.forEach(function(v){
    var d = vuDeg(vuPos(v)), a = vuPt(d, VU_R), b = vuPt(d, VU_R + (v === 0 || v === -20 || v === 3 ? 10 : 7)), t = vuPt(d, VU_R + 17);
    vuEl('line', {x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: v > 0 ? red : ink, 'stroke-width': v === 0 ? 2 : 1.4}, svg);
    var tx = vuEl('text', {x: t[0], y: t[1] + 3.5, 'text-anchor': 'middle', 'class': 'vuNum', fill: v > 0 ? red : ink}, svg);
    tx.textContent = String(Math.abs(v));
  });
  [-15, -4].forEach(function(v){                  /* small marks in between */
    var d = vuDeg(vuPos(v)), a = vuPt(d, VU_R), b = vuPt(d, VU_R + 4);
    vuEl('line', {x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: ink, 'stroke-width': 1}, svg);
  });
  var mn = vuPt(-VU_ANGLE - 6, VU_R + 12), pl = vuPt(VU_ANGLE + 6, VU_R + 12);
  vuEl('text', {x: mn[0], y: mn[1] + 4, 'text-anchor': 'middle', 'class': 'vuSign', fill: ink}, svg).textContent = '−';
  vuEl('text', {x: pl[0], y: pl[1] + 4, 'text-anchor': 'middle', 'class': 'vuSign', fill: red}, svg).textContent = '+';
  var lamp = vuEl('circle', {cx: VU_CX, cy: 80, r: 4.2, 'class': 'vuLamp'}, svg);   /* lamp in the middle below the scale */
  vuEl('text', {x: VU_CX, y: 97, 'text-anchor': 'middle', 'class': 'vuTitle', fill: ink}, svg).textContent = label;   /* Left / Right */
  var note = vuEl('text', {x: VU_CX, y: 68, 'text-anchor': 'middle', 'class': 'vuNote', fill: ink}, svg);
  var needle = vuEl('g', {}, svg);
  vuEl('line', {x1: VU_CX, y1: VU_CY, x2: VU_CX, y2: VU_CY - VU_R - 8, stroke: 'var(--vu-needle)', 'stroke-width': 1.6, 'stroke-linecap': 'round'}, needle);
  vuEl('rect', {x: 0, y: 116, width: 200, height: 14, fill: '#1b130c'}, svg);         /* cover over the needle's pivot */
  vuEl('rect', {x: .5, y: .5, width: 199, height: 129, rx: 6, fill: 'none', stroke: 'rgba(0,0,0,.35)'}, svg);
  return {svg: svg, needle: needle, lamp: lamp, note: note, x: VU_REST, v: 0, target: VU_REST, until: 0};
}
/* ---------- Digital: one LED bar per channel, the same box size as the two needle instruments ---------- */
var VU_SEGS = [-20, -17.5, -15, -12.5, -10, -8, -6, -3, 0, 1, 2, 3, 4];   /* lights at this VU; from 0 on red */
var VU_SEG_LABELS = {0: '-20', 2: '-15', 4: '-10', 6: '-6', 7: '-3', 10: '+2', 12: '+4'};
var VU_DX0 = 52, VU_DX1 = 408, VU_DGAP = 5, VU_DW = (VU_DX1 - VU_DX0 - VU_DGAP * (VU_SEGS.length - 1)) / VU_SEGS.length;
function vuSegX(i) { return VU_DX0 + i * (VU_DW + VU_DGAP); }
function vuDigital() {
  var svg = vuEl('svg', {viewBox: '0 0 420 130', 'class': 'vuDigi', 'aria-hidden': 'true'});
  vuEl('rect', {x: 0, y: 0, width: 420, height: 130, rx: 6, fill: '#05060a'}, svg);
  var red0 = vuSegX(VU_SEGS.indexOf(1)) - VU_DGAP / 2;
  [[19, 29], [100, 110]].forEach(function(y){                     /* fine tick strips above and below */
    for (var x = VU_DX0; x <= VU_DX1; x += 3.4)
      vuEl('line', {x1: x, y1: y[0], x2: x, y2: y[1], 'class': x < red0 ? 'vuDgG' : 'vuDgR', 'stroke-width': 1.1}, svg);
  });
  var rows = [[37, 'L'], [77, 'R']].map(function(r){
    vuEl('text', {x: 30, y: r[0] + 11.5, 'text-anchor': 'middle', 'class': 'vuDgTxt vuDgGt'}, svg).textContent = r[1];
    return VU_SEGS.map(function(v, i){
      return vuEl('rect', {x: vuSegX(i), y: r[0], width: VU_DW, height: 15, rx: 1.5, 'class': v > 0 ? 'vuDgSeg red' : 'vuDgSeg'}, svg);
    });
  });
  vuEl('text', {x: 30, y: 68, 'text-anchor': 'middle', 'class': 'vuDgTxt vuDgGt'}, svg).textContent = 'dB';
  Object.keys(VU_SEG_LABELS).forEach(function(i){
    var t = vuEl('text', {x: vuSegX(+i) + VU_DW / 2, y: 68, 'text-anchor': 'middle', 'class': 'vuDgTxt ' + (VU_SEGS[i] > 0 ? 'vuDgRt' : 'vuDgGt')}, svg);
    t.textContent = VU_SEG_LABELS[i];
  });
  vuEl('text', {x: red0, y: 68, 'text-anchor': 'middle', 'class': 'vuDgTxt vuDgGt'}, svg).textContent = '0';
  var note = vuEl('text', {x: VU_DX1, y: 10, 'text-anchor': 'end', 'class': 'vuNote vuDgGt'}, svg);
  return {svg: svg, rows: rows, note: note, lv: [-99, -99], hold: [-99, -99], holdAt: [0, 0], lit: [-1, -1], hl: [-1, -1]};
}
/* needle position back to VU */
function vuFromPos(p) { return p <= 0 ? -99 : 20 * Math.log(p * (1 - VU_P0) + VU_P0) / Math.LN10 + 3; }
/* LED bars: up at once, down 26 dB/s; the highest segment of the last second stays lit (peak hold) */
function vuDigiStep(d, faces, dt, now) {
  faces.forEach(function(f, ch){
    var t = vuFromPos(f.target);
    d.lv[ch] = t >= d.lv[ch] ? t : Math.max(t, d.lv[ch] - 26 * dt);
    if (d.lv[ch] >= d.hold[ch] || now - d.holdAt[ch] > 1000) { d.hold[ch] = d.lv[ch]; d.holdAt[ch] = now; }
    var lit = -1, hl = -1;
    VU_SEGS.forEach(function(v, i){ if (d.lv[ch] >= v) lit = i; if (d.hold[ch] >= v) hl = i; });
    if (lit === d.lit[ch] && hl === d.hl[ch]) return;
    d.lit[ch] = lit; d.hl[ch] = hl;
    d.rows[ch].forEach(function(r, i){ r.classList.toggle('on', i <= lit || i === hl); });
  });
}

/* ---------- Record: a turntable in place of the instruments while a record plays (nothing for the meter to measure) ----------
   Same box as the digital bars. A close look from low at the side, in the accent color's light (CSS --dk-*, from the cover): the record (seen flat, so a squeezed
   circle) turns at 33⅓ with the cover as its label, the strobe marks on the platter's edge run past, the pickup sits in
   the groove and sways a little. SMIL animations (they turn inside the squeezed group); none with "reduce motion". */
var vuDeckN = 0, VU_DECK_SQ = 0.2;
function vuDeckStill() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
function vuGrad(defs, id, attrs, stops, kind) {
  attrs.id = id;
  var g = vuEl(kind || 'linearGradient', attrs, defs);
  stops.forEach(function(s){ vuEl('stop', {offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] === undefined ? 1 : s[2]}, g); });
  return 'url(#' + id + ')';
}
function vuDeck() {
  var n = ++vuDeckN, cx = 165, cy = 60, still = vuDeckStill(), sq = VU_DECK_SQ;
  var svg = vuEl('svg', {viewBox: '0 0 420 130', 'class': 'vuDeck', 'aria-hidden': 'true'});
  var defs = vuEl('defs', {}, svg);
  var clipBox = vuEl('clipPath', {id: 'vuDkBox' + n}, defs);
  vuEl('rect', {x: 0, y: 0, width: 420, height: 130, rx: 6}, clipBox);
  var clip = vuEl('clipPath', {id: 'vuLbl' + n}, defs);
  vuEl('circle', {cx: 0, cy: 0, r: 70}, clip);
  var sky = vuGrad(defs, 'vuDkSky' + n, {x1: 0, y1: 0, x2: 1, y2: 0}, [[0, 'var(--dk-sky0)'], [.45, 'var(--dk-sky1)'], [1, 'var(--dk-sky2)']]);
  var side = vuGrad(defs, 'vuDkSide' + n, {x1: 0, y1: 0, x2: 1, y2: 0}, [[0, 'var(--dk-side0)'], [.5, 'var(--dk-side1)'], [1, 'var(--dk-side2)']]);
  var vinyl = vuGrad(defs, 'vuDkVin' + n, {x1: 0, y1: 0, x2: 0, y2: 1}, [[0, 'var(--dk-vin0)'], [.6, 'var(--dk-vin1)'], [1, 'var(--dk-vin2)']]);
  var gloss = vuGrad(defs, 'vuDkGl' + n, {x1: 0, y1: 0, x2: 1, y2: 0}, [[0, 'var(--dk-gl0)', 0], [.3, 'var(--dk-gl0)', .28], [.55, 'var(--dk-gl1)', .08], [.8, 'var(--dk-gl2)', .22], [1, 'var(--dk-gl2)', 0]]);
  var steel = vuGrad(defs, 'vuDkSt' + n, {x1: 0, y1: 0, x2: 0, y2: 1}, [[0, 'var(--dk-st0)'], [.5, 'var(--dk-st1)'], [1, 'var(--dk-st2)']]);
  var gold = vuGrad(defs, 'vuDkGo' + n, {x1: 0, y1: 0, x2: 1, y2: 0}, [[0, '#7a5a2a'], [.5, '#ffe08a'], [1, '#8a6a30']]);
  var root = vuEl('g', {'clip-path': 'url(#vuDkBox' + n + ')'}, svg);
  vuEl('rect', {x: 0, y: 0, width: 420, height: 130, fill: sky}, root);                               /* warm light behind */
  /* platter: its edge (a band below the record) with strobe marks running past, then its top rim */
  var R = 252, H = 30, ry = R * sq;
  vuEl('path', {d: 'M' + (cx - R) + ' ' + cy + ' A' + R + ' ' + ry + ' 0 0 0 ' + (cx + R) + ' ' + cy + ' L' + (cx + R) + ' ' + (cy + H) +
                ' A' + R + ' ' + ry + ' 0 0 1 ' + (cx - R) + ' ' + (cy + H) + ' Z', fill: side}, root);
  var marks = vuEl('path', {d: 'M' + (cx - R) + ' ' + (cy + H / 2 + 2) + ' A' + R + ' ' + ry + ' 0 0 0 ' + (cx + R) + ' ' + (cy + H / 2 + 2),
                fill: 'none', stroke: 'var(--dk-mark)', 'stroke-opacity': .55, 'stroke-width': 13, 'stroke-dasharray': '2.2 19'}, root);
  if (!still) vuEl('animate', {attributeName: 'stroke-dashoffset', from: '0', to: '21.2', dur: '0.9s', repeatCount: 'indefinite'}, marks);
  vuEl('ellipse', {cx: cx, cy: cy, rx: R, ry: ry, fill: 'var(--dk-top)'}, root);                       /* top of the platter */
  /* the record, drawn from above inside a squeezed group, so it turns like the real one */
  var flat = vuEl('g', {transform: 'translate(' + cx + ' ' + cy + ') scale(1 ' + sq + ')'}, root);
  vuEl('circle', {cx: 0, cy: 0, r: 238, fill: vinyl}, flat);
  var spin = vuEl('g', {}, flat);
  [228, 214, 196, 181, 163, 146, 128, 112, 98].forEach(function(r, k){                               /* grooves, gaps between tracks */
    vuEl('circle', {cx: 0, cy: 0, r: r, fill: 'none', stroke: k % 2 ? 'var(--dk-groove)' : 'var(--dk-ring)', 'stroke-opacity': k % 2 ? .9 : .5, 'stroke-width': k % 2 ? 3 : 1.6}, spin);
  });
  vuEl('circle', {cx: 0, cy: 0, r: 80, fill: 'var(--dk-groove)'}, spin);                                       /* run-out */
  vuEl('circle', {cx: 0, cy: 0, r: 70, fill: 'var(--dk-label)'}, spin);                                       /* label: color, or the cover */
  var img = vuEl('image', {x: -70, y: -70, width: 140, height: 140, preserveAspectRatio: 'xMidYMid slice', 'clip-path': 'url(#vuLbl' + n + ')'}, spin);
  vuEl('rect', {x: -8, y: -62, width: 16, height: 22, rx: 3, fill: '#fff', 'fill-opacity': .35}, spin);   /* the turning shows on a plain label */
  if (!still) vuEl('animateTransform', {attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '1.8s', repeatCount: 'indefinite'}, spin);
  vuEl('ellipse', {cx: cx, cy: cy, rx: 238, ry: 238 * sq, fill: gloss}, root);                        /* light on the vinyl stays */
  vuEl('ellipse', {cx: cx, cy: cy, rx: 70, ry: 70 * sq, fill: '#fff', 'fill-opacity': .08}, root);
  /* spindle */
  vuEl('rect', {x: cx - 3, y: cy - 12, width: 6, height: 12, fill: gold}, root);
  vuEl('ellipse', {cx: cx, cy: cy - 12, rx: 3, ry: 1.4, fill: '#fff3c4'}, root);
  /* pickup: arm from the right, knurled collar, headshell, cartridge with the pink stylus body in the groove */
  var arm = vuEl('g', {}, root);
  vuEl('path', {d: 'M440 44 L372 58', stroke: steel, 'stroke-width': 9, 'stroke-linecap': 'round'}, arm);
  vuEl('rect', {x: 352, y: 50, width: 18, height: 18, rx: 4, fill: 'var(--dk-collar)'}, arm);
  for (var i = 0; i < 6; i++) vuEl('line', {x1: 355 + i * 2.6, y1: 51, x2: 355 + i * 2.6, y2: 67, stroke: '#ffb08a', 'stroke-width': .9, 'stroke-opacity': .8}, arm);
  vuEl('path', {d: 'M352 54 L282 55 L276 60 L283 63 L352 64 Z', fill: 'var(--dk-shell)'}, arm);                 /* headshell */
  vuEl('path', {d: 'M282 55 L352 54 L352 57 L284 58 Z', fill: 'var(--dk-ring)', 'fill-opacity': .7}, arm);
  vuEl('path', {d: 'M296 63 L338 63 L336 76 L300 76 Z', fill: 'var(--dk-shell)'}, arm);                         /* cartridge */
  vuEl('path', {d: 'M300 70 L326 70 L324 84 L304 85 Z', fill: 'var(--dk-stylus)'}, arm);                         /* stylus body */
  vuEl('path', {d: 'M300 70 L326 70 L325 73 L301 73 Z', fill: 'var(--dk-mark)'}, arm);
  if (!still) vuEl('animateTransform', {attributeName: 'transform', type: 'rotate', values: '0 440 44;0.5 440 44;0 440 44', dur: '1.8s', repeatCount: 'indefinite'}, arm);
  vuEl('ellipse', {cx: 313, cy: 85.5, rx: 13, ry: 1.6, fill: '#000', 'fill-opacity': .3}, root);       /* its shadow on the record */
  vuEl('rect', {x: .5, y: .5, width: 419, height: 129, rx: 6, fill: 'none', stroke: 'rgba(0,0,0,.35)'}, svg);
  return {svg: svg, img: img, src: ''};
}

/* dark frame with the two instruments side by side (or the digital bars) */
function vuBuild() {
  var box = document.createElement('div');
  box.className = 'vuBox';
  var l = vuFace('Left'), r = vuFace('Right');
  var dg = vuDigital(), deck = vuDeck();
  box.appendChild(l.svg); box.appendChild(r.svg); box.appendChild(dg.svg); box.appendChild(deck.svg);
  box.addEventListener('click', function(e){
    e.stopPropagation();
    vuSetStyle(VU_STYLES[(VU_STYLES.indexOf(vuStyle) + 1) % VU_STYLES.length]);
  });
  vuMeters.push({box: box, faces: [l, r], digi: dg, deck: deck});
  return box;
}

/* ---------- Ballistics ---------- */
function vuStep(f, dt) {
  var up = f.target > f.x, z = up && VU_CLASSIC ? 0.8 : 1, w;
  if (vuSilent()) w = 4;                                     /* pause, stop: the needles sink slowly */
  else if (VU_CLASSIC) w = up ? 13.5 : 8;                    /* VU standard: up ≈ 300 ms, 1–2 % overshoot, slower back */
  else w = up ? 60 : 22;                                     /* fast: up ≈ 60 ms, back ≈ 200 ms, no overshoot */
  for (var t = 0; t < dt; t += 0.004) {
    var h = Math.min(0.004, dt - t);
    f.v += (w * w * (f.target - f.x) - 2 * z * w * f.v) * h;
    f.x += f.v * h;
  }
  if (f.x > 1.06) { f.x = 1.06; f.v = 0; }                    /* stop at the right */
  if (f.x < VU_REST) { f.x = VU_REST; f.v = 0; }
}
function vuSilent() { return Date.now() - vuLastAt > VU_SILENT_MS; }

/* one level window [rmsL, peakL, rmsR, peakR] (dBFS) */
function vuApply(w, now) {
  vuLastAt = now;
  vuMeters.forEach(function(m){
    m.faces.forEach(function(f, i){
      var vu = w[i * 2] - VU_REF + vuRgOff();
      f.target = Math.max(VU_REST, Math.min(1.06, vuPos(vu)));
    });
  });
}

/* frames: 60 a second, 30 with EFFECTS 'lite' or VU_FPS (older Macs). Only what changed is drawn again, and once the
   needles rest (pause, stop) the loop ends until levels come again */
var VU_FRAME_MS = (function(){
  var c = window.APP_CONFIG || {}, fps = +c.VU_FPS || (c.EFFECTS === 'lite' ? 30 : 0);
  return fps > 0 && fps < 60 ? 1000 / fps : 0;
})();
function vuWake() { if (!vuRaf && vuShown()) { vuT = 0; vuRaf = requestAnimationFrame(vuFrame); } }
function vuFrame() {
  vuRaf = 0;
  if (!vuShown()) return;
  var now = Date.now();
  if (VU_FRAME_MS && vuT && now - vuT < VU_FRAME_MS - 4) { vuRaf = requestAnimationFrame(vuFrame); return; }
  var dt = Math.min(0.1, (now - (vuT || now)) / 1000), moving = false;
  vuT = now;
  if (vuOpt === 'demo') vuDemo(now);
  var lag = vuLag();
  while (vuQueue.length && vuQueue[0].at + lag <= now) vuApply(vuQueue.shift().w, now);
  var silent = vuSilent();
  var seen = vuMeters.map(function(m){ return m.box.offsetParent !== null; });   /* read before any write: no extra layout */
  vuMeters.forEach(function(m, mi){
    m.faces.forEach(function(f){
      if (silent) f.target = VU_REST;                           /* pause, stop: the needles sink slowly */
      vuStep(f, dt);
      if (f.x > VU_POS0) f.until = now + VU_LAMP_MS;           /* lamp: when the needle itself is past 0 VU */
      if (Math.abs(f.v) > 0.002 || Math.abs(f.target - f.x) > 0.002 || f.until > now) moving = true;
      if (vuStyle === 'digital' || !seen[mi]) return;          /* instruments hidden: nothing to draw */
      var deg = vuDeg(f.x).toFixed(1), lamp = f.until > now;
      if (deg !== f.shownDeg) { f.shownDeg = deg; f.needle.setAttribute('transform', 'rotate(' + deg + ' ' + VU_CX + ' ' + VU_CY + ')'); }
      if (lamp !== f.shownLamp) { f.shownLamp = lamp; f.lamp.setAttribute('class', 'vuLamp' + (lamp ? ' on' : '')); }
    });
    if (vuStyle === 'digital' && seen[mi]) {
      vuDigiStep(m.digi, m.faces, dt, now);
      if (m.digi.lit.some(function(x){ return x >= 0; }) || m.digi.hl.some(function(x){ return x >= 0; })) moving = true;
    }
  });
  if (!moving && silent && !vuQueue.length && vuOpt !== 'demo') return;   /* at rest: vuWake() starts again */
  vuRaf = requestAnimationFrame(vuFrame);
}

/* demo: a made-up signal around -4 VU with beats, only while playing */
var vuDemoAt = 0, vuDemoBase = -6;
function vuDemo(now) {
  if (!vuPlaying || now - vuDemoAt < 25) return;
  vuDemoAt = now;
  vuDemoBase += (Math.random() - .5) * 0.8;
  vuDemoBase = Math.max(-12, Math.min(-1, vuDemoBase));
  var beat = (now % 520) < 90 ? 5 : 0;
  var l = VU_REF + vuDemoBase + beat + (Math.random() - .5) * 3, r = l + (Math.random() - .5) * 2.5;
  vuApply([l, l + 9, r, r + 9], now);
}

/* ---------- Data from the tag service ---------- */
/* how long a level waits before the needle shows it: the amplifier's buffer (VU_DELAY), or, while this device plays
   the stream itself (player=remote), the stream's lag as the browser measures it (remote.js, as for synced lyrics) */
function vuLag() {
  var r = typeof remoteDelayMs === 'function' ? remoteDelayMs() : 0;
  return r > 0 ? r : VU_DELAY;
}
function vuShown() { return vuOn() && vuWanted && !document.hidden; }
function vuDsdOff() { return vuOpt === 'nodsd' && vuDsd; }
function vuUpdate() {
  document.documentElement.classList.toggle('vuAvail', vuOn());
  document.documentElement.classList.toggle('vuOn', vuOn() && vuWanted);
  document.documentElement.classList.toggle('vuVinyl', vuVinyl);
  var shown = vuShown(), want = shown && vuOpt !== 'demo' && !vuDsdOff() && !vuVinyl && typeof TAGS !== 'undefined';
  if (want && !vuSrc) {
    vuSrc = new EventSource(TAGS + '/vu');
    vuSrc.onmessage = function(e){
      var w = String(e.data).split(',').map(Number);
      if (w.length === 4) { vuQueue.push({at: Date.now(), w: w}); vuWake(); }
      if (vuQueue.length > 1200) vuQueue.splice(0, vuQueue.length - 1200);   /* 30 s, enough for a long stream buffer */
    };
  } else if (!want && vuSrc) { vuSrc.close(); vuSrc = null; vuQueue = []; }
  vuMeters.forEach(function(m){ m.faces.concat([m.digi]).forEach(function(f){ f.note.textContent = vuDsdOff() ? T('vu.dsdOff') : ''; }); });
  if (shown && !vuRaf) { vuT = 0; vuRaf = requestAnimationFrame(vuFrame); }
}

/* player state (poll.js): DSD or not, playing or not */
/* a record plays: shown with "Play a record" (vinyl.js), or the amplifier is on a turntable input (controls.js) */
var vuVinyl = false;
function vuSync(st) {
  var dsd = typeof classifyQuality === 'function' && classifyQuality(st).kind === 'dsd';
  var vinyl = st.trackType === 'vinyl' || (st.trackType === 'input' && typeof vinylOnTurntable === 'function' &&
    typeof rotelSource !== 'undefined' && vinylOnTurntable(rotelSource));
  var label = vinyl && st.trackType === 'vinyl' ? String(st.albumart || '') : '';
  vuPlaying = st.status === 'play';
  vuMeters.forEach(function(m){
    if (m.deck.src === label) return;
    m.deck.src = label;
    if (label) m.deck.img.setAttribute('href', label); else m.deck.img.removeAttribute('href');
  });
  if (dsd !== vuDsd || vinyl !== vuVinyl) { vuDsd = dsd; vuVinyl = vinyl; vuUpdate(); }
}

/* ---------- Where the instruments are ----------
   VU on or off (per device): in the stage view the "VU" button at the bottom right, below the lyrics or track list;
   otherwise a tap on the cover. Classic landscape: in the right column below the controls; phone: side by side
   below a smaller cover. Each place has its own set, CSS shows the one that fits. */
function vuPlace(id, parent, before) {
  var d = document.createElement('div');
  d.id = id; d.className = 'vuPlace';
  d.appendChild(vuBuild());
  parent.insertBefore(d, before || null);
}
vuPlace('vuStage', overlayLyrics);                                                     /* stage view: below the lyrics */
vuPlace('vuPort', document.getElementById('app'), document.getElementById('rightPane'));   /* phone: below the cover */
vuPlace('vuSide', document.getElementById('rightPane'));                               /* classic landscape: below the controls */

function vuSetOn(on) {
  vuWanted = on;
  try { localStorage.setItem(VU_ON_KEY, on ? '1' : '0'); } catch (e) { /* private mode */ }
  vuPaint(); vuUpdate();
  lyrLastH = 0;                                            /* stage view: the lyrics area changed its height, re-center */
  if (typeof stagePlainSetup === 'function') setTimeout(stagePlainSetup, 50);
}

/* stage view, bottom right: Lyrics | Track list, and VU on/off */
var vuPaneBar = document.createElement('div');
vuPaneBar.id = 'stagePane';
['lyrics', 'tracks', 'vu'].forEach(function(p){
  var b = document.createElement('button');
  b.type = 'button'; b.setAttribute('data-pane', p);
  b.textContent = T('vu.pane.' + p);
  b.addEventListener('click', function(){ if (p === 'vu') vuSetOn(!vuWanted); else vuSetPane(p); });
  vuPaneBar.appendChild(b);
});
overlayLyrics.appendChild(vuPaneBar);

/* poll.js: show the album's track list in place of the lyrics */
function stagePaneTracks() { return vuPane === 'tracks'; }
function vuPaint() {
  [].forEach.call(vuPaneBar.children, function(b){
    var p = b.getAttribute('data-pane');
    b.classList.toggle('on', p === 'vu' ? vuWanted : p === vuPane);
    if (p === 'vu') { b.style.display = vuOn() ? '' : 'none'; b.setAttribute('aria-pressed', vuWanted ? 'true' : 'false'); }
  });
}
function vuSetPane(p) {
  if (p === vuPane) return;
  vuPane = p;
  try { localStorage.setItem(VU_PANE_KEY, p); } catch (e) { /* private mode */ }
  vuPaint();
  if (typeof poll === 'function') { lastLyrKey = ''; poll(); }   /* lyrics <-> track list */
}

document.getElementById('coverWrap').addEventListener('click', function(){
  if (stageOn || !vuOn() || document.querySelector('.overlay.on')) return;   /* an open panel: the tap only closes it (ui.js) */
  vuSetOn(!vuWanted);
});

var vuStageApply = stageApply;
stageApply = function(){
  vuStageApply();
  vuUpdate();
};
document.addEventListener('visibilitychange', vuUpdate);

/* is a VU output there? (once at the start; the meter appears only then) */
function vuCheck() {
  if (vuOpt === 'false' || vuOpt === 'demo' || typeof TAGS === 'undefined') return;
  fetch(TAGS + '/vustatus').then(function(r){ return r.json(); }).then(function(r){
    vuAvail = !!(r && r.ok && r.available);
    vuPaint(); vuUpdate();
  }).catch(function(){});
}
vuPaint(); vuUpdate();
vuCheck();
