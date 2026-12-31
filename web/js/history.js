/* History and statistics: recently played, most played, statistics and Last.fm (tag service GET /plays, /lastfm).
   Classic script, shared global scope; loaded after tagedit.js and browse.js. */
var overlayHistory = document.getElementById('overlayHistory');
var histBody       = document.getElementById('histBody');
var histTab        = 'recent';
var histKind       = 'track';
var histRange      = 'd30';
var histSeq        = 0;          /* discards answers to outdated requests */
var histTimer      = null;
/* short names in the language, without abbreviation dot ("Mo." -> "Mo") */
var HIST_DAYS      = langWeekdays('short').map(function(x){ return x.replace(/\.$/, ''); });
var HIST_MONTHS    = langMonths('short').map(function(x){ return x.replace(/\.$/, ''); });
var HIST_RANGES    = [['d30', T('hist.range.d30')], ['m12', T('hist.range.m12')], ['all', T('hist.range.all')]];
var HIST_KINDS     = [['track', T('hist.kind.track')], ['album', T('hist.kind.album')], ['artist', T('hist.kind.artist')], ['genre', T('hist.kind.genre')]];

function histClear() { while (histBody.firstChild) histBody.removeChild(histBody.firstChild); }
function histEl(tag, cls, text) {
  var el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function histTwo(n) { return (n < 10 ? '0' : '') + n; }
function histDay(t) {
  var d = new Date(t * 1000), today = new Date();
  today.setHours(0, 0, 0, 0);
  var diff = Math.round((today.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (diff === 0) return T('hist.today');
  if (diff === 1) return T('hist.yesterday');
  return T('hist.dayDate', {day: HIST_DAYS[(d.getDay() + 6) % 7], date: langDate(d)});
}
/* like histDay, but "today"/"yesterday" lowercase (mid-sentence) */
function histDayLower(t) {
  var s = histDay(t);
  return s === T('hist.today') || s === T('hist.yesterday') ? s.toLowerCase() : s;
}
function histTz() {
  var y = new Date().getFullYear();
  return '&tzw=' + (-new Date(y, 0, 1).getTimezoneOffset()) + '&tzs=' + (-new Date(y, 6, 1).getTimezoneOffset());
}

function openHistory() {
  closeAllOverlays();
  overlayHistory.classList.add('on');
  histShow(histTab);
}

function histShow(tab) {
  histTab = tab;
  clearTimeout(histTimer);
  document.querySelectorAll('#histTabBar .qTab').forEach(function(t){ t.className = 'qTab' + (t.dataset.tab === tab ? ' on' : ''); });
  histBody.scrollTop = 0;
  histClear();
  histBody.appendChild(browseNote(T('hist.loading')));
  var seq = ++histSeq;
  if (tab === 'recent') histRecent(seq);
  else if (tab === 'top') histTop(seq);
  else if (tab === 'year') histYear(seq);
  else if (tab === 'lib') histLibrary(seq);             /* libview.js */
  else histStats(seq);
}

function histFail(seq) {
  if (seq !== histSeq) return;
  histClear();
  histBody.appendChild(browseNote(T('hist.offlinePort', {port: (window.APP_CONFIG && window.APP_CONFIG.TAGS_PORT) || 8766})));
}

/* choice buttons (period, kind) */
function histChips(list, cur, onPick) {
  var row = histEl('div', 'hChips');
  list.forEach(function(it){
    var b = histEl('button', 'hChip' + (it[0] === cur ? ' on' : ''), it[1]);
    b.addEventListener('click', function(){ onPick(it[0]); });
    row.appendChild(b);
  });
  return row;
}

/* ---------- Images (Volumio's /albumart with cache; local from the folder, otherwise once online) ---------- */

/* uri or folder relative to /mnt ("USB/…"); '' for TIDAL and co. */
function histRel(u) {
  if (!u || /^([a-z]+:\/\/|(tidal|qobuz|hra|highresaudio|hi_res_audio)[\/:]|spotify:)/i.test(u)) return '';
  return u.replace(/^\/+/, '').replace(/^music-library\//, '').replace(/^mnt\//, '');
}
function histAlbumArt(artist, album, dir) {
  if (!dir && album && artist === 'Verschiedene' && typeof TAGS !== 'undefined' && TAGS)   /* compilation outside the library */
    return TAGS + '/albumcover?album=' + encodeURIComponent(album);
  var web = artist && album && artist !== 'Verschiedene' ? 'web=' + encodeURIComponent(artist) + '/' + encodeURIComponent(album) + '/extralarge' : '';
  var path = dir ? 'path=' + encodeURIComponent('/mnt/' + dir) : '';
  return web || path ? '/albumart?' + [web, path].filter(Boolean).join('&') : '';
}
/* artist photo from the tag service (Deezer); if there is none, Volumio's artist icon */
function histArtistArt(artist) { return (typeof artistImgUrl === 'function' ? artistImgUrl(artist) : TAGS + '/artistimage?name=' + encodeURIComponent(artist)); }
function histArtistFallback(img, artist) {
  img.addEventListener('error', function once(){
    img.removeEventListener('error', once);
    img.src = artUrl('/albumart?web=' + encodeURIComponent(artist) + '/large&icon=users');
  });
}
function histImg(src, round) {
  var img = histEl('img', 'sCover' + (round ? ' hRound' : ''));
  img.loading = 'lazy';
  img.decoding = 'async';
  if (!round) histCoverFallback(img, src);
  if (src) img.src = artUrl(src);
  else if (!round) img.src = HIST_NO_COVER;
  return img;
}
/* Albums that are not in the library (or only under another name), e.g. from an imported listening history: if neither the
   folder nor Volumio's web search has a cover, the tag service searches online (iTunes, Deezer; GET /albumcover), and if
   that finds nothing either, a plain record in place of an empty space */
var HIST_NO_COVER = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#8888" fill-opacity=".22"/>' +
  '<circle cx="50" cy="50" r="34" fill="#8888" fill-opacity=".5"/><circle cx="50" cy="50" r="24" fill="none" stroke="#fff" stroke-opacity=".18"/>' +
  '<circle cx="50" cy="50" r="10" fill="#fff" fill-opacity=".35"/><circle cx="50" cy="50" r="2.5" fill="#8888"/></svg>');
function histWebOf(src) {                     /* "/albumart?web=<artist>/<album>/extralarge" -> {ar, al} or null */
  var m = /[?&]web=([^&]*)/.exec(src || ''), p = m ? m[1].split('/') : [];
  if (p.length < 2) return null;
  try { return {ar: decodeURIComponent(p[0]), al: decodeURIComponent(p[1])}; } catch (e) { return null; }
}
function histCoverFallback(img, src) {
  var web = histWebOf(src), online = !!web && typeof TAGS !== 'undefined' && !!TAGS;
  img.addEventListener('error', function fail(){
    if (online) {
      online = false;
      img.src = TAGS + '/albumcover?artist=' + encodeURIComponent(web.ar) + '&album=' + encodeURIComponent(web.al);
      return;
    }
    img.removeEventListener('error', fail);
    img.src = HIST_NO_COVER;
  });
}
function histTrackArt(e) {
  var rel = histRel(e.u);
  return histAlbumArt(e.ar, e.al, rel ? rel.replace(/\/[^\/]*$/, '') : '');
}

/* ---------- Playing and opening ---------- */

function histPlayUri(uri, service, e) {
  playItems([{uri: uri, service: service, type: 'song', title: e.ti, artist: e.ar, album: e.al || ''}]);
}

function histPlay(e) {
  if (e.u) return histPlayUri(e.u, e.s && e.s !== 'lastfm' && e.s !== 'listenbrainz' ? e.s : 'mpd', e);
  tagGetJson('/plays/resolve?artist=' + encodeURIComponent(e.ar) + '&title=' + encodeURIComponent(e.ti)).then(function(r){
    if (r && r.file) histPlayUri('music-library/' + r.file, 'mpd', e);
    else showToast(T('hist.notInLibrary', {title: e.ti}));
  }).catch(function(){ showToast(T('hist.offline')); });
}

function histRow(title, sub, right, onClick, img) {
  var row = histEl('div', 'sRow hRow');
  if (img) row.appendChild(img);
  var meta = histEl('div', 'sMeta');
  meta.appendChild(histEl('div', 'sTitle', title));
  if (sub) meta.appendChild(histEl('div', 'sSub', sub));
  row.appendChild(meta);
  if (right) row.appendChild(histEl('div', 'hRight', right));
  row.addEventListener('click', onClick);
  return row;
}

/* ---------- Recently played ---------- */

function histRecent(seq) {
  var lastDay = '', before = 0;
  function more(btn) {
    tagGetJson('/plays?view=recent&limit=100' + (before ? '&before=' + before : '')).then(function(r){
      if (seq !== histSeq) return;
      if (!btn) histClear();
      else btn.parentNode.removeChild(btn);
      var items = (r && r.items) || [];
      if (!before && !items.length) {
        histBody.appendChild(browseNote(r && r.recording === false
          ? T('hist.recent.off')
          : T('hist.recent.empty')));
        return;
      }
      items.forEach(function(e){
        var day = histDay(e.t);
        if (day !== lastDay) { histBody.appendChild(browseHeading(day)); lastDay = day; }
        var d = new Date(e.t * 1000);
        var hr = histRow(e.ti, e.ar + (e.al ? ' · ' + e.al : ''), histTwo(d.getHours()) + ':' + histTwo(d.getMinutes()),
                         function(){ histPlay(e); }, histImg(histTrackArt(e)));
        var pen = e.u ? tagTrackButton({uri: e.u, service: e.s && e.s !== 'lastfm' && e.s !== 'listenbrainz' ? e.s : 'mpd', title: e.ti}) : null;   /* local file: tags */
        if (pen) hr.appendChild(pen);
        histBody.appendChild(hr);
        before = e.t;
      });
      if (items.length >= 100) {
        var b = histEl('div', 'ckMore', T('hist.recent.older'));
        b.addEventListener('click', function(){ b.textContent = T('hist.loading'); more(b); });
        histBody.appendChild(b);
      }
    }).catch(function(){ histFail(seq); });
  }
  more(null);
}

/* ---------- Most played ---------- */

/* a row with rank, image and count; kind track|album|artist|genre (image: the genre's most played album) */
/* compilations: the tag service internally calls the artist 'Verschiedene'; displayed in the selected language */
function histArtistName(ar) { return ar === 'Verschiedene' ? T('hist.various') : ar; }

/* listening time in whole minutes (year in review: albums, artists, genres) */
function histMinutes(sec) { return T('hist.minutes', {n: histNum(Math.max(1, Math.round((sec || 0) / 60)))}); }

/* byTime: the right column shows the listening time instead of the plays */
function histTopRow(kind, it, i, byTime) {
  var right = byTime && it.s != null ? histMinutes(it.s) : it.n + '×';
  if (kind === 'genre') {
    var grow = histRow(it.g, '', right, function(){ genreFromAnywhere(it.g); }, histImg(histAlbumArt(it.ar || '', it.al || '', it.u || '')));
    grow.insertBefore(histEl('div', 'hRank', String(i + 1)), grow.firstChild);
    return grow;
  }
  var title = kind === 'artist' ? it.ar : it.ti;
  var sub = kind === 'artist' ? '' : (kind === 'track' && it.al ? it.ar + ' · ' + it.al : histArtistName(it.ar));
  var art = kind === 'artist' ? histArtistArt(it.ar)
          : kind === 'album' ? histAlbumArt(it.ar, it.ti, it.u || '')
          : histTrackArt(it);
  var row = histRow(title, sub, right, function(){
    if (kind === 'track') return histPlay({ti: it.ti, ar: it.ar, al: it.al, u: it.u});
    if (kind === 'artist') return openBrowse({kind: 'artist', artist: it.ar});
    /* streamed album (TIDAL and co.): looked up at the service, not in the own collection */
    var svc = !it.u && it.su && typeof streamOf === 'function' ? streamOf({service: it.ss, uri: it.su}) : null;
    openBrowse({kind: 'album', artist: it.ar === 'Verschiedene' ? '' : it.ar, album: it.ti, uri: it.u ? 'music-library/' + it.u : undefined,
                stream: svc ? svc.id : undefined, albumart: art});
  }, histImg(art, kind === 'artist'));
  if (kind === 'artist') histArtistFallback(row.querySelector('img'), it.ar);
  row.insertBefore(histEl('div', 'hRank', String(i + 1)), row.firstChild);
  return row;
}

function histTop(seq) {
  tagGetJson('/plays?view=top&limit=100&kind=' + histKind + '&range=' + histRange).then(function(r){
    if (seq !== histSeq) return;
    histClear();
    histBody.appendChild(histChips(HIST_KINDS, histKind, function(k){ histKind = k; histShow('top'); }));
    histBody.appendChild(histChips(HIST_RANGES, histRange, function(k){ histRange = k; histShow('top'); }));
    var items = (r && r.items) || [];
    if (!items.length) { histBody.appendChild(browseNote(r && r.building ? T('disc.building') : T('hist.top.empty'))); return; }
    items.forEach(function(it, i){ histBody.appendChild(histTopRow(histKind, it, i, histKind !== 'track')); });   /* minutes except for tracks */
  }).catch(function(){ histFail(seq); });
}

/* ---------- Statistics ---------- */

function histNum(n) { return langNum(n); }

/* bars: tap (or mouse pointer) shows the value in the heading; details[i] is the detailed label */
/* opts.onSel(i or -1): a tap selects a bar (year in review: month), opts.sel is preselected */
function histBars(title, values, labels, every, details, opts) {
  opts = opts || {};
  var box = histEl('div', 'hChart');
  var head = browseHeading(title);
  var info = histEl('span', 'hPick');
  head.appendChild(info);
  box.appendChild(head);
  var max = Math.max.apply(null, values.concat([1]));
  var bars = histEl('div', 'hBars'), lab = histEl('div', 'hLabels'), picked = null;
  function pick(b, i) {
    if (picked) picked.classList.remove('on');
    if (picked === b) { picked = null; info.textContent = ''; return; }
    picked = b; b.classList.add('on');
    info.textContent = (details || labels)[i] + ': ' + histNum(values[i]);
  }
  values.forEach(function(v, i){
    var b = histEl('div', 'hBar');
    var fill = histEl('div', 'hFill');
    fill.style.height = Math.round(v / max * 100) + '%';
    b.appendChild(fill);
    if (i === opts.sel) b.classList.add('sel');
    b.addEventListener('click', function(){ if (opts.onSel) opts.onSel(i === opts.sel ? -1 : i); else pick(b, i); });
    b.addEventListener('pointerenter', function(e){ if (e.pointerType === 'mouse' && picked !== b) pick(b, i); });   /* touch: tap only */
    bars.appendChild(b);
    lab.appendChild(histEl('div', 'hLabel', i % every === 0 ? labels[i] : ''));
  });
  bars.addEventListener('pointerleave', function(e){ if (e.pointerType === 'mouse' && picked) pick(picked, 0); });
  if (opts.onSel) bars.classList.add('hSelect');
  if (opts.onSel && opts.sel >= 0) bars.classList.add('hHasSel');
  if (opts.sel >= 0) info.textContent = (details || labels)[opts.sel] + ': ' + histNum(values[opts.sel]);
  box.appendChild(bars); box.appendChild(lab);
  return box;
}

/* genres as horizontal bars (plays); a tap opens the genre page (genre.js) */
function histGenreBars(title, list) {
  var box = histEl('div', 'hChart');
  box.appendChild(browseHeading(title));
  var max = Math.max.apply(null, list.map(function(g){ return g.n; }).concat([1]));
  list.forEach(function(g){
    var row = histEl('div', 'hgRow');
    row.appendChild(histEl('div', 'hgName', g.g));
    var bar = histEl('div', 'hgBar'), fill = histEl('div', 'hFill');
    fill.style.width = Math.round(g.n / max * 100) + '%';
    bar.appendChild(fill);
    row.appendChild(bar);
    row.appendChild(histEl('div', 'hgN', histNum(g.n)));
    if (typeof genreFromAnywhere === 'function') row.addEventListener('click', function(){ genreFromAnywhere(g.g); });
    box.appendChild(row);
  });
  return box;
}

function histStats(seq) {
  Promise.all([
    tagGetJson('/plays?view=stats&range=' + histRange + histTz()),
    tagGetJson('/lastfm').catch(function(){ return null; })
  ]).then(function(rs){
    if (seq !== histSeq) return;
    histClear();
    var s = rs[0] && rs[0].stats;
    histBody.appendChild(histChips(HIST_RANGES, histRange, function(k){ histRange = k; histShow('stats'); }));
    if (s) {
      var hours = Math.round(s.seconds / 3600);
      var grid = histEl('div', 'hNums');
      [[histNum(s.plays), T('hist.stat.plays')], [T('hist.hours', {n: hours}), s.estimated ? T('hist.stat.timeApprox') : T('hist.stat.time')],
       [histNum(s.tracks), T('hist.kind.track')], [histNum(s.artists), T('hist.kind.artist')], [histNum(s.albums), T('hist.kind.album')]].forEach(function(n){
        var c = histEl('div', 'hNum');
        c.appendChild(histEl('div', 'hBig', n[0]));
        c.appendChild(histEl('div', 'hSmall', n[1]));
        grid.appendChild(c);
      });
      histBody.appendChild(grid);
      if (s.plays) histBody.appendChild(histStatsSummary(s, histRange));
      if (s.plays) {
        var labels = s.buckets.map(function(b){
          var p = b.k.split('-');
          return s.unit === 'day' ? String(parseInt(p[2], 10)) : s.unit === 'month' ? HIST_MONTHS[parseInt(p[1], 10) - 1] : p[0];
        });
        var every = s.unit === 'day' ? 5 : s.unit === 'month' ? 2 : Math.max(1, Math.ceil(labels.length / 8));
        var details = s.buckets.map(function(b){
          var p = b.k.split('-');
          if (s.unit === 'day') {
            var d = new Date(+p[0], +p[1] - 1, +p[2]);
            return T('hist.dayDate', {day: HIST_DAYS[(d.getDay() + 6) % 7], date: langDate(d, {day: 'numeric', month: 'numeric'})});
          }
          return s.unit === 'month' ? HIST_MONTHS[+p[1] - 1] + ' ' + p[0] : p[0];
        });
        histBody.appendChild(histBars(s.unit === 'day' ? T('hist.chart.perDay') : s.unit === 'month' ? T('hist.chart.perMonth') : T('hist.chart.perYear'),
          s.buckets.map(function(b){ return b.n; }), labels, every, details));
        histBody.appendChild(histBars(T('hist.chart.hour'), s.hours, s.hours.map(function(v, i){ return String(i); }), 6,
          s.hours.map(function(v, i){ return T('hist.hourRange', {from: i, to: i + 1}); })));
        histBody.appendChild(histBars(T('hist.chart.weekday'), s.weekdays, HIST_DAYS, 1, langWeekdays('long')));
        if (s.genres && s.genres.length) histBody.appendChild(histGenreBars(T('hist.chart.genres'), s.genres));
      }
      if (s.first) histBody.appendChild(browseNote(T('hist.since', {day: histDayLower(s.first)})));
    }
    histBody.appendChild(histLastfm(rs[1] && rs[1].lastfm, seq));
    if (rs[1] && rs[1].listenbrainz) histBody.appendChild(histListenbrainz(rs[1].listenbrainz, seq));
  }).catch(function(){ histFail(seq); });
}

/* ---------- Text summary (built from fixed sentences, no AI) ---------- */

/* listening time as words: minutes below two hours, else hours */
function histSumTime(sec) {
  var m = Math.max(1, Math.round((sec || 0) / 60));
  if (m < 120) return T('hist.sum.minutes', {n: m, v: histNum(m)});
  var h = Math.round(m / 60);
  return T('hist.sum.hours', {n: h, v: histNum(h)});
}
function histSumList(names) {
  try { if (typeof Intl !== 'undefined' && Intl.ListFormat) return new Intl.ListFormat(LANG_LOCALE, {type: 'conjunction'}).format(names); } catch (e) {}
  return names.join(', ');
}
/* change in percent as a sentence; same: current year compared up to the same day */
function histSumDelta(now, before, prev, same) {
  if (!before) return '';
  var p = Math.round((now - before) / before * 100);
  if (Math.abs(p) < 3) return T('hist.sum.equal', {prev: prev});
  return T((p > 0 ? 'hist.sum.more' : 'hist.sum.less') + (same ? 'Same' : ''), {pct: T('hist.percent', {n: histNum(Math.abs(p))}), prev: prev});
}
function histSumAlbum(a) {
  return a.ar === 'Verschiedene' ? T('hist.sum.albumVarious', {album: a.ti, time: histSumTime(a.s)})
                                 : T('hist.sum.album', {album: a.ti, artist: a.ar, time: histSumTime(a.s)});
}
/* time of day with the most plays: morning 5-11, midday 11-14, afternoon 14-18, evening 18-22, night 22-5 */
function histSumPart(hours) {
  var parts = {morning: 0, midday: 0, afternoon: 0, evening: 0, night: 0};
  hours.forEach(function(n, h){
    parts[h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 14 ? 'midday' : h >= 14 && h < 18 ? 'afternoon' : h >= 18 && h < 22 ? 'evening' : 'night'] += n;
  });
  var best = 'evening';
  Object.keys(parts).forEach(function(k){ if (parts[k] > parts[best]) best = k; });
  return T('hist.sum.part.' + best);
}
function histSumBox(lines) {
  lines = lines.filter(Boolean);
  var box = histEl('div', 'hSummary');
  box.appendChild(histEl('div', 'hSumHead', T('hist.sum.title')));
  box.appendChild(histEl('p', 'hSumText', lines.join(' ')));
  return box;
}

/* statistics: time, average per day, variety, favourite time and day, top artist, album, genre */
function histStatsSummary(s, range) {
  var days = range === 'd30' ? 30 : range === 'm12' ? 365
           : Math.max(1, Math.ceil((Date.now() / 1000 - (s.first || Date.now() / 1000)) / 86400));
  var lines = [T('hist.sum.stats', {range: T('hist.sum.range.' + range), time: histSumTime(s.seconds), perDay: histSumTime(s.seconds / days)})];
  if (s.tracks > 1 && s.artists > 1) lines.push(T('hist.sum.variety', {tracks: histNum(s.tracks), artists: histNum(s.artists)}));
  var wd = s.weekdays.indexOf(Math.max.apply(null, s.weekdays));
  lines.push(T('hist.sum.when', {part: histSumPart(s.hours), day: langWeekdays('long')[wd]}));
  if (s.topArtist) lines.push(T('hist.sum.artist', {artist: s.topArtist.ar, time: histSumTime(s.topArtist.s)}));
  if (s.topAlbum) lines.push(histSumAlbum(s.topAlbum));
  if (s.genres && s.genres.length) lines.push(s.genres[1] ? T('hist.sum.genres', {genre: s.genres[0].g, second: s.genres[1].g}) : T('hist.sum.genre', {genre: s.genres[0].g}));
  return histSumBox(lines);
}

/* year in review (whole year): time and change, top artist, album, track, genre, new discoveries */
function histYearSummary(y) {
  var lines = [T(y.partial ? 'hist.sum.yearSoFar' : 'hist.sum.year', {year: y.year, time: histSumTime(y.seconds)}),
               histSumDelta(y.seconds, y.prev.seconds, y.year - 1, y.partial)];
  if (y.artists_top[0]) lines.push(T('hist.sum.artist', {artist: y.artists_top[0].ar, time: histSumTime(y.artists_top[0].s)}));
  if (y.albums_top[0]) lines.push(histSumAlbum(y.albums_top[0]));
  var tr = y.tracks_top[0];
  if (tr && tr.n > 1) lines.push(T('hist.sum.track', {title: tr.ti, artist: tr.ar, n: tr.n}));
  var g = y.genres_top;
  if (g.length) lines.push(g[1] ? T('hist.sum.genres', {genre: g[0].g, second: g[1].g}) : T('hist.sum.genre', {genre: g[0].g}));
  if (y.hasBefore && y.newArtists.length) lines.push(T('hist.sum.new', {names: histSumList(y.newArtists.slice(0, 3).map(function(a){ return a.ar; }))}));
  return histSumBox(lines);
}

/* ---------- Year in review ---------- */

var histYearSel = 0;            /* 0: newest year */
var histYearOpen = {};
var histYearMonth = -1;         /* selected month (0-11) for the rankings, -1: whole year */          /* expanded sections in the year in review */
var HIST_MONTHS_FULL = langMonths('long');

/* change from the previous year in percent, '' without a previous year */
function histDelta(now, before) {
  if (!before) return '';
  var p = Math.round((now - before) / before * 100);
  return (p > 0 ? '+' : p < 0 ? '−' : '±') + T('hist.percent', {n: Math.abs(p)});
}

function histYear(seq) {
  tagGetJson('/plays?view=year' + (histYearSel ? '&y=' + histYearSel : '') + (histYearMonth >= 0 ? '&m=' + (histYearMonth + 1) : '') + histTz()).then(function(r){
    if (seq !== histSeq) return;
    var keep = histBody.scrollTop;                       /* month selected: stay in place */
    histClear();
    var y = r && r.review, years = (r && r.years) || [];
    if (!y || !years.length) { histBody.appendChild(browseNote(T('hist.year.empty'))); return; }
    if (years.length > 1) histBody.appendChild(histChips(years.map(function(v){ return [v, String(v)]; }), y.year, function(v){ histYearSel = v; histYearMonth = -1; histShow('year'); }));
    if (!y.plays) { histBody.appendChild(browseNote(T('hist.year.nothing', {year: y.year}))); return; }
    var hp = Math.round(y.prev.seconds / 3600), hours = Math.round(y.seconds / 3600);
    var grid = histEl('div', 'hNums');
    [[histNum(y.plays), T('hist.stat.plays'), histDelta(y.plays, y.prev.plays)],
     [T('hist.hours', {n: hours}), y.estimated ? T('hist.stat.timeApprox') : T('hist.stat.time'), histDelta(hours, hp)],
     [histNum(y.tracks), T('hist.kind.track'), histDelta(y.tracks, y.prev.tracks)],
     [histNum(y.artists), T('hist.kind.artist'), histDelta(y.artists, y.prev.artists)],
     [histNum(y.albums), T('hist.kind.album'), histDelta(y.albums, y.prev.albums)]].forEach(function(n){
      var c = histEl('div', 'hNum');
      c.appendChild(histEl('div', 'hBig', n[0]));
      c.appendChild(histEl('div', 'hSmall', n[1]));
      if (n[2]) c.appendChild(histEl('div', 'hDelta', T('hist.year.delta', {delta: n[2], year: y.year - 1})));
      grid.appendChild(c);
    });
    histBody.appendChild(grid);
    if (y.month === undefined || y.month < 0) histBody.appendChild(histYearSummary(y));    /* whole year only: the totals are for the year */
    if (y.partial && y.prev.plays) {
      var td = new Date();
      histBody.appendChild(browseNote(T('hist.year.compare', {year: y.year - 1, date: langDate(td, {day: 'numeric', month: 'long'})})));
    }
    var best = y.months.indexOf(Math.max.apply(null, y.months));
    var full = HIST_MONTHS_FULL;
    histBody.appendChild(histBars(T('hist.chart.perMonth'), y.months, langMonths('narrow'), 1,
      full.map(function(m){ return m + ' ' + y.year; }), {sel: histYearMonth, onSel: function(i){
        histYearMonth = i;
        histYear(++histSeq);
      }}));
    histBody.appendChild(browseNote(T('hist.year.best', {month: full[best], n: y.months[best]})));
    var inMonth = y.month >= 0 && y.month < 12, suffix = inMonth ? ' · ' + full[y.month] : '';
    if (inMonth) {
      var scope = histEl('div', 'hScope');
      scope.appendChild(histEl('span', '', T('hist.year.chartsFor', {month: full[y.month], year: y.year})));
      var whole = histEl('button', 'hChip', T('hist.year.whole'));
      whole.addEventListener('click', function(){ histYearMonth = -1; histYear(++histSeq); });
      scope.appendChild(whole);
      histBody.appendChild(scope);
    } else {
      histBody.appendChild(browseNote(T('hist.year.tapMonth')));
    }
    /* expandable sections (collapsed at first); the state is kept when changing years */
    function section(key, head, fill) {
      var h = browseHeading(head);
      h.classList.add('hFold');
      var body = histEl('div', 'hFoldBody');
      function paint() { var on = !!histYearOpen[key]; h.classList.toggle('open', on); body.style.display = on ? '' : 'none'; }
      h.addEventListener('click', function(){ histYearOpen[key] = !histYearOpen[key]; paint(); });
      fill(body);
      paint();
      histBody.appendChild(h); histBody.appendChild(body);
    }
    /* albums, artists, genres in minutes (36 plays of an album say little), the top tracks in plays */
    function list(key, head, kind, items, empty) {
      if (!items.length && !empty) return;
      section(key, head, function(body){
        if (!items.length) body.appendChild(browseNote(empty));
        items.forEach(function(it, i){ body.appendChild(histTopRow(kind, it, i, kind !== 'track')); });
      });
    }
    list('tracks', T('hist.year.topTracks') + suffix, 'track', y.tracks_top);
    list('albums', T('hist.year.topAlbums') + suffix, 'album', y.albums_top);
    list('artists', T('hist.year.topArtists') + suffix, 'artist', y.artists_top);
    section('genres', T('hist.year.topGenres') + suffix, function(body){
      if (!y.genres_top.length) { body.appendChild(browseNote(T('hist.year.noGenres'))); return; }
      y.genres_top.forEach(function(g, i){
        var row = histRow(g.g, '', g.s != null ? histMinutes(g.s) : histNum(g.n) + '×', function(){ if (typeof genreFromAnywhere === 'function') genreFromAnywhere(g.g); });
        row.classList.add('hNoImg');
        row.insertBefore(histEl('div', 'hRank', String(i + 1)), row.firstChild);
        body.appendChild(row);
      });
    });
    if (y.hasBefore) list('new', T('hist.year.newArtists') + suffix, 'artist', y.newArtists, inMonth ? T('hist.year.noNewMonth') : T('hist.year.noNewYear'));
    if (inMonth && !y.tracks_top.length) histBody.appendChild(browseNote(T('hist.year.nothingMonth')));
    histBody.scrollTop = keep;
  }).catch(function(){ histFail(seq); });
}

/* ---------- Last.fm ---------- */

function histLastfmBtn(text, fn) {
  var b = histEl('button', 'ckBtn', text);
  b.addEventListener('click', function(){ b.disabled = true; fn(b); });
  return b;
}

function histLastfmAction(action) {
  return tagPost('/lastfm', {action: action}).then(function(r){
    if (r && !r.ok) showToast(r.error || T('hist.lastfm.error'));
    return r;
  }).catch(function(){ showToast(T('hist.offline')); });
}

function histLastfm(st, seq) {
  var box = histEl('div', 'hLastfm');
  box.appendChild(browseHeading('LAST.FM'));
  var info = histEl('div', 'ckInfo'), btns = histEl('div', 'hBtns');
  box.appendChild(info); box.appendChild(btns);
  if (!st) { info.textContent = T('hist.offlineDot'); return box; }
  if (st.rejected) {                                      /* key refused (e.g. without Last.fm Pro): free sources step in */
    info.textContent = T('hist.lastfm.rejected') + (st.queue ? ' ' + T('hist.lastfm.queue', {n: st.queue, error: ''}) : '');
    return box;
  }
  if (!st.configured) {
    info.textContent = st.hasKey
      ? T('hist.lastfm.noSecret')
      : T('hist.lastfm.noKey');
    return box;
  }
  if (!st.connected) {
    info.textContent = st.user ? T('hist.lastfm.expired') : T('hist.lastfm.notConnected');
    btns.appendChild(histLastfmBtn(T('hist.lastfm.connect'), function(b){
      var win = window.open('about:blank', '_blank');          /* open right away, otherwise the browser blocks the window */
      if (win) win.opener = null;                             /* Last.fm page gets no access to the app */
      histLastfmAction('connect').then(function(r){
        b.disabled = false;
        if (!r || !r.ok) { if (win) win.close(); return; }
        if (win) win.location.href = r.url; else location.href = r.url;
        info.textContent = T('hist.lastfm.authorize');
        while (btns.firstChild) btns.removeChild(btns.firstChild);
        btns.appendChild(histLastfmBtn(T('hist.lastfm.done'), function(b2){
          histLastfmAction('finish').then(function(r2){ b2.disabled = false; if (r2 && r2.ok) histShow('stats'); });
        }));
      });
    }));
    return box;
  }
  var lines = [T('hist.lastfm.connected', {user: st.user})];
  if (st.queue) lines.push(T('hist.lastfm.queue', {n: st.queue, error: st.sendError ? ' (' + st.sendError + ')' : ''}));
  if (st.importing) lines.push(T('hist.lastfm.importing', {page: st.importing.page, pages: st.importing.pages || '?', added: histNum(st.importing.added)}));
  else if (st.importError) lines.push(T('hist.lastfm.importFailed', {error: st.importError}));
  else if (st.lastImport) lines.push(T('hist.lastfm.lastImport', {day: histDayLower(st.lastImport.at), added: histNum(st.lastImport.added)}));
  info.textContent = lines.join(' ');
  if (!st.importing) btns.appendChild(histLastfmBtn(st.lastImport ? T('hist.lastfm.sync') : T('hist.lastfm.import'), function(){
    histLastfmAction('import').then(function(){ histShow('stats'); });
  }));
  if (st.queue && !st.importing) btns.appendChild(histLastfmBtn(T('hist.lastfm.sendNow'), function(){
    histLastfmAction('send').then(function(){ setTimeout(function(){ histShow('stats'); }, 1500); });
  }));
  btns.appendChild(histLastfmBtn(T('hist.lastfm.disconnect'), function(){ histLastfmAction('disconnect').then(function(){ histShow('stats'); }); }));
  if (st.importing) histTimer = setTimeout(function(){ if (seq === histSeq && overlayHistory.classList.contains('on')) histShow('stats'); }, 3000);
  return box;
}

/* ---------- ListenBrainz (free scrobbling, token in the settings) ---------- */
var histLbChecked = false;                                /* an unchecked token is checked once */
function histListenbrainz(st, seq) {
  var box = histEl('div', 'hLastfm');
  box.appendChild(browseHeading('LISTENBRAINZ'));
  var info = histEl('div', 'ckInfo'), btns = histEl('div', 'hBtns');
  box.appendChild(info); box.appendChild(btns);
  if (!st.configured) { info.textContent = T('hist.lb.none'); return box; }
  if (st.valid === false) {                          /* refused: ask ListenBrainz again (a stale refusal must not stick) */
    info.textContent = T('hist.lb.invalid') + (st.queue ? ' ' + T('hist.lb.waiting', {n: st.queue}) : '');
    btns.appendChild(histLastfmBtn(T('hist.lb.recheck'), function(){
      info.textContent = T('hist.lb.checking');
      histLastfmAction('lbCheck').then(function(){ setTimeout(function(){ histShow('stats'); }, 1500); });
    }));
    return box;
  }
  if (st.valid === null) {
    info.textContent = T('hist.lb.checking');
    if (!histLbChecked) {
      histLbChecked = true;
      histLastfmAction('lbCheck').then(function(r){ if (seq === histSeq && r && r.ok && r.listenbrainz.valid !== null) histShow('stats'); });
    }
    return box;
  }
  var lines = [T('hist.lb.connected', {user: st.user})];
  if (st.queue) lines.push(T('hist.lastfm.queue', {n: st.queue, error: st.sendError ? ' (' + st.sendError + ')' : ''}));
  var imp = st.importing, last = st.lastImport;
  if (imp) lines.push(T('hist.lb.importing', {read: histNum(imp.read), total: imp.total ? histNum(imp.total) : '?', added: histNum(imp.added)}));
  else if (st.importError) lines.push(T('hist.lastfm.importFailed', {error: st.importError}));
  else if (last) lines.push(T('hist.lastfm.lastImport', {day: histDayLower(last.at), added: histNum(last.added)}));
  else lines.push(T('hist.lb.importHint'));
  info.textContent = lines.join(' ');
  if (!imp) btns.appendChild(histLastfmBtn(last ? T('hist.lb.sync') : T('hist.lb.import'), function(){
    histLastfmAction('lbImport').then(function(){ histShow('stats'); });
  }));
  if (st.queue && !imp) btns.appendChild(histLastfmBtn(T('hist.lastfm.sendNow'), function(){
    histLastfmAction('lbSend').then(function(){ setTimeout(function(){ histShow('stats'); }, 1500); });
  }));
  if (imp) { clearTimeout(histTimer); histTimer = setTimeout(function(){ if (seq === histSeq && overlayHistory.classList.contains('on')) histShow('stats'); }, 3000); }
  return box;
}

document.querySelectorAll('#histTabBar .qTab').forEach(function(t){
  t.addEventListener('click', function(){ histShow(t.dataset.tab); });
});
document.getElementById('closeHistory').addEventListener('click', function(){ clearTimeout(histTimer); navClose(); });
document.getElementById('historyBack').addEventListener('click', function(){ clearTimeout(histTimer); navBackOrMenu(); });
