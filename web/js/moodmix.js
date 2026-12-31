/* Mood Mix (first tab in the playlists overlay): pick mood, energy and optionally style, view the preview, then replace the queue and play
   (tag service GET /moodmix). Creating does not change the queue yet; only "Play mix" does.
   Classic script, shared global scope; loaded after check.js, history.js and discover.js. */
var mixBody    = document.getElementById('mixBody');
var MIX_CORE   = ['relaxed', 'dreamy', 'uplifting', 'melancholic', 'dark', 'reflective', 'happy', 'romantic'];
var MIX_MORE   = ['calm', 'atmospheric', 'emotional', 'epic', 'intense', 'aggressive', 'sensual', 'sad'];
var MIX_DISC   = [[0, T('mix.disc.favorites')], [0.5, T('mix.disc.balanced')], [1, T('mix.disc.hidden')]];
var mixCrit    = {moods: [], emin: 1, emax: 5, bmin: 0, bmax: 0, ymin: 0, ymax: 0, styles: [], match: 'any', genres: [], ds: [], dsp: [], fx: [], n: 50, disc: 0.5, maxd: 20};
var MIX_MAXD   = 20;                           /* default maximum length per track in minutes (keeps DJ mixes out); 0 = no limit */
var MIX_GENRES = 10;                           /* this many genre chips, the rest behind "more" */
var MIX_BPM    = [60, 180, 5];                 /* tempo slider: left/right end = open (0) */
var mixState   = {view: 'pick', fine: false, more: false, styles: null, genres: null, genresMore: false, result: null};
var mixCountSeq = 0, mixCountTimer = null;

try { var saved = JSON.parse(localStorage.getItem('moodMix') || 'null'); if (saved && saved.moods) mixCrit = saved; } catch (e) { /* without storage */ }
if (!mixCrit.bmin) mixCrit.bmin = 0;
if (!mixCrit.bmax) mixCrit.bmax = 0;
if (!mixCrit.ymin) mixCrit.ymin = 0;
if (!mixCrit.ymax) mixCrit.ymax = 0;
if (!mixCrit.genres) mixCrit.genres = [];
if (!mixCrit.ds) mixCrit.ds = [];
if (!mixCrit.fx) mixCrit.fx = [];
['xg', 'xs', 'xds', 'xfx', 'xm', 'lang', 'xl'].forEach(function(k){ if (!mixCrit[k]) mixCrit[k] = []; });   /* left out ("ohne Klassik"), only set from a description */            /* attributes of the audio analysis (instruments, voice, sound) */
if (!mixCrit.dsp) mixCrit.dsp = [];           /* preferred Discogs styles: only brought forward */             /* Discogs styles (only set from a description) */
if (typeof mixCrit.maxd !== 'number') mixCrit.maxd = MIX_MAXD;
function mixSave() { try { localStorage.setItem('moodMix', JSON.stringify(mixCrit)); } catch (e) { /* ignore */ } }

function mixName(m) { var s = MOOD_NAMES[m] || m; return s.charAt(0).toUpperCase() + s.slice(1); }
function mixQuery() {
  return 'moods=' + encodeURIComponent(mixCrit.moods.join(',')) + '&emin=' + mixCrit.emin + '&emax=' + mixCrit.emax + '&bmin=' + mixCrit.bmin + '&bmax=' + mixCrit.bmax + '&ymin=' + mixCrit.ymin + '&ymax=' + mixCrit.ymax +
    '&styles=' + encodeURIComponent(mixCrit.styles.join(',')) + '&match=' + mixCrit.match +
    '&genres=' + encodeURIComponent(mixCrit.genres.join(',')) + '&ds=' + encodeURIComponent(mixCrit.ds.join(',')) + '&dsp=' + encodeURIComponent(mixCrit.dsp.join(',')) + '&fx=' + encodeURIComponent(mixCrit.fx.join(',')) +
    ['xg', 'xs', 'xds', 'xfx', 'xm', 'lang', 'xl'].map(function(k){ return '&' + k + '=' + encodeURIComponent(mixCrit[k].join(',')); }).join('') + '&n=' + mixCrit.n + '&disc=' + mixCrit.disc + '&maxd=' + mixCrit.maxd;
}
function mixClear() { while (mixBody.firstChild) mixBody.removeChild(mixBody.firstChild); }
function mixDuration(sec) {
  var m = Math.round(sec / 60);
  return m < 60 ? T('mix.duration.min', {m: m}) : T('mix.duration.hm', {h: Math.floor(m / 60), m: m % 60});
}
function mixEnergyDots(e) {
  if (!e) return '';
  var s = '';
  for (var i = 1; i <= 5; i++) s += i <= e ? '●' : '○';
  return s;
}

function mixRender() {
  mixClear();
  if (mixState.view === 'preview' && mixState.result) return mixPreview();
  mixPick();
}

/* ---------- Selection ---------- */

function mixChip(label, on, onClick, cls) {
  var c = histEl('div', 'mxChip' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), label);
  c.addEventListener('click', onClick);
  return c;
}

function mixPick() {
  mixBody.appendChild(histEl('div', 'mxAsk', T('mix.ask')));
  mixTextBox();
  var chips = histEl('div', 'mxChips');
  function toggle(m) {
    var i = mixCrit.moods.indexOf(m);
    if (i >= 0) mixCrit.moods.splice(i, 1); else mixCrit.moods.push(m);
    mixCrit.styles = [];                                   /* styles depend on the mood */
    mixRender();
  }
  var more = mixState.more || MIX_MORE.some(function(m){ return mixCrit.moods.indexOf(m) >= 0; });
  MIX_CORE.concat(more ? MIX_MORE : []).forEach(function(m){
    chips.appendChild(mixChip((mixCrit.moods.indexOf(m) >= 0 ? '✓ ' : '') + mixName(m), mixCrit.moods.indexOf(m) >= 0, function(){ toggle(m); }));
  });
  if (!more) chips.appendChild(mixChip(T('mix.more'), false, function(){ mixState.more = true; mixRender(); }, 'mxMore'));
  mixBody.appendChild(chips);

  /* energy as range 1–5 */
  var enLabel = histEl('div', 'mxLabel', T('mix.energy'));
  mixBody.appendChild(enLabel);
  mixDual(mixBody, 1, 5, 1, mixCrit.emin, mixCrit.emax, T('mix.energy.low'), T('mix.energy.high'), function(a, b){
    return a === 1 && b === 5 ? T('mix.all') : a === b ? String(a) : a + '–' + b;
  }, function(a, b){ mixCrit.emin = a; mixCrit.emax = b; mixCount(); }, enLabel);

  /* genre (album's genre tag); appears as soon as the tag service reports genres */
  var genreWrap = histEl('div', 'mxGenre');
  genreWrap.appendChild(histEl('div', 'mxLabel', T('mix.genre')));
  var genreBox = histEl('div', 'mxChips mxGenres');
  genreWrap.appendChild(genreBox);
  mixBody.appendChild(genreWrap);
  mixState.genreWrap = genreWrap; mixState.genreBox = genreBox;
  mixGenres();

  /* fine-tuning */
  var fold = histEl('div', 'hFold mxFold' + (mixState.fine ? ' open' : ''));
  var fineLabel = histEl('span', '', '');
  fold.appendChild(fineLabel);
  mixState.fineLabel = fineLabel;
  mixFineLabel();
  var fine = histEl('div', 'mxFine');
  fine.style.display = mixState.fine ? '' : 'none';
  fold.addEventListener('click', function(){
    mixState.fine = !mixState.fine;
    fold.classList.toggle('open', mixState.fine);
    fine.style.display = mixState.fine ? '' : 'none';
  });
  mixBody.appendChild(fold); mixBody.appendChild(fine);

  /* Discogs styles from a description: shown while chosen, a tap removes one */
  [['lang', 'mix.lang', mixLangName], ['ds', 'mix.ds', mixDsName], ['dsp', 'mix.dsp', mixDsName], ['fx', 'mix.fx', mixFxName]].forEach(function(kind){
    var list = mixCrit[kind[0]];
    if (!list.length) return;
    fine.appendChild(histEl('div', 'mxLabel', T(kind[1])));
    var dsBox = histEl('div', 'mxChips');
    list.slice().forEach(function(d){
      dsBox.appendChild(mixChip('✓ ' + kind[2](d), true, function(){
        list.splice(list.indexOf(d), 1);
        mixRender(); mixCount();
      }, 'mxSmall'));
    });
    fine.appendChild(dsBox);
  });
  if (mixNotList().length) {
    fine.appendChild(histEl('div', 'mxLabel', T('mix.not')));
    var notBox = histEl('div', 'mxChips');
    mixNotList().forEach(function(n){
      var list = mixCrit[n.k], d = n.v;
      notBox.appendChild(mixChip('✕ ' + n.name, true, function(){
        list.splice(list.indexOf(d), 1);
        mixRender(); mixCount();
      }, 'mxSmall'));
    });
    fine.appendChild(notBox);
  }
  fine.appendChild(histEl('div', 'mxLabel', T('mix.style')));
  var styleBox = histEl('div', 'mxChips mxStyles');
  fine.appendChild(styleBox);
  var matchBox = histEl('div', 'mxSeg');
  fine.appendChild(matchBox);
  mixState.styleBox = styleBox; mixState.matchBox = matchBox;
  mixStyles();

  /* tempo (BPM) only if audio analyses exist (tools/essentia); hidden until the hit count arrives */
  var tempo = histEl('div', 'mxTempo');
  tempo.style.display = mixState.hasBpm || mixCrit.bmin || mixCrit.bmax ? '' : 'none';
  mixState.tempo = tempo;
  var tempoLabel = histEl('div', 'mxLabel', T('mix.tempo'));
  tempo.appendChild(tempoLabel);
  var bl = MIX_BPM[0], bh = MIX_BPM[1];
  mixDual(tempo, bl, bh, MIX_BPM[2], mixCrit.bmin || bl, mixCrit.bmax || bh, T('mix.tempo.slow'), T('mix.tempo.fast'), function(a, b){
    if (a === bl && b === bh) return T('mix.all');
    if (a === bl) return T('mix.bpm.max', {b: b});
    if (b === bh) return T('mix.bpm.min', {a: a});
    return a === b ? T('mix.bpm', {a: a}) : T('mix.bpm.range', {a: a, b: b});
  }, function(a, b){ mixCrit.bmin = a === bl ? 0 : a; mixCrit.bmax = b === bh ? 0 : b; mixCount(); }, tempoLabel);
  fine.appendChild(tempo);

  /* years (album's year); slider from the collection's range once the hit count reports it */
  var years = histEl('div', 'mxYears');
  mixState.years = years;
  fine.appendChild(years);
  mixYearsPaint();

  fine.appendChild(histEl('div', 'mxLabel', T('mix.length')));
  fine.appendChild(mixSeg([[25, T('mix.tracks', {n: 25})], [50, T('mix.tracks', {n: 50})], [100, T('mix.tracks', {n: 100})]], mixCrit.n, function(v){ mixCrit.n = v; }));
  fine.appendChild(histEl('div', 'mxLabel', T('mix.maxLen')));
  fine.appendChild(mixSeg([[0, T('mix.maxLen.none')], [10, T('mix.maxLen.min', {m: 10})], [20, T('mix.maxLen.min', {m: 20})], [30, T('mix.maxLen.min', {m: 30})]],
    mixCrit.maxd, function(v){ mixCrit.maxd = v; }));
  fine.appendChild(histEl('div', 'mxHint', T('mix.maxLen.hint')));
  fine.appendChild(histEl('div', 'mxLabel', T('mix.discovery')));
  fine.appendChild(mixSeg(MIX_DISC, mixCrit.disc, function(v){ mixCrit.disc = v; }));
  fine.appendChild(histEl('div', 'mxHint', T('mix.discovery.hint')));

  var hits = histEl('div', 'mxHits', ' ');
  mixState.hits = hits;
  mixBody.appendChild(hits);
  var go = histEl('button', 'mxGo', T('mix.build'));
  go.addEventListener('click', mixBuild);
  mixState.go = go;
  mixBody.appendChild(go);
  mixCount();
}

/* ---------- Description ("ruhiger Jazz für abends") ---------- */
/* The tag service turns the text into the criteria below (tags/mixtext.js, word list, no language model); the chips then
   show what was understood, and the mix is built right away */
function mixTextBox() {
  var form = document.createElement('form');
  form.className = 'mxText';
  var inp = document.createElement('input');
  inp.type = 'search'; inp.className = 'mxTextIn'; inp.placeholder = T('mix.text.placeholder');
  inp.setAttribute('enterkeyhint', 'go'); inp.autocomplete = 'off';
  inp.value = mixState.textQ || '';
  var go = histEl('button', 'mxTextGo', T('mix.text.go'));
  go.type = 'submit';
  /* × in the field: empties it (the browser's own clear button is hidden, it looks different everywhere) */
  var wrap = histEl('div', 'mxTextWrap'), clr = histEl('button', 'mxTextClr', '×');
  clr.type = 'button'; clr.title = T('mix.text.clear'); clr.setAttribute('aria-label', T('mix.text.clear'));
  function clrShow() { clr.style.display = inp.value ? '' : 'none'; }
  clr.addEventListener('click', function(ev){
    ev.preventDefault();
    inp.value = ''; mixState.textQ = ''; note.style.display = 'none'; clrShow(); inp.focus();
  });
  inp.addEventListener('input', clrShow);
  wrap.appendChild(inp); wrap.appendChild(clr);
  form.appendChild(wrap); form.appendChild(go);
  var note = histEl('div', 'mxHint mxTextNote', '');
  note.style.display = 'none';
  clrShow();
  form.addEventListener('submit', function(ev){
    ev.preventDefault();
    var q = inp.value.trim();
    mixState.textQ = inp.value;
    if (!q) return;
    inp.blur();
    go.disabled = true;
    tagGetJson('/moodmix/text?q=' + encodeURIComponent(q)).then(function(r){
      note.style.display = 'none';
      go.disabled = false;
      if (!r || !r.ok) throw new Error('kein Ergebnis');
      if (!r.found.length) {
        note.textContent = T('mix.text.none') + mixTextLeft(r);
        note.style.display = '';
        return;
      }
      var c = r.crit;
      mixCrit = {moods: c.moods, emin: c.emin, emax: c.emax, bmin: c.bmin, bmax: c.bmax, ymin: c.ymin, ymax: c.ymax, styles: c.styles,
                 match: c.match, genres: c.genres, ds: c.ds || [], dsp: c.dsp || [], fx: c.fx || [],
                 xg: c.xg || [], xs: c.xs || [], xds: c.xds || [], xfx: c.xfx || [], xm: c.xm || [], lang: c.lang || [], xl: c.xl || [], n: c.n, disc: c.disc, maxd: mixCrit.maxd};
      mixState.text = {q: q, left: mixTextLeft(r), crit: JSON.stringify(mixCrit)};
      mixState.styles = null; mixState.styleKey = null; mixState.genreKey = null;
      mixSave();
      mixBuild();
    }).catch(function(){
      go.disabled = false;
      note.textContent = T('mix.offline');
      note.style.display = '';
    });
  });
  mixBody.appendChild(form);
  /* the word list knows English and German only: say so where the app speaks another language */
  if (T('mix.text.lang')) mixBody.appendChild(histEl('div', 'mxHint mxTextNote', T('mix.text.lang')));
  mixBody.appendChild(note);
  mixBody.appendChild(histEl('div', 'mxHint mxTextOr', T('mix.text.or')));
}
/* what the word list left out: " Nicht berücksichtigt: Paris, ohne Metal" */
function mixTextLeft(r) {
  var left = (r.skipped || []).map(function(x){ return x.why === 'missing' ? T('mix.text.missing', {t: x.t}) : x.why === 'noaudio' ? T('mix.text.noaudio', {t: x.t}) : T('mix.text.neg', {t: x.t}); })
    .concat(r.unknown || []);
  return left.length ? ' ' + T('mix.text.left', {list: left.join(', ')}) + '.' : '';
}

/* Range with two stacked sliders (energy, tempo); fmt(a, b) -> display, set(a, b) on every change;
   label: caption, next to it "all" (resets the range) while a range is selected */
function mixDual(parent, min, max, step, a0, b0, left, right, fmt, set, label) {
  var en = histEl('div', 'mxEnergy');
  var track = histEl('div', 'mxTrack'), fill = histEl('div', 'mxFill');
  track.appendChild(fill);
  var lo = document.createElement('input'), hi = document.createElement('input');
  [lo, hi].forEach(function(r){ r.type = 'range'; r.min = min; r.max = max; r.step = step; r.className = 'mxRange'; });
  lo.value = a0; hi.value = b0;
  var ends = histEl('div', 'mxEnds');
  ends.appendChild(histEl('span', '', left));
  var val = histEl('span', 'mxVal');
  ends.appendChild(val);
  ends.appendChild(histEl('span', '', right));
  var reset = null;
  if (label) {
    reset = histEl('span', 'mxReset', T('mix.all'));
    reset.title = T('mix.reset');
    reset.addEventListener('click', function(ev){
      ev.stopPropagation();
      lo.value = min; hi.value = max; changed(lo);
    });
    label.appendChild(reset);
  }
  function paint() {
    var a = +lo.value, b = +hi.value, w = max - min;
    if (reset) reset.style.display = a > min || b < max ? '' : 'none';
    fill.style.left = ((a - min) / w * 100) + '%';
    fill.style.right = ((max - b) / w * 100) + '%';
    val.textContent = fmt(a, b);
  }
  function changed(which) {
    var a = +lo.value, b = +hi.value;
    if (a > b) { if (which === lo) hi.value = b = a; else lo.value = a = b; }
    paint(); set(a, b);
  }
  lo.addEventListener('input', function(){ changed(lo); });
  hi.addEventListener('input', function(){ changed(hi); });
  en.appendChild(track); en.appendChild(lo); en.appendChild(hi);
  parent.appendChild(en); parent.appendChild(ends);
  paint();
}

/* year slider: left/right end = open (0); range from the collection (rounded to decades), selected bounds always inside */
function mixYearSpan() {
  var sp = mixState.yearSpan;
  if (!sp) return null;
  var lo = Math.floor(sp[0] / 10) * 10, hi = Math.max(sp[1], lo + 10);
  if (mixCrit.ymin && mixCrit.ymin <= lo) lo = Math.floor(mixCrit.ymin / 10) * 10 - 10;
  if (mixCrit.ymax && mixCrit.ymax >= hi) hi = mixCrit.ymax + 1;
  return [lo, hi];
}
function mixYearText(a, b) {
  if (!a && !b) return T('mix.all');
  if (!a) return T('mix.year.max', {b: b});
  if (!b) return T('mix.year.min', {a: a});
  return a === b ? String(a) : a + '\u2060–\u2060' + b;
}
function mixYearsPaint() {
  var box = mixState.years, sp = mixYearSpan();
  if (!box) return;
  while (box.firstChild) box.removeChild(box.firstChild);
  box.style.display = sp ? '' : 'none';
  if (!sp) return;
  var lo = sp[0], hi = sp[1];
  var yearLabel = histEl('div', 'mxLabel', T('mix.years'));
  box.appendChild(yearLabel);
  mixDual(box, lo, hi, 1, mixCrit.ymin || lo, mixCrit.ymax || hi, T('mix.years.old'), T('mix.years.new'), function(a, b){
    return mixYearText(a === lo ? 0 : a, b === hi ? 0 : b);
  }, function(a, b){ mixCrit.ymin = a === lo ? 0 : a; mixCrit.ymax = b === hi ? 0 : b; mixCount(); }, yearLabel);
  box.appendChild(histEl('div', 'mxHint', T('mix.years.hint')));
}

/* choice from fixed values (length, discovery level, style combination) */
function mixSeg(opts, cur, set) {
  var seg = histEl('div', 'mxSeg');
  opts.forEach(function(o){
    var b = histEl('div', 'mxSegB' + (o[0] === cur ? ' on' : ''), o[1]);
    b.addEventListener('click', function(){
      set(o[0]); mixSave();
      Array.prototype.forEach.call(seg.children, function(x){ x.classList.toggle('on', x === b); });
      mixCount();
    });
    seg.appendChild(b);
  });
  return seg;
}

/* style chips: the most frequent styles among the hits for the selected mood */
function mixStyles() {
  var box = mixState.styleBox, mb = mixState.matchBox;
  if (!box) return;
  while (box.firstChild) box.removeChild(box.firstChild);
  while (mb.firstChild) mb.removeChild(mb.firstChild);
  var list = mixState.styles || [];
  mixCrit.styles.forEach(function(s){ if (!list.some(function(x){ return x[0] === s; })) list = list.concat([[s, 0]]); });
  if (!list.length) { box.appendChild(histEl('div', 'mxHint', T('mix.noStyles'))); return; }
  list.slice(0, 16).forEach(function(x){
    var on = mixCrit.styles.indexOf(x[0]) >= 0;
    box.appendChild(mixChip((on ? '✓ ' : '') + x[0], on, function(){
      var i = mixCrit.styles.indexOf(x[0]);
      if (i >= 0) mixCrit.styles.splice(i, 1); else mixCrit.styles.push(x[0]);
      mixStyles(); mixCount();
    }, 'mxSmall'));
  });
  if (mixCrit.styles.length > 1) {
    mb.appendChild(mixSeg([['any', T('mix.match.any')], ['all', T('mix.match.all')]], mixCrit.match, function(v){ mixCrit.match = v; }));
  }
}

/* genre chips: genres among the hits for the selected mood, most frequent first */
function mixGenres() {
  var box = mixState.genreBox;
  if (!box) return;
  while (box.firstChild) box.removeChild(box.firstChild);
  var list = mixState.genres || [];
  mixCrit.genres.forEach(function(g){ if (!list.some(function(x){ return x[0].toLowerCase() === g; })) list = list.concat([[g, 0]]); });
  mixState.genreWrap.style.display = list.length ? '' : 'none';
  var on = function(x){ return mixCrit.genres.indexOf(x[0].toLowerCase()) >= 0; };
  var shown = mixState.genresMore ? list : list.filter(function(x, i){ return i < MIX_GENRES || on(x); });
  shown.forEach(function(x){
    box.appendChild(mixChip((on(x) ? '✓ ' : '') + x[0], on(x), function(){
      var g = x[0].toLowerCase(), i = mixCrit.genres.indexOf(g);
      if (i >= 0) mixCrit.genres.splice(i, 1); else mixCrit.genres.push(g);
      mixGenres(); mixCount();
    }, 'mxSmall'));
  });
  if (shown.length < list.length) box.appendChild(mixChip(T('mix.more'), false, function(){ mixState.genresMore = true; mixGenres(); }, 'mxMore mxSmall'));
}

/* fine-tuning collapsed but differing from the defaults: "(active)" after the heading */
function mixFineActive() {
  return mixCrit.styles.length > 0 || mixCrit.ds.length > 0 || mixCrit.dsp.length > 0 || mixCrit.fx.length > 0 || mixCrit.lang.length > 0 || mixNotList().length > 0 || !!mixCrit.bmin || !!mixCrit.bmax || !!mixCrit.ymin || !!mixCrit.ymax || mixCrit.n !== 50 || mixCrit.disc !== 0.5 || mixCrit.maxd !== MIX_MAXD;
}
function mixFineLabel() {
  if (mixState.fineLabel) mixState.fineLabel.textContent = T('mix.fine') + (mixFineActive() ? ' ' + T('mix.fine.active') : '');
}

/* live hit count (slightly delayed, so the slider does not query on every step) */
function mixCount() {
  mixSave();
  mixFineLabel();
  clearTimeout(mixCountTimer);
  var seq = ++mixCountSeq;
  mixCountTimer = setTimeout(function(){
    tagGetJson('/moodmix?count=1&' + mixQuery()).then(function(r){
      if (seq !== mixCountSeq || !mixState.hits) return;
      mixState.hasBpm = r.bpm > 0;
      if (mixState.tempo && mixState.hasBpm) mixState.tempo.style.display = '';
      var yk = JSON.stringify(r.years || null);
      if (yk !== mixState.yearKey) { mixState.yearKey = yk; mixState.yearSpan = r.years || null; mixYearsPaint(); }
      var styleKey = JSON.stringify(r.styles || []);
      if (styleKey !== mixState.styleKey) { mixState.styleKey = styleKey; mixState.styles = r.styles || []; mixStyles(); }
      var genreKey = JSON.stringify(r.genres || []);
      if (genreKey !== mixState.genreKey) { mixState.genreKey = genreKey; mixState.genres = r.genres || []; mixGenres(); }
      var h = mixState.hits;
      h.className = 'mxHits';
      if (!r.rated) {
        h.textContent = T('mix.hits.unrated');
        mixState.go.disabled = true;
        return;
      }
      mixState.go.disabled = false;
      var few = r.count < Math.min(mixCrit.n, 20);
      if (mixCrit.moods.length) {                        /* the count is main hits only (mood at first place) */
        var m = mixCrit.moods.map(mixName).join(' / ');
        h.textContent = !r.count ? T('mix.hits.mainNone', {m: m}) : r.count < mixCrit.n ? T('mix.hits.mainFill', {n: r.count, m: m}) : T('mix.hits.main', {n: r.count, m: m});
        if (few) h.className += ' warn';
      }
      else if (!r.count) { h.textContent = mixCrit.ymin || mixCrit.ymax ? T('mix.hits.noneYears') : mixCrit.bmin || mixCrit.bmax ? T('mix.hits.noneTempo') : T('mix.hits.none'); h.className += ' warn'; }
      else if (r.count < mixCrit.n) { h.textContent = T('mix.hits.few', {n: r.count}); if (few) h.className += ' warn'; }
      else h.textContent = T('mix.hits.ok', {n: r.count});
    }).catch(function(){ if (seq === mixCountSeq && mixState.hits) mixState.hits.textContent = T('mix.offline'); });
  }, 200);
}

function mixBuild() {
  if (mixState.go) { mixState.go.disabled = true; mixState.go.textContent = T('mix.building'); }
  tagGetJson('/moodmix?' + mixQuery()).then(function(r){
    if (!r || !r.ok) throw new Error('kein Ergebnis');
    mixState.result = r;
    mixState.view = 'preview';
    mixRender();
    mixBody.scrollTop = 0;
  }).catch(function(){
    if (mixState.go) { mixState.go.disabled = false; mixState.go.textContent = T('mix.build'); }
    if (mixState.hits) mixState.hits.textContent = T('mix.buildFailed');
  });
}

/* ---------- Preview ---------- */

function mixSummary() {
  var parts = mixCrit.moods.map(mixName);
  if (!parts.length) parts.push(T('mix.sum.allMoods'));
  parts.push(mixCrit.emin === 1 && mixCrit.emax === 5 ? T('mix.sum.anyEnergy') : T('mix.sum.energy', {e: mixCrit.emin === mixCrit.emax ? mixCrit.emin : mixCrit.emin + '\u2060–\u2060' + mixCrit.emax}));
  if (mixCrit.bmin || mixCrit.bmax) parts.push(!mixCrit.bmax ? T('mix.sum.bpmMin', {a: mixCrit.bmin}) : !mixCrit.bmin ? T('mix.sum.bpmMax', {b: mixCrit.bmax}) :
    T('mix.sum.bpmRange', {a: mixCrit.bmin, b: mixCrit.bmax}));
  if (mixCrit.ymin || mixCrit.ymax) parts.push(mixYearText(mixCrit.ymin, mixCrit.ymax));
  var gs = mixCrit.genres;                     /* without selection: the genres in the result */
  if (!gs.length && mixState.result) mixState.result.tracks.forEach(function(x){ var g = String(x.ge || '').toLowerCase(); if (g && gs.indexOf(g) < 0) gs = gs.concat([g]); });
  if (gs.length) parts.push(gs.length === 1 ? mixGenreName(gs[0]) : T('mix.sum.genres', {n: gs.length}));
  return parts.join(' · ');
}

/* Discogs styles are stored lowercase: "hard bop" -> "Hard Bop" (the tree's spelling is in the tracks of the result) */
function mixDsName(d) {
  var tr = (mixState.result && mixState.result.tracks) || [];
  for (var i = 0; i < tr.length; i++) for (var j = 0; j < (tr[i].ds || []).length; j++) if (String(tr[i].ds[j]).toLowerCase() === d) return tr[i].ds[j];
  return d.replace(/(^|[\s-])([a-z])/g, function(m, a, b){ return a + b.toUpperCase(); });
}

/* attribute of the audio analysis -> its name ("i:piano" -> "Klavier"); themes without a text: the class name */
function mixFxName(f) {
  var k = 'fx.' + f, s = T(k);
  if (s !== k) return s;
  var n = String(f).replace(/^[a-z]:/, '');
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/* selected genres are stored lowercase in mixCrit; the library's spelling is displayed */
/* what the description leaves out, with display names */
function mixNotList() {
  var names = {xg: mixGenreName, xs: function(v){ return v; }, xds: mixDsName, xfx: mixFxName, xm: mixName, xl: mixLangName}, out = [];
  ['xg', 'xs', 'xds', 'xfx', 'xm', 'xl'].forEach(function(k){ (mixCrit[k] || []).forEach(function(v){ out.push({k: k, v: v, name: names[k](v)}); }); });
  return out;
}

/* language of the vocals ('de') -> its name, as in the tag editor's language menu */
var MIX_LANG3 = {de: 'deu', en: 'eng', fr: 'fra', it: 'ita', es: 'spa', nl: 'nld', pt: 'por'};
function mixLangName(l) { return MIX_LANG3[l] ? T('tag.lang.' + MIX_LANG3[l]) : String(l).toUpperCase(); }

function mixGenreName(g) {
  var all = (mixState.genres || []).concat((mixState.result && mixState.result.tracks || []).map(function(x){ return [x.ge || '']; }));
  for (var i = 0; i < all.length; i++) if (String(all[i][0]).toLowerCase() === g) return all[i][0];
  return g.charAt(0).toUpperCase() + g.slice(1);
}

function mixPreview() {
  var r = mixState.result, tracks = r.tracks;
  var head = histEl('div', 'mxHead');
  var info = histEl('div', 'mxSum');
  info.appendChild(histEl('div', 'mxSumT', mixSummary()));
  if (mixCrit.genres.length > 1) info.appendChild(histEl('div', 'mxSumS', mixCrit.genres.map(mixGenreName).join(' · ')));
  if (mixCrit.styles.length) info.appendChild(histEl('div', 'mxSumS', mixCrit.styles.join(mixCrit.match === 'all' ? ' + ' : ' · ')));
  if (mixCrit.ds.length) info.appendChild(histEl('div', 'mxSumS', T('mix.ds.sum', {list: mixCrit.ds.map(mixDsName).join(' · ')})));
  if (mixCrit.dsp.length) info.appendChild(histEl('div', 'mxSumS', T('mix.dsp.sum', {list: mixCrit.dsp.map(mixDsName).join(' · ')})));
  if (mixCrit.fx.length) info.appendChild(histEl('div', 'mxSumS', T('mix.fx.sum', {list: mixCrit.fx.map(mixFxName).join(' · ')})));
  if (mixCrit.lang.length) info.appendChild(histEl('div', 'mxSumS', T('mix.lang.sum', {list: mixCrit.lang.map(mixLangName).join(' · ')})));
  if (mixNotList().length) info.appendChild(histEl('div', 'mxSumS', T('mix.not.sum', {list: mixNotList().map(function(n){ return n.name; }).join(' · ')})));
  var tx = mixState.text;
  if (tx && tx.crit === JSON.stringify(mixCrit)) {                 /* from a description and not changed since */
    info.appendChild(histEl('div', 'mxSumN', T('mix.text.from', {q: tx.q}) + tx.left));
  }
  var total = tracks.reduce(function(s, x){ return s + (x.d || 0); }, 0);
  head.appendChild(info);
  var edit = histEl('div', 'mxEdit', T('mix.edit'));
  edit.addEventListener('click', function(){ mixState.view = 'pick'; mixRender(); });
  head.appendChild(edit);
  mixBody.appendChild(head);

  var wide = mixCrit.bmin || mixCrit.bmax;              /* energy and tempo relaxed, otherwise energy only */
  if (r.level) mixBody.appendChild(histEl('div', 'mxHits warn', r.level === 1
    ? (wide ? T('mix.level1.tempo') : T('mix.level1'))
    : (wide ? T('mix.level2.tempo') : T('mix.level2'))));
  if (!tracks.length) {
    mixBody.appendChild(histEl('div', 'mxHits', T('mix.empty')));
    return;
  }

  var reroll = histEl('button', 'mxIcon', '');
  reroll.title = T('mix.reroll');
  reroll.innerHTML = '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';
  reroll.addEventListener('click', function(ev){ ev.stopPropagation(); reroll.classList.add('spin'); mixBuild(); });
  var add = queueAddButton(function(){ return mixItems(tracks); }, tracks.length);
  mixBody.appendChild(playRow(T('mix.play'), T('mix.tracks', {n: tracks.length}) + (total ? ' · ' + mixDuration(total) : ''),
    function(){ mixPlay(tracks, true); }, [reroll, add]));   /* row as on the album and artist page (browse.js) */
  mixBody.appendChild(listHint(T('mix.hint')));

  var list = histEl('div', 'mxList'), rows = [];
  tracks.forEach(function(x, i){
    var dir = x.f.replace(/\/[^\/]*$/, '');
    var row = histEl('div', 'sRow mxRow');
    row.appendChild(histEl('div', 'mxNo', String(i + 1)));
    row.appendChild(histImg(histAlbumArt(x.ar, x.al, dir)));
    var meta = histEl('div', 'sMeta');
    meta.appendChild(histEl('div', 'sTitle', x.ti));
    meta.appendChild(histEl('div', 'sSub', x.ar));
    var dsHit = (x.ds || []).filter(function(d){ var k = String(d).toLowerCase(); return mixCrit.ds.indexOf(k) >= 0 || mixCrit.dsp.indexOf(k) >= 0; });
    var fxHit = (x.fx || []).filter(function(f){ return mixCrit.fx.indexOf(f) >= 0; }).map(mixFxName);
    var why = x.mood.map(mixName).concat(x.y && (mixCrit.ymin || mixCrit.ymax) ? [String(x.y)] : [], x.ge ? [x.ge] : [], dsHit, fxHit, x.style.slice(0, 2));
    if (x.bpm) why.push(x.bpm + '\u00a0BPM');
    if (x.src === 'artist') why.push(T('mix.why.artist'));
    meta.appendChild(histEl('div', 'mxWhy', why.join(' · ')));
    row.appendChild(meta);
    var dots = histEl('div', 'mxDots', mixEnergyDots(x.energy) || '\u24d8');   /* without energy: (i), the sheet stays reachable */
    dots.title = T('mix.why.open');
    dots.addEventListener('click', function(ev){ ev.stopPropagation(); mixWhyShow(x); });
    row.appendChild(dots);
    tracksRowTools(row, x, tracks, function(){                /* pen, ✕, tap: from this track (discover.js) */
      var keep = mixBody.scrollTop;
      mixRender();                                             /* numbers and play row anew */
      mixBody.scrollTop = keep;
    }, function(from){ mixPlay(from, true); });
    list.appendChild(row);
    rows.push(row);
  });
  mixBody.appendChild(list);
  tracksRateRows(tracks.slice(), rows, function(){ return list.isConnected; });
}

/* ---------- Why is this track in the mix? (tap on the energy dots) ---------- */
/* one line per criterion, marks as in the signal path panel (SP_MARK): ok fits, bad only through relaxing, info neutral */
function mixWhySteps(x) {
  var c = mixCrit, out = [];
  function step(s, k, v) { out.push({s: s, t: T(k, v)}); }
  var range = c.emin > 1 || c.emax < 5;
  if (c.moods.length) {
    var p = typeof x.place === 'number' ? x.place : -1, m = p >= 0 ? mixName(x.mood[p]) : '';
    if (p === 0) step('ok', 'mix.why.mood.main', {m: m});
    else if (p === 1) step('info', 'mix.why.mood.second', {m: m, first: mixName(x.mood[0])});
    else if (p > 1) step('bad', 'mix.why.mood.later', {m: m, n: p + 1});
    if (x.mood.length > 1) step('info', 'mix.why.moods', {list: x.mood.map(mixName).join(' · ')});
  }
  var src = x.esrc === 'audio' ? T('mix.why.esrc.audio') : T('mix.why.esrc.tags');
  if (!x.energy) step(range ? 'bad' : 'info', range ? 'mix.why.energy.noneWide' : 'mix.why.energy.none');
  else if (!range) step('info', 'mix.why.energy', {e: x.energy, src: src});
  else if (x.energy >= c.emin && x.energy <= c.emax) step('ok', 'mix.why.energy', {e: x.energy, src: src});
  else step('bad', 'mix.why.energy.wide', {e: x.energy, src: src, a: c.emin, b: c.emax});
  if (c.bmin || c.bmax) {
    var lo = c.bmin || 0, hi = c.bmax || 999;
    if (!x.bpm) step('bad', 'mix.why.bpm.none');
    else step(x.bpm >= lo && x.bpm <= hi ? 'ok' : 'bad', x.bpm >= lo && x.bpm <= hi ? 'mix.why.bpm' : 'mix.why.bpm.wide', {b: x.bpm});
  }
  if (c.styles.length) {
    var hits = x.style.filter(function(s){ return c.styles.indexOf(s) >= 0; });
    if (hits.length) step('ok', 'mix.why.style', {s: hits.join(' · ')});
    else step('bad', 'mix.why.style.none');
  }
  if (c.genres.length && x.ge) step('ok', 'mix.why.genre', {g: x.ge});
  if (c.ds.length || c.dsp.length) {
    var dh = (x.ds || []).filter(function(d){ var k = String(d).toLowerCase(); return c.ds.indexOf(k) >= 0 || c.dsp.indexOf(k) >= 0; });
    if (dh.length) step('ok', 'mix.why.ds', {s: dh.join(' · ')});
  }
  if (c.fx && c.fx.length) {
    var fh = (x.fx || []).filter(function(f){ return c.fx.indexOf(f) >= 0; });
    if (fh.length) step('ok', 'mix.why.fx', {s: fh.map(mixFxName).join(' · ')});
  }
  if ((c.ymin || c.ymax) && x.y) step('ok', 'mix.why.year', {y: x.y});
  var plays = x.plays ? T('mix.why.plays', {n: x.plays}) : T('mix.why.plays.none');
  if (c.disc === 0) plays += ' ' + T('mix.why.disc.favorites');
  else if (c.disc === 1) plays += ' ' + T('mix.why.disc.hidden');
  out.push({s: 'info', t: plays});
  if (x.src === 'artist') step('bad', 'mix.why.src.artist');
  else if (x.src === 'audio') step('info', 'mix.why.src.audio');
  else step('ok', 'mix.why.src.track');
  return out;
}
var mixWhySheet = null;
function mixWhyShow(x) {
  if (!mixWhySheet) {
    mixWhySheet = document.createElement('div'); mixWhySheet.id = 'mixWhySheet';
    mixWhySheet.innerHTML = '<div class="spHead"></div><ul class="spSteps"></ul><div class="spSum"></div><div class="spBtns"><button class="amSheetBtn ok"></button></div>';
    mixWhySheet.querySelector('button').addEventListener('click', function(ev){ ev.stopPropagation(); mixWhySheet.classList.remove('on'); });
    mixWhySheet.addEventListener('click', function(ev){ ev.stopPropagation(); });
    document.addEventListener('click', function(ev){
      if (mixWhySheet.classList.contains('on') && !ev.target.closest('#mixWhySheet, .mxDots')) mixWhySheet.classList.remove('on');
    });
    document.body.appendChild(mixWhySheet);
  }
  mixWhySheet.querySelector('.spHead').textContent = T('mix.why.title', {t: x.ti, a: x.ar});
  var list = mixWhySheet.querySelector('.spSteps');
  while (list.firstChild) list.removeChild(list.firstChild);
  mixWhySteps(x).forEach(function(st){
    var li = document.createElement('li'); li.className = 'spStep ' + st.s;
    var mk = document.createElement('span'); mk.className = 'spMark'; mk.textContent = SP_MARK[st.s];
    var tx = document.createElement('span'); tx.className = 'spText'; tx.textContent = st.t;
    li.appendChild(mk); li.appendChild(tx); list.appendChild(li);
  });
  mixWhySheet.querySelector('.spSum').textContent = T('mix.why.dots');
  mixWhySheet.querySelector('button').textContent = T('amexport.close');
  mixWhySheet.classList.add('on');
}

/* replace: replace the queue and play from track 1; otherwise append at the end */
function mixItems(tracks) {
  return tracks.map(function(x){
    return {uri: 'music-library/' + x.f, service: 'mpd', type: 'song', title: x.ti, artist: x.ar, album: x.al};
  });
}
/* tell Xplorio Art which mix plays, so "auto" chooses one world from the criteria for the whole mix (tags/art.js) */
function mixTellArt(tracks) {
  if (typeof tagPost !== 'function') return;
  tagPost('/art/mix', {moods: mixCrit.moods, emin: mixCrit.emin, emax: mixCrit.emax, styles: mixCrit.styles,
    tracks: tracks.map(function(x){ return {ar: x.ar, ti: x.ti}; })}).catch(function(){ /* without Art: nothing to tell */ });
}
function mixPlay(tracks, replace) {
  var items = mixItems(tracks);
  mixTellArt(tracks);
  if (!replace && typeof amPlayItems === 'function' && amPlayItems(items, true)) return;   /* "Apple Music" mode: append there */
  if (!replace) { player.add(items); closeAllOverlays(); showToast(T('mix.added', {n: items.length})); return; }
  playItems(items);
}

/* show the tab only if the tag service is running; the first time (nothing selected yet) start with the mix */
whenTags(function(){
  document.getElementById('plTab0').style.display = '';
  var stored = null;
  try { stored = localStorage.getItem('plTab'); } catch (e) { /* ignore */ }
  if (stored === null || stored === '0') plTabActive = 0;
});
