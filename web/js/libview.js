/* Library overview: tab "Library" next to the statistics (history.js) and the browse pages behind it
   (browseStack entry {kind:'libstat', f, list}). What is in the library, counted from tags, mood tags and the audio
   analysis (tag service GET /libstats, tags/libstats.js), as bars in the style of the statistics.
   A tap on a bar either goes one level deeper (the same overview, filtered) or opens the albums or tracks behind it:
   - year, and anything with only a few albums (album values) or tracks (track values) left: the list, a chart of a
     handful of albums says nothing;
   - an artist from the whole library: the artist page, it already has everything about them;
   - everything else: one level deeper, the filter grows (chips above, ✕ takes one away).
   On every level the dice plays a random mix from exactly the tracks of the view (POST /randommix {lib}).
   Classic script, shared global scope; loaded after genre.js. */
var LIB_FEW_ALBUMS = 6;          /* album values: up to this many albums the list opens right away */
var LIB_FEW_TRACKS = 30;         /* track values: up to this many tracks */
var LIB_SHOW = 8;                /* rows of a long list before "show all" */
var LIB_ALBUM_DIMS = ['ge', 'dec', 'yr', 'fmt', 'q'];
var LIB_MULTI = ['inst', 'theme', 'snd'];
var libSeq = 0;

function libIsTrackFilter(f) { return Object.keys(f).some(function(d){ return LIB_ALBUM_DIMS.indexOf(d) < 0; }); }
function libWith(f, d, v) {
  var o = {};
  Object.keys(f).forEach(function(k){ o[k] = Array.isArray(f[k]) ? f[k].slice() : f[k]; });
  if (LIB_MULTI.indexOf(d) >= 0) o[d] = (o[d] || []).concat([v]); else o[d] = v;
  return o;
}
function libWithout(f, d, v) {
  var o = libWith(f, '_', null);
  delete o._;
  if (LIB_MULTI.indexOf(d) >= 0) { o[d] = o[d].filter(function(x){ return x !== v; }); if (!o[d].length) delete o[d]; }
  else delete o[d];
  return o;
}
function libQuery(f, list) { return '/libstats?f=' + encodeURIComponent(JSON.stringify(f)) + (list ? '&list=' + list : ''); }

/* names of the values */
function libCap(s) { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); }
function libBpmName(b) { return b < 60 ? T('lib.bpm.below', {n: 60}) : b >= 180 ? T('lib.bpm.above', {n: 180}) : T('lib.bpm.range', {from: b, to: b + 19}); }
function libValueName(d, v) {
  if (d === 'mood') return mixName(v);
  if (d === 'dec') return T('disc.decade', {d: v});
  if (d === 'en') return T('lib.energy', {e: v});
  if (d === 'bpm') return libBpmName(v);
  if (d === 'q') return T('lib.q.' + v);
  if (d === 'voice') return libCap(mixFxName('v:' + v));
  if (d === 'inst') return mixFxName('i:' + v);
  if (d === 'theme') return mixFxName('t:' + v);
  if (d === 'snd') return libCap(mixFxName('s:' + v));
  if (d === 'lang') return mixLangName(v);
  if (d === 'st') return libCap(v);
  if (d === 'ar') return histArtistName(v);
  return String(v);
}
function libTitle(f) {
  var parts = [];
  Object.keys(f).forEach(function(d){ [].concat(f[d]).forEach(function(v){ parts.push(libValueName(d, v)); }); });
  return parts.length ? parts.join(' · ') : T('lib.title');
}

/* a tap on a bar: deeper, list or artist page */
function libTap(f, d, v, n, na) {
  var nf = libWith(f, d, v), track = libIsTrackFilter(nf);
  if (d === 'ar' && !Object.keys(f).length) return openBrowse({kind: 'artist', artist: v});
  if (d === 'yr' || (track ? n <= LIB_FEW_TRACKS : na <= LIB_FEW_ALBUMS))
    return openBrowse({kind: 'libstat', f: nf, list: true, tab: track ? 'tracks' : 'albums'});
  openBrowse({kind: 'libstat', f: nf});
}

/* horizontal bars (like the genres of the statistics): [[value, tracks, albums], …]; byAlbum: albums are counted */
function libHBars(title, d, list, f, byAlbum) {
  var box = histEl('div', 'hChart libChart');
  var head = browseHeading(title);
  head.appendChild(histEl('span', 'hPick', byAlbum ? T('lib.unit.albums') : T('lib.unit.tracks')));
  box.appendChild(head);
  var max = Math.max.apply(null, list.map(function(x){ return byAlbum ? x[2] : x[1]; }).concat([1]));
  var more = null;
  list.forEach(function(x, i){
    var c = byAlbum ? x[2] : x[1];
    var row = histEl('div', 'hgRow' + (i >= LIB_SHOW ? ' libHidden' : ''));
    row.appendChild(histEl('div', 'hgName', libValueName(d, x[0])));
    var bar = histEl('div', 'hgBar'), fill = histEl('div', 'hFill');
    fill.style.width = Math.max(1, Math.round(c / max * 100)) + '%';
    bar.appendChild(fill);
    row.appendChild(bar);
    row.appendChild(histEl('div', 'hgN', langNum(c)));
    row.addEventListener('click', function(){ libTap(f, d, x[0], x[1], x[2]); });
    box.appendChild(row);
  });
  if (list.length > LIB_SHOW) {
    more = histEl('div', 'ckMore libMore', T('lib.showAll', {k: langNum(list.length)}));
    more.addEventListener('click', function(){
      [].forEach.call(box.querySelectorAll('.libHidden'), function(r){ r.classList.remove('libHidden'); });
      box.removeChild(more);
    });
    box.appendChild(more);
  }
  return box;
}

/* vertical bars for ordered values (decades, years, energy, tempo); a tap goes deeper like the rows */
function libVBars(title, d, list, f, byAlbum, short) {
  var values = list.map(function(x){ return byAlbum ? x[2] : x[1]; });
  var labels = list.map(function(x){ return short ? short(x[0]) : libValueName(d, x[0]); });
  var every = Math.max(1, Math.ceil(list.length / 8));
  var box = histBars(title + ' · ' + (byAlbum ? T('lib.unit.albums') : T('lib.unit.tracks')), values, labels, every,
    list.map(function(x){ return libValueName(d, x[0]); }), {onSel: function(i){ if (i >= 0) libTap(f, d, list[i][0], list[i][1], list[i][2]); }});
  box.classList.add('libChart');
  return box;
}

/* how complete tags and analysis are (percent of the tracks of the view) */
function libDone(o) {
  var box = histEl('div', 'hChart libChart libDone');
  box.appendChild(browseHeading(T('lib.done.head')));
  var all = o.total.tracks || 1, dn = o.done;
  [['ge', dn.ge, all], ['yr', dn.yr, all], ['tags', dn.tags, all], ['mood', dn.mood, all],
   ['au', dn.au, all], ['xv', dn.xv, all], ['lang', dn.lang, dn.vocal]].forEach(function(x){
    if (!x[2] || ((x[0] === 'au' || x[0] === 'xv') && !o.audio && !x[1])) return;   /* no analysis at all: say it once below */
    var p = Math.round(x[1] * 100 / x[2]);
    var row = histEl('div', 'hgRow libDoneRow');
    row.title = T('lib.done.of', {n: langNum(x[1]), all: langNum(x[2])});
    row.appendChild(histEl('div', 'hgName', T('lib.done.' + x[0])));
    var bar = histEl('div', 'hgBar'), fill = histEl('div', 'hFill');
    fill.style.width = Math.max(1, p) + '%';
    bar.appendChild(fill);
    row.appendChild(bar);
    row.appendChild(histEl('div', 'hgN', p + '\u00a0%'));
    box.appendChild(row);
  });
  box.appendChild(browseNote(o.audio ? T('lib.done.hint') : T('lib.done.noAudio')));
  return box;
}

function libNums(o) {
  var grid = histEl('div', 'hNums');
  var h = o.total.sec / 3600;
  [[langNum(o.total.tracks), T('hist.kind.track')], [langNum(o.total.albums), T('hist.kind.album')], [langNum(o.total.artists), T('hist.kind.artist')],
   [h >= 48 ? T('lib.days', {n: Math.round(h / 24), k: langNum(Math.round(h / 24))}) : T('hist.hours', {n: Math.round(h)}), T('lib.time')]].forEach(function(n){
    var c = histEl('div', 'hNum');
    c.appendChild(histEl('div', 'hBig', n[0]));
    c.appendChild(histEl('div', 'hSmall', n[1]));
    grid.appendChild(c);
  });
  return grid;
}

/* chips of the chosen filter; ✕ takes one away (the page is replaced, back still leads to where you came from) */
function libChips(f) {
  var row = histEl('div', 'mxChips libFilter');
  Object.keys(f).forEach(function(d){
    [].concat(f[d]).forEach(function(v){
      var c = histEl('div', 'mxChip on libChip', libValueName(d, v) + ' \u2715');
      c.title = T('lib.remove');
      c.addEventListener('click', function(){
        browseStack[browseStack.length - 1] = {kind: 'libstat', f: libWithout(f, d, v)};
        browseRender();
      });
      row.appendChild(c);
    });
  });
  return row;
}

/* dice row of the view: a tap anywhere on it plays a random mix of its tracks (the dice in the circle rolls) */
function libMixRow(f, n) {
  var row = playRow(T('lib.mix'), T('lib.mixSub', {n: n, k: langNum(n)}), function(){
    circle.classList.remove('roll'); void circle.offsetWidth; circle.classList.add('roll');
    randomMixPlay({lib: f});
  }, []);
  var circle = row.querySelector('.playCircle');
  row.classList.add('libMix');
  row.title = T('disc.mix');
  circle.innerHTML = DICE_SVG;
  return row;
}

/* links to the lists behind the view */
function libListLinks(f, o) {
  var box = histEl('div', 'libLinks');
  [['albums', T('lib.openAlbums', {n: o.total.albums, k: langNum(o.total.albums)})], ['tracks', T('lib.openTracks', {n: o.total.tracks, k: langNum(o.total.tracks)})]].forEach(function(x){
    var b = histEl('div', 'mxChip libLink', x[1]);
    b.addEventListener('click', function(){ openBrowse({kind: 'libstat', f: f, list: true, tab: x[0]}); });
    box.appendChild(b);
  });
  return box;
}

/* the overview of filter f into box; alive(): the page is still the same */
function libOverview(box, f, alive) {
  tagGetJson(libQuery(f)).then(function(o){
    if (!alive()) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    var top = !Object.keys(f).length;
    if (!top) box.appendChild(libChips(f));
    if (!o || !o.ok) { box.appendChild(browseNote(o && o.building ? T('disc.building') : T('genre.offline'))); return; }
    if (!o.total.tracks) { box.appendChild(browseNote(T('lib.empty'))); return; }
    box.appendChild(libMixRow(f, o.total.tracks));
    if (!top) box.appendChild(libListLinks(f, o));
    box.appendChild(libNums(o));
    if (top) box.appendChild(browseNote(T('lib.hint'), 'sHint libHint'));
    var dm = o.dims;
    function h(title, d, byAlbum) { if (dm[d] && dm[d].length) box.appendChild(libHBars(title, d, dm[d], f, byAlbum)); }
    function v(title, d, byAlbum, short) { if (dm[d] && dm[d].length > 1) box.appendChild(libVBars(title, d, dm[d], f, byAlbum, short)); }
    h(T('lib.chart.ge'), 'ge', true);
    if (f.dec) v(T('lib.chart.yr'), 'yr', true, function(y){ return String(y).slice(2); });
    else v(T('lib.chart.dec'), 'dec', true, function(d){ return String(d).slice(2) + '\u2019'; });
    h(T('lib.chart.st'), 'st', false);
    h(T('lib.chart.ar'), 'ar', false);
    h(T('lib.chart.mood'), 'mood', false);
    v(T('lib.chart.en'), 'en', false, String);
    v(T('lib.chart.bpm'), 'bpm', false, function(b){ return b < 60 ? '<60' : b >= 180 ? '180+' : String(b); });
    h(T('lib.chart.key'), 'key', false);
    h(T('lib.chart.voice'), 'voice', false);
    h(T('lib.chart.lang'), 'lang', false);
    h(T('lib.chart.inst'), 'inst', false);
    h(T('lib.chart.theme'), 'theme', false);
    h(T('lib.chart.snd'), 'snd', false);
    h(T('lib.chart.q'), 'q', true);
    h(T('lib.chart.fmt'), 'fmt', true);
    box.appendChild(libDone(o));
  }).catch(function(){
    if (!alive()) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    box.appendChild(browseNote(T('genre.offline')));
  });
}

/* tab "Library" in the history overlay: the whole library */
function histLibrary(seq) {
  libOverview(histBody, {}, function(){ return seq === histSeq && histTab === 'lib'; });
}

/* browse page: overview of the filter, or (e.list) its albums and tracks in two tabs */
function browseLibStat(e, seq) {
  function alive() { return seq === browseSeq; }
  if (!e.list) return libOverview(browseBody, e.f || {}, alive);
  Promise.all([tagGetJson(libQuery(e.f, 'albums')), tagGetJson(libQuery(e.f, 'tracks'))]).then(function(rs){
    if (!alive()) return;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    var al = rs[0] || {}, tr = rs[1] || {};
    if (!al.ok || !tr.ok) { browseBody.appendChild(browseNote(al.building || tr.building ? T('disc.building') : T('genre.offline'))); return; }
    if (!tr.total) { browseBody.appendChild(browseNote(T('lib.empty'))); return; }
    var tracks = tr.tracks, albums = al.albums, track = libIsTrackFilter(e.f);
    /* album filter: whole albums; track filter: only the matching tracks */
    var play = playRow(T('browse.playAll'), track ? T('lib.mixSub', {n: tr.total, k: langNum(tr.total)}) : T('browse.albumCount', {n: al.total}), function(){
      if (track) tracksPlay(tracks);
      else playItems(albums.map(function(a){ return {uri: 'music-library/' + a.dir, service: 'mpd', type: 'folder', title: a.al, artist: a.ar}; }));
    }, [randomMixButton({lib: e.f})]);
    browseBody.appendChild(play);
    var panes = browseTabs(e, [['albums', T('lib.tab.albums', {n: al.total, k: langNum(al.total)})], ['tracks', T('lib.tab.tracks', {n: tr.total, k: langNum(tr.total)})]]);
    genreAlbumPage(albums, panes.albums, true);
    if (track) [].forEach.call(panes.albums.querySelectorAll('.sRow'), function(row, i){   /* how many tracks of the album match */
      var a = albums[i];
      if (a && a.of && a.nm < a.of) row.querySelector('.sMeta').appendChild(histEl('div', 'mxWhy', T('lib.albumShare', {n: a.nm, of: a.of})));
    });
    if (al.total > albums.length) panes.albums.appendChild(browseNote(T('lib.cut', {n: langNum(albums.length), all: langNum(al.total)})));
    var rows = [];
    tracks.forEach(function(x){
      var row = histEl('div', 'sRow mxRow');
      row.appendChild(histImg(histAlbumArt(x.ar, x.al, x.f.replace(/\/[^\/]*$/, ''))));
      var meta = histEl('div', 'sMeta');
      meta.appendChild(histEl('div', 'sTitle', x.ti));
      meta.appendChild(histEl('div', 'sSub', x.ar + (x.al ? ' · ' + x.al : '')));
      row.appendChild(meta);
      tracksRowTools(row, x, tracks, tracksRemoved(play, tracks));
      panes.tracks.appendChild(row);
      rows.push(row);
    });
    if (tr.total > tracks.length) panes.tracks.appendChild(browseNote(T('lib.cut', {n: langNum(tracks.length), all: langNum(tr.total)})));
    tracksRateRows(tracks.slice(), rows, alive);
  }).catch(function(){
    if (!alive()) return;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    browseBody.appendChild(browseNote(T('genre.offline')));
  });
}
