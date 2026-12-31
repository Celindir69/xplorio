/* Artist and album from now playing: an artist's albums, an album's tracks
   Classic script, shared global scope; see xplorio.html for load order.
   Click on the artist: the artist's albums. Click on the album (or an album in the list): the album's tracks. */
var overlayBrowse = document.getElementById('overlayBrowse');
var browseTitle   = document.getElementById('browseTitle');
var browseBack    = document.getElementById('browseBack');
var browseBody    = document.getElementById('browseBody');
listIndexOn(browseBody);                                     /* # 0-9 A … Z beside lists whose rows carry data-az (records) */
var browseStack   = [];       /* history: {kind:'artist'|'album'|'genre'|'playlist', artist, album, uri, genre, sub} */
var browseOrigin  = null;     /* overlay the view was opened from (search, info): the back arrow leads there */
var browseSeq     = 0;        /* discards answers to outdated requests */

function browseItems(j) {
  var lists = (j && j.navigation && j.navigation.lists) || [];
  var out = [];
  lists.forEach(function(l){ (l.items || []).forEach(function(it){ out.push(it); }); });
  return out;
}

var STREAM_TIMEOUT_MS = 12000;    /* TIDAL/Qobuz sometimes stop answering (session timeout in Volumio) */

function browseGet(uri) {
  var p = player.browse(uri);
  var svc = streamOf(uri);
  if (!svc) return p;
  return withTimeout(p, STREAM_TIMEOUT_MS).catch(function(err){
    svc.downUntil = Date.now() + 60000;              /* after a timeout, leave the service alone for a while */
    throw err;
  });
}

function browsePlay(item) { playItems([item]); }

function browseNote(text, cls) {
  var d = document.createElement('div');
  d.className = cls || 'sHint';
  d.textContent = text;
  return d;
}

/* ---------- Streaming services: similar artists ---------- */
var STREAM_FALLBACK_MAX = 8;      /* look up at most this many Last.fm names one by one at the service */
var streamSimilarCache = {};

function streamArtistItems(svc, j) {
  return browseItems(j).filter(function(it){ return streamOf(it) === svc && streamIsArtist(it); });
}

/* search for an artist at a service; only a hit with exactly the same name counts */
function streamFindArtist(svc, name) {
  if (!svc.on || Date.now() < svc.downUntil) return Promise.resolve(null);
  return withTimeout(player.search(name), STREAM_TIMEOUT_MS).then(function(j){
    var hit = null;
    streamArtistItems(svc, j).forEach(function(it){
      if (!hit && (it.title || '').toLowerCase() === name.toLowerCase()) hit = it;
    });
    return hit;
  }).catch(function(){ svc.downUntil = Date.now() + 60000; return null; });
}

/* Returns [{title, uri, albumart}]. First the artist's own page at the service (if it contains similar artists),
   otherwise look up the Last.fm names that are not in the collection one by one. */
function loadStreamSimilar(svc, artist, localNames) {
  if (!svc.on) return Promise.resolve([]);
  var key = svc.id + '|' + artist;
  if (streamSimilarCache[key]) return Promise.resolve(streamSimilarCache[key]);
  function done(list) { if (list.length || Date.now() >= svc.downUntil) streamSimilarCache[key] = list; return list; }   /* do not cache an empty answer after a timeout */
  return streamFindArtist(svc, artist).then(function(self){
    var viaPage = self ? browseGet(self.uri).then(function(j){
      return streamArtistItems(svc, j).filter(function(it){ return it.uri !== self.uri; });
    }).catch(function(){ return []; }) : Promise.resolve([]);
    return viaPage.then(function(list){
      if (list.length) return list;
      var have = {};
      (localNames || []).forEach(function(n){ have[n.toLowerCase()] = true; });
      var names = (similarAllCache[artist] || []).filter(function(n){ return !have[n.toLowerCase()]; }).slice(0, STREAM_FALLBACK_MAX);
      var found = [];
      return names.reduce(function(chain, n){            /* one after another, spares the player */
        return chain.then(function(){
          return streamFindArtist(svc, n).then(function(it){ if (it) found.push(it); });
        });
      }, Promise.resolve()).then(function(){ return found; });
    });
  }).then(function(list){
    var seen = {};
    return done(list.filter(function(it){ if (seen[it.uri]) return false; seen[it.uri] = true; return true; })
      .map(function(it){ return {title:it.title, uri:it.uri, albumart:it.albumart}; }));
  }).catch(function(){ return []; });
}

function openBrowse(entry) {
  var ow = document.getElementById('overlayWelcome');
  var cur = document.querySelector('.overlay.on') || (ow && ow.classList.contains('on') ? ow : null);
  /* already in the view (e.g. mood, year, similar album under Discover): page further, back leads here */
  if (cur === overlayBrowse) { browseStack.push(entry); browseRender(); return; }
  function show() {
    closeAllOverlays();
    browseStack = [entry];
    overlayBrowse.classList.add('on');
    browseRender();
  }
  /* from a page of the gear menu (history, welcome, records …): a layer above it, back arrow and X lead back (ui.js) */
  if (cur && NAV_PAGES.indexOf(cur.id) >= 0) { browseOrigin = null; return navChild(show); }
  browseOrigin = cur || null;
  show();
}

/* keep: stay at the scroll position (list drawn anew after the tag editor, back to the previous page); the old
   content stays until the new one is there, so nothing jumps to the top in between */
var browseShown = null;                                  /* the entry on screen; leaving it, its position is kept (e.scroll) */
function browseRender(keep) {
  var e = browseStack[browseStack.length - 1];
  var same = e === browseShown;
  if (browseShown && !same) browseShown.scroll = browseAnchor();
  var pos = !keep ? null : same ? browseAnchor() : e.scroll || null;
  browseShown = e;
  var seq = ++browseSeq;
  browseBack.style.display = (browseStack.length > 1 || browseOrigin || navStack.length) ? '' : 'none';
  browseTitle.textContent = e.kind === 'artist' ? e.artist : e.kind === 'playlist' ? e.name : e.kind === 'genre' ? e.genre + (e.sub ? ' · ' + e.sub : '') : e.kind === 'decade' ? T('disc.decade', {d: e.decade}) : e.kind === 'year' ? String(e.year) : e.kind === 'moodset' ? e.title : e.kind === 'libstat' ? libTitle(e.f || {}) : e.kind === 'similar' ? T('similar.title', {ti: e.title}) : e.kind === 'together' ? togetherName(e.artists) : e.kind === 'records' ? (e.setup ? T('vinyl.setupTitle') : e.artist ? e.artist + ' · ' + T('vinyl.source') : T('vinyl.myRecords')) : e.album;
  if (pos && pos.top > 0 && same) browseKeepScroll(pos, seq, [].slice.call(browseBody.childNodes));
  else {
    browseBody.scrollTop = 0;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    browseBody.appendChild(browseNote(T('browse.loading')));
    if (pos && pos.top > 0) browseKeepScroll(pos, seq, []);
  }
  if (e.kind === 'artist') browseArtist(e, seq);
  else if (e.kind === 'playlist') browsePlaylist(e, seq);
  else if (e.kind === 'genre') browseGenre(e, seq);                 /* genre.js */
  else if (e.kind === 'decade') browseDecade(e, seq);               /* genre.js */
  else if (e.kind === 'year') browseYear(e, seq);                   /* genre.js */
  else if (e.kind === 'moodset') browseMoodSet(e, seq);             /* genre.js */
  else if (e.kind === 'libstat') browseLibStat(e, seq);             /* libview.js */
  else if (e.kind === 'similar') browseSimilar(e, seq);             /* discover.js */
  else if (e.kind === 'together') browseTogether(e, seq);           /* discover.js */
  else if (e.kind === 'vinyl') browseVinyl(e, seq);                 /* vinyl.js */
  else if (e.kind === 'records') browseRecords(e, seq);             /* vinyl.js */
  else browseAlbum(e, seq);
}

/* The entry at the top edge of the page (a row of the list): what it is, the how-manyth of its kind and how far from
   the top edge it is. Kept instead of a bare pixel position, because parts above the list (heading "Albums", own
   records, the artist photo) arrive later and would otherwise push the list down. */
function browseAnchor() {
  var box = browseBody.getBoundingClientRect(), pos = {top: browseBody.scrollTop};
  var el = browseBody;                                    /* not elementFromPoint: the tag editor may still lie above */
  while (el === browseBody || el.getBoundingClientRect().height >= box.height / 3) {
    var hit = [].filter.call(el.children, function(k){ var r = k.getBoundingClientRect(); return r.height > 0 && r.bottom > box.top + 4; })[0];
    if (!hit) break;
    el = hit;
  }
  if (el === browseBody) return pos;
  var sel = browseAnchorSel(el), same = browseAnchorList(sel);
  pos.sel = sel; pos.text = el.textContent; pos.idx = same.indexOf(el);
  pos.nth = same.filter(function(x){ return x.textContent === pos.text; }).indexOf(el);
  pos.off = el.getBoundingClientRect().top - box.top;
  return pos;
}
function browseAnchorSel(el) { return el.tagName + (el.classList[0] ? '.' + el.classList[0] : ''); }
function browseAnchorList(sel) {
  return [].filter.call(browseBody.querySelectorAll(sel), function(x){ return x.offsetParent !== null; });
}
/* the same entry on the page drawn anew: same text (the n-th of that text), else (title changed in the tag editor)
   the one at the same place in the list */
function browseAnchorFind(pos) {
  if (!pos.sel) return null;
  var same = browseAnchorList(pos.sel);
  var hits = same.filter(function(x){ return x.textContent === pos.text; });
  return hits[pos.nth] || hits[0] || (same.length > pos.idx ? same[pos.idx] : null);
}

/* Back to position pos (browseAnchor) once the page drawn anew (seq) is there. old: the previous content of the same
   page, removed as soon as the new one arrives (the render functions usually clear the page themselves). Aligns in
   the MutationObserver callback, i.e. before the browser paints (no visible jump), and keeps aligning for a few
   seconds while parts above arrive later (heading, photo, records). Ends when the user scrolls or taps, another page
   is shown or after 6 s. */
function browseKeepScroll(pos, seq, old) {
  if (typeof MutationObserver === 'undefined') return;
  var mo, timer, frame, stops = ['wheel', 'touchstart', 'keydown', 'mousedown'];
  function stop() {
    if (mo) mo.disconnect();
    clearTimeout(timer); cancelAnimationFrame(frame);
    stops.forEach(function(ev){ browseBody.removeEventListener(ev, stop, true); });
  }
  function align() {
    if (seq !== browseSeq) return stop();
    if (old.length) return;                               /* still the old content: it already is at the right place */
    var el = browseAnchorFind(pos);
    if (el) {
      var d = el.getBoundingClientRect().top - browseBody.getBoundingClientRect().top - pos.off;
      if (Math.abs(d) >= 1) browseBody.scrollTop += d;
    } else if (browseBody.scrollHeight - browseBody.clientHeight >= pos.top) browseBody.scrollTop = pos.top;
  }
  function loop() { align(); frame = requestAnimationFrame(loop); }   /* images and fonts change heights without a mutation */
  mo = new MutationObserver(function(recs){
    if (seq !== browseSeq) return stop();
    var fresh = recs.some(function(r){
      return r.target === browseBody && [].some.call(r.addedNodes, function(n){ return old.indexOf(n) < 0; });
    });
    if (fresh && old.length) {
      old.forEach(function(n){ if (n.parentNode === browseBody) browseBody.removeChild(n); });
      old = [];
      loop();
    }
    align();
  });
  mo.observe(browseBody, {childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class']});
  if (!old.length) loop();
  timer = setTimeout(stop, 6000);
  stops.forEach(function(ev){ browseBody.addEventListener(ev, stop, true); });
}

/* ---------- An artist's albums ---------- */
/* an artist line like "A feat. B" or "A, B" also belongs to A and B */
function artistParts(str) {
  var whole = String(str || '').toLowerCase().trim();       /* the whole line counts too ("Simon & Garfunkel") */
  return [whole].concat(whole.split(/\s*(?:,|;|\/|&|\bfeat\.?|\bft\.?|\bwith\b|\bx\b)\s*/)).filter(function(x){ return x; });
}

/* The artist's single tracks that are on none of their albums (e.g. compilations, Various Artists).
   Source: the tag service (MPD search by artist); without it the Volumio search, which however only returns tracks
   whose title contains the name. */
function localExtraTitles(artist, albumTitles) {
  var have = {};
  albumTitles.forEach(function(t){ have[t.toLowerCase()] = true; });
  var me = artist.toLowerCase();
  return withTimeout(fetch(TAGS + '/artist?tracks=1&name=' + encodeURIComponent(artist)).then(function(r){ return r.json(); }), 15000).then(function(j){
    if (!j.ok || !Array.isArray(j.tracks)) throw new Error(j.error || 'Tag-Dienst');
    return j.tracks.filter(function(t){
      return artistParts(t.artist).indexOf(me) >= 0 && !have[(t.album || '').toLowerCase()];
    }).map(function(t){
      var dir = t.file.replace(/\/[^\/]*$/, '');
      return {uri: 'mnt/' + t.file, service: 'mpd', type: 'song', title: t.title || t.file.replace(/^.*\//, ''),
              artist: t.artist, album: t.album, albumart: '/albumart?' + (t.artist && t.album ? 'web=' + encodeURIComponent(t.artist) + '/' + encodeURIComponent(t.album) + '/extralarge&' : '') +
                        'path=' + encodeURIComponent('/mnt/' + dir)};      /* like Volumio itself */
    }).sort(function(x, y){ return (x.title || '').localeCompare(y.title || ''); }).slice(0, 100);
  }).catch(function(){ return localSearchTitles(artist, have, me); });
}

function localSearchTitles(artist, have, me) {
  return player.search(artist).then(function(j){
    var seen = {};
    return browseItems(j).filter(function(it){
      if (it.type !== 'song' || it.service !== 'mpd' || !it.uri || seen[it.uri]) return false;
      if (artistParts(it.artist).indexOf(me) < 0) return false;
      if (have[(it.album || '').toLowerCase()]) return false;                 /* is on one of their own albums */
      seen[it.uri] = true;
      return true;
    }).sort(function(x, y){ return (x.title || '').localeCompare(y.title || ''); }).slice(0, 100);
  }).catch(function(){ return []; });
}

/* Play row below the page header, the same everywhere: circle ▶ with text, count and duration below, icons on the right
   (heart, dice, pen or ↻, and append); a tap on the row plays. Icons on the right stop the click themselves. */
function playRow(label, sub, onPlay, extras) {
  var head = document.createElement('div');
  head.className = 'playRow';
  head.innerHTML = '<div class="playCircle"><svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg></div>';
  var lbl = document.createElement('div');
  lbl.className = 'sMeta';
  var t1 = document.createElement('div'); t1.className = 'sTitle bAlbum'; t1.textContent = label;
  var t2 = document.createElement('div'); t2.className = 'sSub'; t2.textContent = sub || '';
  lbl.appendChild(t1); lbl.appendChild(t2);
  head.appendChild(lbl);
  head.sub = t2;
  (extras || []).forEach(function(x){
    if (!x) return;
    /* without Volumio: "to playlist" before "add to queue", with the same tracks (playlists.js) */
    var pl = x._plItems && typeof playlistAddButton === 'function' ? playlistAddButton(x._plItems, x._plN) : null;
    if (pl) head.appendChild(pl);
    head.appendChild(x);
  });
  head.addEventListener('click', onPlay);
  return head;
}
/* "Add to queue" icon for the play row: items() returns the Volumio entries (folders are resolved by
   Volumio), n the track count for the message (0: unknown). The page stays open, so you can keep appending. */
var QUEUE_ADD_SVG = '<svg viewBox="0 0 24 24"><path d="M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z"/></svg>';
function queueAddButton(items, n) {
  var b = document.createElement('button');
  b.className = 'mxIcon';
  b.title = T('mix.addToQueue');
  b.innerHTML = QUEUE_ADD_SVG;
  b.addEventListener('click', function(ev){
    ev.stopPropagation();
    var list = typeof items === 'function' ? items() : items;
    if (!list || !list.length) return;
    if (typeof amPlayItems === 'function' && amPlayItems(list, true)) return;   /* "Apple Music" mode: append there */
    player.add(list);
    showToast(n ? T('mix.added', {n: n}) : T('queue.added'));
  });
  b._plItems = items; b._plN = n;                           /* for "to playlist" next to it (playRow) */
  return b;
}
/* note above the track list (below the line of tabs or the play row), so it is visible even with long lists */
function listHint(text) { return browseNote(text, 'sHint listHint'); }

/* "12 tracks · 48 min." (duration only if every track has one) */
function playRowSub(tracks, secOf) {
  var n = tracks.length, sum = 0, all = n > 0;
  tracks.forEach(function(t){ var d = Number(secOf(t)) || 0; if (d > 0) sum += d; else all = false; });
  return T('browse.trackCount', {n: n}) + (all && sum ? ' · ' + mixDuration(sum) : '');
}

function browseHeading(text) {
  var d = document.createElement('div');
  d.className = 'infoSection'; d.textContent = text;
  return d;
}

function browseTrackRow(t, e, showAlbum) {
  var row = document.createElement('div');
  row.className = 'sRow';
  var img = document.createElement('img');
  img.className = 'sCover';
  if (t.albumart) img.src = artUrl(t.albumart);
  var meta = document.createElement('div');
  meta.className = 'sMeta';
  var ti = document.createElement('div');
  ti.className = 'sTitle'; ti.textContent = t.title || t.name || '';
  meta.appendChild(ti);
  var subText = showAlbum ? (t.album || '') : '';
  if (subText) { var sub = document.createElement('div'); sub.className = 'sSub'; sub.textContent = subText; meta.appendChild(sub); }
  row.appendChild(img); row.appendChild(meta);
  var pen = tagTrackButton(t);                             /* local file: edit this track's tags */
  if (pen) row.appendChild(pen);
  row.addEventListener('click', function(){
    browsePlay({uri:t.uri, service:t.service || 'mpd', type:'song',
                title:t.title || t.name || '', artist:t.artist || e.artist || '', album:t.album || ''});
  });
  if (typeof plHold === 'function') plHold(row, {uri:t.uri, service:t.service || 'mpd', title:t.title || t.name || '', artist:t.artist || e.artist || '', album:t.album || ''});
  return row;
}

/* Tabs on a page (artist, album, year, decade): defs [[id, name, fill], …] -> {id: area}; the selected one
   is stored in the browseStack entry (e.tab) and stays open on back; the first is the default. fill(area) fills a
   tab only when it is shown for the first time. */
function browseTabs(e, defs) {
  var tabs = histEl('div', 'bTabs'), panes = {}, filled = {};
  defs.forEach(function(x){
    panes[x[0]] = histEl('div');
    var t = histEl('div', 'infoTab', x[1]);
    t.addEventListener('click', function(){ e.tab = x[0]; show(); });
    tabs.appendChild(t);
  });
  function show() {
    var cur = panes[e.tab] ? e.tab : defs[0][0];
    defs.forEach(function(x, i){
      tabs.children[i].classList.toggle('on', x[0] === cur);
      panes[x[0]].style.display = x[0] === cur ? '' : 'none';
    });
    var d = defs.filter(function(x){ return x[0] === cur; })[0];
    if (d[2] && !filled[cur]) { filled[cur] = true; d[2](panes[cur]); }
  }
  browseBody.appendChild(tabs);
  defs.forEach(function(x){ browseBody.appendChild(panes[x[0]]); });
  show();
  return panes;
}

/* artist photo or cover: a tap shows it large (imgZoom, files.js; like in the tag editor). originals(): addresses of the
   original image to try first (Volumio's /albumart is a scaled copy), the shown image is the fallback */
function zoomable(img, name, originals) {
  img.style.cursor = 'zoom-in';
  img.addEventListener('click', function(ev){
    if (!img.src || !img.naturalWidth || typeof imgZoom !== 'function') return;
    ev.stopPropagation();
    var list = (originals ? originals() : []).concat([img.src]);
    (function next(){
      var u = list.shift();
      if (!list.length) return imgZoom(u, name || '');
      var probe = new Image();
      probe.onload = function(){ if (probe.naturalWidth >= img.naturalWidth) imgZoom(u, name || ''); else next(); };
      probe.onerror = next;
      probe.src = u;
    })();
  });
  return img;
}
/* original cover of a local track: embedded, else folder.jpg (tag service, as in the tag editor) */
function coverOriginals(uri) {
  if (!uri || typeof TAGS === 'undefined' || !TAGS || streamOf(uri)) return [];
  return ['embedded', 'folder'].map(function(src){ return TAGS + '/image?src=' + src + '&uri=' + encodeURIComponent(uri); });
}

/* "Background" tab: artist or album text as on the info page (Volumio, otherwise Last.fm/Wikipedia),
   for albums followed by the expandable credits (info.js) */
function backgroundFill(pane, e, seq, artist, album) {
  var wait = browseNote(T('browse.loading'));
  pane.appendChild(wait);
  var jobs = album ? [ask({mode: 'storyAlbum', artist: artist, album: album}), ask({mode: 'creditsAlbum', artist: artist, album: album})]
                   : [ask({mode: 'storyArtist', artist: artist})];
  Promise.all(jobs).then(function(res){
    if (seq !== browseSeq) return;
    pane.removeChild(wait);
    var story = res[0] && res[0].kind === 'story' && res[0].value, credits = res[1] && res[1].kind === 'credits' && res[1].value;
    if (!story && !credits && album) return pane.appendChild(browseNote(T('info.noContent')));
    var storyEl = (story || !album) ? pane.appendChild(histEl('div', 'bgStory', story || T('info.noContent'))) : null;
    if (!album && typeof wikiFixLine === 'function') {          /* wrong Wikipedia article: choose the right one */
      var fixDone = function(r){
        if (seq !== browseSeq) return;
        var txt = r && r.kind === 'story' && r.value;
        if (storyEl) storyEl.textContent = txt || T('info.noContent');
        var ph = document.getElementById('browseArtistPhoto');
        if (ph) ph.src = artistImgUrl(artist);
        var nf = wikiFixLine(artist, r, fixDone);
        if (nf) pane.replaceChild(nf, fix); fix = nf;
      };
      var fix = wikiFixLine(artist, res[0], fixDone);
      if (fix) pane.appendChild(fix);
    }
    if (credits) {
      pane.appendChild(browseHeading(T('info.credits')));
      creditsRender(pane, credits);
    }
  });
}

function browseArtist(e, seq) {
  if (e.stream && !e.uri) {                         /* from the player for a track from a service: search for the artist there */
    var svc = streamById(e.stream);
    streamFindArtist(svc, e.artist).then(function(hit){
      if (seq !== browseSeq) return;
      if (hit) e.uri = hit.uri; else e.stream = null;  /* not found: own collection */
      browseArtist(e, seq);
    });
    return;
  }
  var isStream = !!streamOf(e.uri || '');
  browseGet(e.uri || artistUri(e.artist)).then(function(j){
    if (seq !== browseSeq) return;
    var seenUri = {};
    var all = browseItems(j);
    var albums = all.filter(function(it){
      if (!it.title || !it.uri || !/^folder/.test(it.type || '') || seenUri[it.uri]) return false;
      if (streamIsArtist(it)) return false;           /* other artists not as albums */
      seenUri[it.uri] = true;
      return true;
    });
    var pageTracks = all.filter(function(it){ return it.uri && it.title && !/^folder/.test(it.type || '') && it.type === 'song'; });   /* e.g. top tracks on TIDAL/Qobuz */
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    if (!albums.length && !pageTracks.length && isStream) { browseBody.appendChild(browseNote(T('browse.noAlbums'))); return; }

    var photo = document.createElement('img');      /* artist photo from the tag service (Deezer); omitted if there is none */
    photo.id = 'browseArtistPhoto';
    photo.alt = '';
    photo.addEventListener('error', function(){ if (photo.parentNode) photo.parentNode.removeChild(photo); });
    wikiLinkGet(e.artist).then(function(){ photo.src = artistImgUrl(e.artist); });   /* own Wikipedia link: its photo */
    browseBody.appendChild(zoomable(photo, e.artist));

    if (!isStream) {                                  /* play everything by the artist (albums and single tracks) */
      browseBody.appendChild(playRow(T('browse.playAll'), albums.length ? T('browse.albumCount', {n: albums.length}) : '', function(){
        browsePlay({uri:artistUri(e.artist), service:'mpd', type:'folder', title:e.artist});
      }, [rateArtistHeart(e.artist),                   /* favorite artist (rating.js) */
          randomMixButton({artist: e.artist}),         /* 25 random tracks by the artist (discover.js) */
          tagArtistButton(e.artist),                   /* edit the tags of all of the artist's local tracks */
          queueAddButton([{uri:artistUri(e.artist), service:'mpd', type:'folder', title:e.artist}], 0)]));
    }

    /* Tabs "Albums & tracks", "Discover" (discover.js; for a service "Discover locally": from the own collection)
       and "Background"; the selected one is kept on back (e.tab) */
    var panes = browseTabs(e, [['albums', T('browse.tab.albums')],
      ['more', T(isStream ? 'browse.tab.moreLocal' : 'browse.tab.more'), function(box){
        var moreNote = browseNote(T('browse.loading')), more;
        box.appendChild(moreNote);
        more = discoverMore(e.artist, function(){ return seq === browseSeq; }, function(){ if (moreNote.parentNode) moreNote.parentNode.removeChild(moreNote); },
          function(){ if (!box.querySelector('.dMoreSec')) { moreNote.textContent = T('more.empty'); box.insertBefore(moreNote, more); } });
        box.appendChild(more);
      }],
      ['bg', T('browse.tab.bg'), function(box){ backgroundFill(box, e, seq, e.artist); }]]);
    var pane = panes.albums;

    var albumHead = browseHeading(T('browse.albums'));
    albumHead.style.display = 'none';
    pane.appendChild(albumHead);
    if (typeof vinylArtistRow === 'function') vinylArtistRow(pane, albumHead, e.artist, seq);   /* own records (vinyl.js) */
    if (!albums.length && !isStream) pane.appendChild(browseNote(T('browse.noAlbumsLocal')));
    var genreRows = [];

    albums.forEach(function(al){
      var row = document.createElement('div');
      row.className = 'sRow' + (al.title === curAlbum && e.artist === curArtist ? ' cur' : '');
      var img = document.createElement('img');
      img.className = 'sCover';
      if (al.albumart) img.src = artUrl(al.albumart);
      var meta = document.createElement('div');
      meta.className = 'sMeta';
      var ti = document.createElement('div');
      ti.className = 'sTitle'; ti.textContent = al.title;
      meta.appendChild(ti);
      var subText = streamOf(al) ? [al.year, al.audioQuality && al.audioQuality !== 'LOSSLESS' ? al.audioQuality : ''].filter(function(x){ return x; }).join('  ·  ') : (al.artist || '');
      if (subText) { var sub = document.createElement('div'); sub.className = 'sSub'; sub.textContent = subText; meta.appendChild(sub); }
      row.appendChild(img); row.appendChild(meta);
      var apen = tagAlbumButton(al);                  /* local album: tags of all tracks */
      if (apen) row.appendChild(apen);
      row.addEventListener('click', function(){
        browseStack.push({kind:'album', artist:e.artist, album:al.title, uri:al.uri, albumart:al.albumart, service:al.service});
        browseRender();
      });
      pane.appendChild(row);
      if (!isStream) genreRows.push({row: row, uri: al.uri, album: al.title, artist: al.artist || e.artist, noArtist: true});   /* artist page: no artist line */
    });
    if (genreRows.length && typeof genreDecorate === 'function')
      genreDecorate(genreRows, seq).then(function(){ if (seq === browseSeq) sortAlbumRowsByYear(genreRows); });   /* genre before the pen */

    function addTitles(list, showAlbum) {
      if (!list.length || seq !== browseSeq) return;
      albumHead.style.display = '';                   /* show "Albums" only when "Tracks" follows below */
      pane.appendChild(browseHeading(T('browse.tracks')));
      list.forEach(function(t){ pane.appendChild(browseTrackRow(t, e, showAlbum)); });
    }
    if (isStream) addTitles(pageTracks, true);
    else localExtraTitles(e.artist, albums.map(function(a){ return a.title; })).then(function(list){ addTitles(list, true); });
  }).catch(function(){
    if (seq !== browseSeq) return;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    browseBody.appendChild(browseNote(T('browse.loadError')));
  });
}

/* Artist page: own albums by release year, oldest first; without a year at the end, otherwise the order stays.
   The years only arrive with the album list (genreDecorate), so the rows are moved afterwards. They are
   neighbours in the list: they go back to the same place, before whatever follows them (e.g. "Tracks"). */
function sortAlbumRowsByYear(rows) {
  var live = rows.filter(function(x){ return x.row.parentNode; });
  if (live.length < 2) return;
  var parent = live[0].row.parentNode, after = live[live.length - 1].row.nextSibling;
  var sorted = live.map(function(x, i){ return {x: x, i: i}; }).sort(function(a, b){
    var ya = a.x.year || 99999, yb = b.x.year || 99999;
    return ya - yb || a.i - b.i;
  });
  sorted.forEach(function(s){ parent.insertBefore(s.x.row, after); });
}

/* ---------- An album's tracks ---------- */
/* From now playing only artist and album are known: the address is in the artist's album list */
function resolveAlbumUri(artist, album) {
  return browseGet(artistUri(artist)).then(function(j){
    var hit = null;
    browseItems(j).forEach(function(it){
      if (!hit && it.type === 'folder' && it.uri && (it.title || '').toLowerCase() === album.toLowerCase()) hit = it;
    });
    return hit ? hit.uri : albumUri(artist, album);
  }).catch(function(){ return albumUri(artist, album); });
}

/* Search for an album at the service (service track in the player): same title, if several, the one by the same artist;
   suffixes like "(Remastered)" do not count. -> address or null */
function streamFindAlbum(svc, artist, album, whole) {   /* whole: the entry {uri, service, …} instead of the address */
  if (!svc || !svc.on) return Promise.resolve(null);
  function bare(s) { return String(s || '').toLowerCase().replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim(); }
  var want = bare(album), who = bare(artist);
  return withTimeout(player.search(album), STREAM_TIMEOUT_MS).then(function(j){
    var lists = (j && j.navigation && j.navigation.lists) || [];
    var found = streamSplitSearch(lists, album).stream[svc.id].albums.filter(function(it){ return bare(it.title || it.name) === want; });
    var exact = String(album || '').toLowerCase().trim();       /* "Album" before "Album (Deluxe)" */
    found.sort(function(a, b){ return (String(b.title || b.name || '').toLowerCase().trim() === exact) - (String(a.title || a.name || '').toLowerCase().trim() === exact); });
    var best = found.filter(function(it){ return !it.artist || bare(it.artist) === who; })[0] || (whole ? null : found[0]);
    return best ? (whole ? best : best.uri) : null;
  }).catch(function(){ svc.downUntil = Date.now() + 60000; return null; });
}

function browseAlbum(e, seq) {
  var svc = e.stream && !e.uri ? streamById(e.stream) : null;
  var ready = e.uri ? Promise.resolve(e.uri)
    : (svc ? streamFindAlbum(svc, e.artist, e.album) : Promise.resolve(null)).then(function(u){
        return u || resolveAlbumUri(e.artist, e.album);    /* not found at the service: own collection */
      }).then(function(u){ e.uri = u; return u; });
  ready.then(function(u){ return Promise.all([browseGet(u), albumVersions(e, u)]); }).then(function(res){
    var j = res[0], vers = res[1];
    if (seq !== browseSeq) return;
    var info = (j && j.navigation && j.navigation.info) || {};
    var tracks = browseItems(j).filter(function(it){ return it.uri && !/^folder/.test(it.type || ''); });
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    if (!tracks.length && e.file && !e.fromFolder) {      /* opened from the player: album not under this artist, e.g. a */
      e.fromFolder = true;                                  /* compilation filed by Volumio under another of its artists */
      e.uri = 'music-library/' + e.file.replace(/^\/?(music-library\/|mnt\/)?/, '').replace(/\/[^\/]*$/, '');
      return browseAlbum(e, seq);                           /* -> the folder of the playing track */
    }
    if (!tracks.length) {                                 /* e.g. an album from the imported history that is not here (or under */
      browseBody.appendChild(browseNote(T('browse.noTracks')));   /* another name): search for it yourself, streaming included */
      if (e.album && typeof searchFor === 'function') {
        var again = document.createElement('div');
        again.className = 'bSearchAgain';
        var chip = document.createElement('span');
        chip.className = 'mxChip';
        chip.textContent = T('browse.searchAlbum', {album: e.album});
        chip.addEventListener('click', function(){ searchFor(e.album, 'albums'); });
        again.appendChild(chip);
        browseBody.appendChild(again);
      }
      return;
    }

    var art = info.albumart || e.albumart || tracks[0].albumart || (e.album === curAlbum ? lastArt : '');
    var head = document.createElement('div');
    head.id = 'browseAlbumHead';
    var img = document.createElement('img');
    img.className = 'bCover';
    if (art) img.src = artUrl(art);
    zoomable(img, e.album, function(){ return coverOriginals(tracks[0].uri); });
    var meta = document.createElement('div');
    meta.className = 'sMeta';
    /* artist (small) – album (large) – genre (small); artist and genre open their page */
    var who = info.artist || e.artist || '';
    /* compilation without album artist: Volumio names the album after one of its artists; show "Various Artists" instead
       (who stays the album's key for plays, ratings and Discover) */
    var trackArtists = {};
    tracks.forEach(function(t){ if (t.artist) trackArtists[t.artist] = 1; });
    var mixed = Object.keys(trackArtists).length > 1 && (!who || trackArtists[who] === 1);
    var ar = document.createElement('div');
    ar.className = 'sSub bArtist'; ar.textContent = mixed ? 'Various Artists' : who;
    if (who && !mixed && !streamOf(e.uri) && who !== 'Verschiedene' && !/^various( artists)?$/i.test(who)) {   /* local: the artist's albums */
      ar.classList.add('bLink');
      ar.addEventListener('click', function(){
        browseStack.push({kind:'artist', artist:who});
        browseRender();
      });
    }
    var ti = document.createElement('div');
    ti.className = 'sTitle bAlbum'; ti.textContent = e.album;
    var ge = document.createElement('div');
    ge.className = 'sSub bGenreHead';
    meta.appendChild(ar); meta.appendChild(ti); meta.appendChild(ge);
    if (!streamOf(e.uri) && typeof albumInfoLookup === 'function') {
      albumInfoLookup([{uri: e.uri, album: e.album, artist: who}]).then(function(info){
        var gs = info.genres;
        if (seq !== browseSeq) return;
        if (info.years[0]) ti.appendChild(yearSpan(info.years[0]));
        if (!gs[0]) return;
        ge.textContent = gs[0];
        ge.classList.add('bLink');
        ge.addEventListener('click', function(){ genreOpen(gs[0]); });
      });
    }
    head.appendChild(img); head.appendChild(meta);
    browseBody.appendChild(head);
    if (typeof vinylAlbumHint === 'function') vinylAlbumHint(meta, who, e.album, seq);   /* also on vinyl (vinyl.js) */
    if (vers) {                                              /* several versions: choose one first, name without "[HD]" etc. */
      if (vers.name) { e.album = vers.name; ti.textContent = vers.name; browseTitle.textContent = vers.name; }   /* also for Discover and Background */
      return versionsLayer(e, seq, vers.versions, who);
    }
    var localTracks = tracks.filter(isLocalTrack);
    var play = playRow(T('browse.play'), playRowSub(tracks, function(t){ return t.duration; }), function(){
      browsePlay({uri:e.uri, service:info.service || e.service || 'mpd', type:'folder', title:e.album, artist:e.artist});
    }, [localTracks.length ? tagEditButton(localTracks.map(function(t){ return {uri:t.uri, title:t.title || t.name || ''}; }),   /* local files: edit tags */
                                           e.album, 'browseEditBtn', {move: true}) : null,
        queueAddButton([{uri:e.uri, service:info.service || e.service || 'mpd', type:'folder', title:e.album, artist:e.artist}], tracks.length)]);
    play.title = T('browse.playAlbum');
    browseBody.appendChild(play);
    albumPlaysInfo(play, seq, e.uri, e.album, who);
    if (!streamOf(e.uri)) albumStreamFull(play, seq, e, who, tracks);

    /* Tabs "Tracks", "Discover" (for a service "Discover locally") and "Background" */
    var stream = !!streamOf(e.uri);
    var panes = browseTabs(e, [['tracks', T('browse.tab.tracks')],
      ['more', T(stream ? 'browse.tab.moreLocal' : 'browse.tab.more'), function(box){
        discoverAlbum(box, {artist: who, album: e.album, uri: stream ? '' : e.uri}, function(){ return seq === browseSeq; });
      }],
      ['bg', T('browse.tab.bg'), function(box){ backgroundFill(box, e, seq, who, e.album); }]]);
    var pane = panes.tracks;

    var rows = [], nums = [];
    /* compilation (tracks by different artists, or not by the album artist, e.g. "feat."): artist small below each title */
    var firstArtist = tracks[0].artist || '';
    var perArtist = tracks.some(function(t){ return (t.artist || '') !== firstArtist || (t.artist && who && t.artist !== who); });
    pane.appendChild(listHint(T('browse.hintAlbum')));
    tracks.forEach(function(t, i){
      var row = document.createElement('div');
      var isCur = (e.album === curAlbum && (t.title || t.name) === mTitle.textContent);
      row.className = 'sRow bTrack' + (isCur ? ' cur' : '');
      var num = document.createElement('div');
      num.className = 'bNum'; num.textContent = i + 1;
      nums.push({el: num, t: t});
      var tm = document.createElement('div');
      tm.className = 'sMeta';
      var tt = document.createElement('div');
      tt.className = 'sTitle'; tt.textContent = t.title || t.name || '';
      tm.appendChild(tt);
      if (perArtist && t.artist) {
        var ta = document.createElement('div');
        ta.className = 'sSub bTrackArtist'; ta.textContent = t.artist;
        tm.appendChild(ta);
      }
      row.appendChild(num); row.appendChild(tm);
      if (t.duration) {
        var du = document.createElement('div');
        du.className = 'bDur'; du.textContent = fmtTime(t.duration);
        row.appendChild(du);
      }
      var pen = tagTrackButton(t);
      if (pen) row.appendChild(pen);
      row.addEventListener('click', function(){            /* album from this track on (as with playlists) */
        playlistPlay({uri:e.uri, name:e.album, service:info.service || e.service || 'mpd', type:'folder'}, tracks, i);
      });
      if (typeof plHold === 'function') plHold(row, {uri:t.uri, service:t.service || info.service || e.service || 'mpd', title:t.title || t.name || '', artist:t.artist || who, album:t.album || e.album});
      pane.appendChild(row);
      rows.push(row);
    });
    albumTrackNums(nums, seq);                              /* local: the track numbers from the tags instead of the position */
    rateAlbumPage(seq, e, who, tracks, meta, rows);         /* stars and thumbs (rating.js) */
  }).catch(function(){
    if (seq !== browseSeq) return;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    browseBody.appendChild(browseNote(T('browse.loadError')));
  });
}

/* ---------- Own album with fewer tracks than at a streaming service: second play row "Complete at Qobuz" ---------- */
/* After a short wait (only if the album is still open) one search per active service, in order, until one has the album
   by the same artist with more tracks. Lossy album (MP3, AAC …): also the same album with at least as many tracks at a
   lossless service (TIDAL, Qobuz, HRA, these searched first) -> "Lossless at TIDAL".
   Remembered per album for the session, also "not found". */
var STREAM_FULL_WAIT_MS = 1200;
var streamFullCache = {};
function streamLossless(svc) { return Q_SERVICES.indexOf(svc.id) > -1; }
/* format of a lossy own album ('MP3', 'AAC' …) or null; m4a only once the probe found AAC */
function albumLossyFmt(tracks) {
  var r = typeof qAlbumLossy === 'function' ? qAlbumLossy(tracks.map(function(t){ return t.uri; })) : null;
  if (!r) return Promise.resolve(null);
  if (!r.probe) return Promise.resolve(r.fmt);
  if ((window.APP_CONFIG && window.APP_CONFIG.M4A_PROBE === false) || typeof mp4Codec !== 'function') return Promise.resolve(null);
  return mp4Codec(r.probe).then(function(c){ return c && c.codec === 'aac' ? r.fmt : null; }, function(){ return null; });
}
function albumStreamFull(play, seq, e, who, tracks) {
  var svcs = streamsOn(), have = tracks.length;
  if (!svcs.length || !who || !e.album || /^various( artists)?$/i.test(who) || who === 'Verschiedene') return;
  var key = who.toLowerCase() + '|' + e.album.toLowerCase();
  var local = tracks.filter(isLocalTrack);
  var lossyP = local.length === have ? albumLossyFmt(local) : Promise.resolve(null);
  function wanted(hit, lossy) { return hit && (hit.n > have || (lossy && hit.lossless && hit.n >= have)); }
  function show(hit, lossy) {
    if (!wanted(hit, lossy) || seq !== browseSeq || !play.parentNode) return;
    var better = lossy && hit.lossless, more = hit.n > have;
    var label = T(better ? 'browse.playBetter' : 'browse.playFull', {service: hit.name});
    var sub = (more ? T('browse.fullMore', {n: hit.n - have, total: hit.n}) : T('browse.trackCount', {n: hit.n}))
            + (better ? ' · ' + T('browse.insteadOf', {fmt: lossy}) : '')
            + (hit.secs ? ' · ' + mixDuration(hit.secs) : '');
    var row = playRow(label, sub, function(){
      browsePlay({uri: hit.uri, service: hit.service, type: 'folder', title: e.album, artist: who});
    }, [queueAddButton([{uri: hit.uri, service: hit.service, type: 'folder', title: e.album, artist: who}], hit.n)]);
    row.classList.add('playFull');
    if (better) row.classList.add('playBetter');
    row.title = label;
    play.parentNode.insertBefore(row, play.nextSibling);
  }
  setTimeout(function(){
    if (seq !== browseSeq) return;
    lossyP.then(function(lossy){
      if (seq !== browseSeq) return;
      if (key in streamFullCache) return show(streamFullCache[key], lossy);
      var order = lossy ? svcs.filter(streamLossless).concat(svcs.filter(function(s){ return !streamLossless(s); })) : svcs;
      order.reduce(function(chain, svc){
        return chain.then(function(hit){
          if (wanted(hit, lossy) || seq !== browseSeq || Date.now() < svc.downUntil) return hit;
          return streamFindAlbum(svc, who, e.album, true).then(function(it){
            if (!it || !it.uri) return hit;
            return browseGet(it.uri).then(function(j){
              var ts = browseItems(j).filter(function(t){ return t.uri && !/^folder/.test(t.type || ''); });
              var secs = 0;
              ts.forEach(function(t){ secs += Number(t.duration) || 0; });
              var info = (j && j.navigation && j.navigation.info) || {};
              var cand = {name: svc.name, uri: it.uri, service: it.service || info.service || svc.id, n: ts.length, secs: secs, lossless: streamLossless(svc)};
              return wanted(cand, lossy) ? cand : hit;
            });
          }).catch(function(){ return hit; });
        });
      }, Promise.resolve(null)).then(function(hit){
        if (seq !== browseSeq) return;                  /* left early: try again next time */
        streamFullCache[key] = hit;
        show(hit, lossy);
      });
    });
  }, STREAM_FULL_WAIT_MS);
}

/* album view: track number tags (tag service GET /tracknums, from MPD) instead of the position in the list; with several
   discs as "2.3". Tracks without a number keep their position. nums: [{el, t}] */
function albumTrackNums(nums, seq) {
  if (typeof TAGS === 'undefined') return;
  var rels = nums.map(function(x){ return isLocalTrack(x.t) ? histRel(x.t.uri) : ''; }), dirs = [];
  rels.forEach(function(r){ var d = r.slice(0, r.lastIndexOf('/')); if (r && d && dirs.indexOf(d) < 0) dirs.push(d); });
  if (!dirs.length || dirs.length > 10) return;
  tagGetJson('/tracknums?d=' + encodeURIComponent(JSON.stringify(dirs))).then(function(r){
    if (seq !== browseSeq || !r || !r.ok || !r.tracks) return;
    var got = rels.map(function(rel){
      var v = rel && r.tracks[rel], tm = v && /^\s*(\d+)/.exec(v[0]), dm = v && v[1] && /^\s*(\d+)/.exec(v[1]);
      return tm ? {n: parseInt(tm[1], 10), d: dm ? parseInt(dm[1], 10) : 0} : null;
    });
    var discs = {};
    got.forEach(function(g){ if (g && g.d) discs[g.d] = 1; });
    var multi = Object.keys(discs).length > 1;
    got.forEach(function(g, i){ if (g) nums[i].el.textContent = multi && g.d ? g.d + '.' + g.n : String(g.n); });
  }).catch(function(){});
}

/* ---------- Album versions ---------- */
/* The same album in several folders (tag service GET /versions, tags/versions.js) -> [{dir, al, ext, bits, rate, codec,
   ch, tracks, seconds, best, y}], best quality first, in {name (without additions), versions}; null if there is only one or the tag service does not answer.
   e.version: opened from the versions list, then the album itself. */
function albumVersions(e, uri) {
  if (e.version || typeof TAGS === 'undefined' || streamOf(uri) || (e.stream && !e.uri)) return Promise.resolve(null);
  var q = '/versions?u=' + encodeURIComponent(histRel(uri || '')) + '&al=' + encodeURIComponent(e.album || '') + '&ar=' + encodeURIComponent(e.artist || '');
  return withTimeout(tagGetJson(q), 4000).then(function(r){
    return r && r.ok && Array.isArray(r.versions) && r.versions.length > 1 ? r : null;
  }).catch(function(){ return null; });
}

/* stack symbol with the number of versions, after the album title in lists */
var VERSION_SVG = '<svg viewBox="0 0 24 24"><path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H8V4h12v12z"/></svg>';
function versionStack(n) {
  var el = histEl('span', 'verStack');
  el.innerHTML = VERSION_SVG;
  el.appendChild(document.createTextNode(String(n)));
  el.title = T('browse.versionCount', {n: n});
  return el;
}

/* quality of a version like in the player (quality.js): badge (Hi-Res, Lossless, DSD64, Lossy) and tech line, with the
   channels first (2.0, 5.1 …) when the tag service knows them */
function versionQuality(v) {
  var r = v.rate || 0;
  var st = {fileFormat: v.ext || '', samplerate: r >= 1e6 ? (Math.round(r / 1e4) / 100) + ' MHz' : r ? (Math.round(r / 100) / 10) + ' kHz' : '',
            bitdepth: v.bits > 1 ? v.bits + ' bit' : '', channels: v.ch || ''};
  if (v.ext === 'm4a' || v.ext === 'mp4') st.fileCodec = v.codec ? {codec: v.codec, bits: v.bits || 0} : false;
  if (v.mqa) st.fileMqa = {orig: typeof v.mqa === 'number' ? v.mqa : null};        /* MQA release (tag service, mqaprobe.js) */
  if (v.hdcd) st.fileHdcd = {r: v.hdcd};                                           /* HDCD codes (hdcdprobe.js) */
  return classifyQuality(st, window.APP_CONFIG);
}

/* in-between page instead of the tracks: "Play best" and the tab "Versions"; a tap on a version opens it */
function versionsLayer(e, seq, vers, who) {
  var best = vers[0], bestItem = {uri: 'music-library/' + best.dir, service: 'mpd', type: 'folder', title: best.al, artist: who};
  var play = playRow(T('browse.playBest'), T('browse.versionCount', {n: vers.length}), function(){ browsePlay(bestItem); },
                     [queueAddButton([bestItem], best.tracks)]);
  play.title = T('browse.playBestHint');
  browseBody.appendChild(play);
  var panes = browseTabs(e, [['versions', T('browse.tab.versions')],
    ['more', T('browse.tab.more'), function(box){
      discoverAlbum(box, {artist: who, album: e.album, uri: 'music-library/' + best.dir}, function(){ return seq === browseSeq; });
    }],
    ['bg', T('browse.tab.bg'), function(box){ backgroundFill(box, e, seq, who, e.album); }]]);
  var pane = panes.versions;
  pane.appendChild(listHint(T('browse.hintVersions')));
  vers.forEach(function(v){
    var row = histEl('div', 'sRow verRow');
    var img = histEl('img', 'sCover');
    img.src = artUrl('/albumart?path=' + encodeURIComponent('/mnt/' + v.dir));
    var meta = histEl('div', 'sMeta');
    var ti = histEl('div', 'sTitle', v.al);
    if (v.y) ti.appendChild(yearSpan(v.y));
    var q = versionQuality(v), line = histEl('div', 'sSub verQ');
    if (q.label) line.appendChild(histEl('span', 'qBadge ' + q.kind, q.label));
    var bits = q.tech.concat([T('browse.trackCount', {n: v.tracks})]);
    if (v.seconds) bits.push(mixDuration(v.seconds));
    line.appendChild(document.createTextNode(bits.join(' \u00b7 ')));
    if (v.best) line.appendChild(histEl('span', 'verBest', ' \u00b7 ' + T('browse.versionBest')));
    meta.appendChild(ti); meta.appendChild(line); meta.appendChild(histEl('div', 'sSub verPath', v.dir));
    row.appendChild(img); row.appendChild(meta);
    row.addEventListener('click', function(){
      browseStack.push({kind: 'album', artist: who, album: v.al, uri: 'music-library/' + v.dir, version: true});
      browseRender();
    });
    pane.appendChild(row);
  });
}

/* Album page: "played 12 times / last …" from the history, small and centered between "Play" and the icons.
   Information only, not a button: a tap on it plays the album like the rest of the row. */
function albumPlaysDay(t) {                               /* today, yesterday, otherwise 3.10.2025 */
  var s = histDay(t);
  return s === T('hist.today') || s === T('hist.yesterday') ? s.toLowerCase() : langDate(new Date(t * 1000));
}
function albumPlaysInfo(play, seq, uri, album, artist) {
  if (typeof TAGS === 'undefined') return;
  var local = histRel(uri || '');
  tagGetJson('/plays?view=album&u=' + encodeURIComponent(local) + '&al=' + encodeURIComponent(album || '') + '&ar=' + encodeURIComponent(local ? '' : artist || ''))
    .then(function(r){
      if (seq !== browseSeq || !r || !r.ok) return;
      var st = r.stats, box = histEl('div', 'bPlays');
      box.appendChild(histEl('div', 'bPlaysN', st ? T('album.plays', {n: st.n}) : T('album.playsNone')));
      if (st) box.appendChild(histEl('div', '', T('album.playsLast', {d: albumPlaysDay(st.last)})));
      play.insertBefore(box, play.querySelector('.sMeta').nextSibling);
    }).catch(function(){});
}

/* ---------- A playlist's tracks ---------- */
/* tap on a track: the whole playlist becomes the queue and plays from this track */
var lastPlayedPlaylist = '', playlistJump = 0;
function playlistPlay(e, tracks, from) {
  lastPlayedPlaylist = e.uri;
  var jump = ++playlistJump;
  if (queueForInput(tracks.slice(from || 0).map(function(t){   /* from the selected track */
    return {uri: t.uri, service: t.service || e.service || 'mpd', type: 'song', title: t.title || t.name || '', artist: t.artist || '', album: t.album || ''};
  }))) { browseOrigin = null; return; }                       /* something else started meanwhile: do not jump anymore */
  player.replaceAndPlay({uri:e.uri, title:e.name, albumart:null, service:e.service || 'mpd', type:e.type || undefined}, true);
  closeAllOverlays();
  browseOrigin = null;
  if (!from) return;
  var tries = 0;
  (function waitForQueue() {                       /* wait until the queue is complete, then jump */
    setTimeout(function(){
      if (jump !== playlistJump || lastPlayedPlaylist !== e.uri) return;
      player.queue().then(function(j){
        if (jump !== playlistJump) return;
        var q = (j && j.queue) || [], n = q.length;
        function tail(u) { return String(u || '').split('/').pop(); }   /* prefixes (music-library/, mnt/) differ */
        var t0 = tracks[0] && tail(tracks[0].uri), q0 = q[0] && tail(q[0].uri);
        if (t0 && q0 && t0 !== q0) return;            /* queue does not belong to this playlist (anymore) */
        if (n >= tracks.length) player.playAt(from);
        else if (++tries < 16) waitForQueue();
      }).catch(function(){ if (++tries < 16) waitForQueue(); });
    }, 500);
  })();
}

function browsePlaylist(e, seq) {
  browseGet(e.uri).then(function(j){
    if (seq !== browseSeq) return;
    var tracks = browseItems(j).filter(function(it){ return it.uri && !/^folder/.test(it.type || ''); });
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    var alive = function(){ return seq === browseSeq; }, rows = [];
    if (!tracks.length) {
      browseBody.appendChild(browseNote(T('browse.playlistEmpty')));
      if (typeof plEditTools === 'function') plEditTools(e, [], [], null, alive);   /* own playlist: rename, delete */
      return;
    }

    var tile = document.createElement('div');        /* tile made of artist photos, as in the playlist list */
    plTileDraw(tile, plTileArtists(tracks));
    if (tile.firstChild) { tile.id = 'browsePlTile'; browseBody.appendChild(tile); }

    var play = playRow(T('browse.playPlaylist'), playRowSub(tracks, function(t){ return t.duration; }),
      function(){ playlistPlay(e, tracks, 0); },
      [queueAddButton(tracks.map(function(t){ return {uri:t.uri, service:t.service || 'mpd', type:'song', title:t.title || t.name || '', artist:t.artist || '', album:t.album || ''}; }), tracks.length)]);
    browseBody.appendChild(play);
    browseBody.appendChild(listHint(T('browse.hintPlaylist')));

    tracks.forEach(function(t, i){
      var row = document.createElement('div');
      var isCur = (i === curPos && lastPlayedPlaylist === e.uri);
      row.className = 'sRow bTrack' + (isCur ? ' cur' : '');
      var num = document.createElement('div');
      num.className = 'bNum'; num.textContent = i + 1;
      var tm = document.createElement('div');
      tm.className = 'sMeta';
      var tt = document.createElement('div');
      tt.className = 'sTitle'; tt.textContent = t.title || t.name || '';
      tm.appendChild(tt);
      if (t.artist) { var ts = document.createElement('div'); ts.className = 'sSub'; ts.textContent = t.artist; tm.appendChild(ts); }
      row.appendChild(num); row.appendChild(tm);
      if (t.duration) {
        var du = document.createElement('div');
        du.className = 'bDur'; du.textContent = fmtTime(t.duration);
        row.appendChild(du);
      }
      var pen = tagTrackButton(t);
      if (pen) row.appendChild(pen);
      row.addEventListener('click', function(){ playlistPlay(e, tracks, i); });
      if (typeof plHold === 'function') plHold(row, {uri:t.uri, service:t.service || 'mpd', title:t.title || t.name || '', artist:t.artist || '', album:t.album || ''});
      browseBody.appendChild(row);
      rows.push(row);
    });
    if (typeof plEditTools === 'function') plEditTools(e, tracks, rows, play, alive);   /* own playlist: rename, delete, ✕ per track */
  }).catch(function(){
    if (seq !== browseSeq) return;
    while (browseBody.firstChild) browseBody.removeChild(browseBody.firstChild);
    browseBody.appendChild(browseNote(T('browse.loadError')));
  });
}

/* ---------- Entry and back ---------- */
mArtist.addEventListener('click', function(){
  var a = mArtist.textContent;
  if (curRadio || !a) return;
  openBrowse({kind:'artist', artist:a, stream:curStream ? curStream.id : undefined});   /* track from a service: search there */
});
mAlbum.addEventListener('click', function(){
  if (typeof vinylNow !== 'undefined' && vinylNow && document.documentElement.classList.contains('vinylNow')) return openRecords();   /* record on the turntable: "Vinyl LP (1989)" leads to Meine Platten */
  var a = mArtist.textContent, al = curAlbumTitle;
  if (curRadio || !a || !al) return;
  openBrowse({kind:'album', artist:a, album:al, stream:curStream ? curStream.id : undefined,
              file:!curStream && curUri && typeof TAG_LOCAL_RE !== 'undefined' && TAG_LOCAL_RE.test(curUri) ? curUri : undefined});   /* fallback: its folder */
});
mTitle.addEventListener('click', function(){       /* web radio: click on "artist - title"; own file: More like this track */
  if (curRadio && radioArtist) return openBrowse({kind:'artist', artist:radioArtist});
  if (similarOk()) openBrowse({kind:'similar', file:curUri, artist:mArtist.textContent, title:curTitle, album:curAlbumTitle});
});
function similarOk() { return !curRadio && !curStream && !!curUri && !!curTitle && discoverReady; }
browseBack.addEventListener('click', function(){
  if (browseStack.length > 1) { browseStack.pop(); browseRender(true); }   /* at the position left there */
  else if (browseOrigin) {                        /* back to search or info, as they were */
    var o = browseOrigin; browseOrigin = null;
    closeAllOverlays(); o.classList.add('on');
  }
  else navBack();                                 /* opened from a page of the gear menu */
});
document.getElementById('closeBrowse').addEventListener('click', function(){ navClose(); });   /* ui.js loads later */
