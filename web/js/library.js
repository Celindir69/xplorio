/* Playlists, web radio and search
   Classic script, shared global scope; see xplorio.html for load order. */
/* ---------- Playlists / radio ---------- */
function renderPlList(items, container, clickFn, tiles, note, side) {   /* tiles: playlists with artist tile; note: notice at the top; side(it): button at the end of the row */
  while (container.firstChild) container.removeChild(container.firstChild);
  if (note) container.appendChild(volumioLink(note));
  if (plTileSeen) plTileSeen.disconnect();                 /* stop observing old tiles (would otherwise fill up over days) */
  plTileQueue = plTileQueue.filter(function(j){ return document.body.contains(j.icon); });
  if (!items.length) {
    var empty = document.createElement('div');
    empty.className = 'plHint'; empty.textContent = T('pl.empty');
    container.appendChild(empty);
    return;
  }
  items.forEach(function(it){
    var row = document.createElement('div');
    row.className = 'plRow';
    var icon = document.createElement('div');
    icon.className = 'plIcon';
    if (it.albumart) {
      var img = document.createElement('img');
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:calc(1.5 * var(--vw));';
      img.src = artUrl(it.albumart);
      icon.appendChild(img);
    } else {
      icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>';
      if (tiles) plTileLater(icon, it.uri);
    }
    var nm = document.createElement('div');
    nm.className = 'plName'; nm.textContent = it.title || it.name || '';
    row.dataset.az = nm.textContent;                         /* A–Z index beside the playlists (listIndexOn) */
    row.appendChild(icon); row.appendChild(nm);
    var btn = side && side(it);
    if (btn) { btn.addEventListener('click', function(e){ e.stopPropagation(); }); row.appendChild(btn); }
    row.addEventListener('click', function(){ clickFn(it); });
    container.appendChild(row);
  });
}

/* note above the list, like "Tap: … from this track"; a tap opens the Volumio UI (gear -> Volumio) */
function volumioLink(text) {
  var h = listHint(text);
  h.classList.add('listLink');
  h.setAttribute('role', 'button');
  h.addEventListener('click', function(){ openVolumio(); });
  return h;
}

/* ---------- Tile of artist photos instead of the playlist icon ---------- */
/* Artists by frequency: 1 image, 2–3 artists two halves, 4 or more four quarters. Photos from the tag service (Deezer),
   if one is missing, the cover of a track by that artist. Playlists are read only once their row is visible,
   one after another; the result stays stored in the browser for a day. */
var PL_TILE_TTL = 86400000, plTileQueue = [], plTileBusy = false, plTileSeen = null;

function plTileArtists(tracks) {
  var count = {}, name = {}, art = {};
  tracks.forEach(function(t){
    var a = String(t.artist || '').split(/\s+(?:feat\.?|ft\.?|featuring|with)\s+|\s*[,;\/]\s*/i)[0].trim();
    if (!a) return;
    var k = a.toLowerCase();
    count[k] = (count[k] || 0) + 1;
    if (!name[k]) name[k] = a;
    if (!art[k] && t.albumart) art[k] = t.albumart;
  });
  return Object.keys(count).sort(function(x, y){ return count[y] - count[x]; }).slice(0, 4)
    .map(function(k){ return {name: name[k], art: art[k] || ''}; });
}

function plTileDraw(icon, artists) {
  if (!artists || !artists.length) return;
  var list = artists.length >= 4 ? artists.slice(0, 4) : artists.length >= 2 ? artists.slice(0, 2) : artists.slice(0, 1);
  while (icon.firstChild) icon.removeChild(icon.firstChild);
  icon.className = 'plIcon plTile n' + list.length;
  list.forEach(function(a){
    var img = document.createElement('img');
    img.alt = '';
    img.addEventListener('error', function once(){
      img.removeEventListener('error', once);
      if (a.art) img.src = artUrl(a.art);
    });
    img.src = (typeof TAGS !== 'undefined' ? TAGS + '/artistimage?name=' + encodeURIComponent(a.name) : artUrl(a.art));
    icon.appendChild(img);
  });
}

function plTileCache(uri, val) {
  try {
    var all = JSON.parse(localStorage.getItem('plTiles') || '{}');
    if (val === undefined) { var c = all[uri]; return c && Date.now() - c.at < PL_TILE_TTL ? c.artists : null; }
    all[uri] = {at: Date.now(), artists: val};
    localStorage.setItem('plTiles', JSON.stringify(all));
  } catch (e) { return null; }
}

function plTileNext() {
  if (plTileBusy || !plTileQueue.length) return;
  var job = plTileQueue.shift();
  plTileBusy = true;
  player.browse(job.uri).then(function(j){
    var tracks = browseItems(j).filter(function(it){ return it.uri && !/^folder/.test(it.type || ''); });
    var artists = plTileArtists(tracks);
    plTileCache(job.uri, artists);
    plTileDraw(job.icon, artists);
  }).catch(function(){}).then(function(){ plTileBusy = false; plTileNext(); });
}

function plTileLater(icon, uri) {
  if (!uri) return;
  var cached = plTileCache(uri);
  if (cached) return plTileDraw(icon, cached);
  function go() { plTileQueue.push({icon: icon, uri: uri}); plTileNext(); }
  if (!window.IntersectionObserver) return go();
  if (!plTileSeen) plTileSeen = new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if (!en.isIntersecting) return;
      plTileSeen.unobserve(en.target);
      en.target._plGo();
    });
  });
  icon._plGo = go;
  plTileSeen.observe(icon);
}

listIndexOn(playlistResults);                                /* # 0-9 A … Z at the right edge (listrows.js) */
function loadPlaylists() {
  while (playlistResults.firstChild) playlistResults.removeChild(playlistResults.firstChild);
  var hint = document.createElement('div');
  hint.className = 'plHint'; hint.textContent = T('pl.loading');
  playlistResults.appendChild(hint);

  player.browse('playlists')
    .then(function(j){
      var items = (j && j.navigation && j.navigation.lists && j.navigation.lists[0])
                  ? j.navigation.lists[0].items : [];
      renderPlList(items, playlistResults, function(pl){
        openBrowse({kind:'playlist', name:pl.title || pl.name || '', uri:pl.uri, service:pl.service || 'mpd'});   /* playlist tracks; back arrow leads here */
      }, true, player.kind === 'mpd' ? null : T('pl.manageHint'));   /* the hint opens the Volumio UI */
      if (typeof plNewRow === 'function') plNewRow(playlistResults);   /* without Volumio: "New playlist" (playlists.js) */
      if (typeof plDecorate === 'function') plDecorate(items, playlistResults);   /* without Volumio: pen per own playlist */
      if (typeof smartDecorate === 'function') smartDecorate(items, playlistResults);   /* rules of the Smart Playlists plugin */
    }).catch(function(){
      while (playlistResults.firstChild) playlistResults.removeChild(playlistResults.firstChild);
      var err = document.createElement('div');
      err.className = 'plHint'; err.textContent = T('pl.loadError');
      playlistResults.appendChild(err);
    });
}

/* station logos from the tag service (stored on the player) instead of the icon; without a logo the previous display stays */
/* remember the station name per address: when the station plays, poll.js reports the player's logo under this name (radioLogoLearn) */
function radioNames() { try { return JSON.parse(localStorage.getItem('radioNames') || '{}') || {}; } catch (e) { return {}; } }
function radioLogos(items, container) {
  if (typeof TAGS === 'undefined') return;
  var names = radioNames(), keys;
  items.forEach(function(it){ var n = it.title || it.name || ''; if (it.uri && n) { delete names[it.uri]; names[it.uri] = n; } });
  keys = Object.keys(names);
  keys.slice(0, Math.max(0, keys.length - 500)).forEach(function(k){ delete names[k]; });
  try { localStorage.setItem('radioNames', JSON.stringify(names)); } catch (e) { /* ignore */ }
  var rows = container.querySelectorAll('.plRow');
  items.forEach(function(it, i){
    var icon = rows[i] && rows[i].querySelector('.plIcon'), name = it.title || it.name || '';
    if (!icon || !name) return;
    if (!it.albumart) icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3.24 6.15C2.51 6.43 2 7.17 2 8v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8c0-1.11-.89-2-2-2H8.3l8.26-3.34L15.88 1 3.24 6.15zM7 20a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm13-8h-2v-2h-2v2H4V8h16v4z"/></svg>';   /* radio instead of playlist */
    var a = it.albumart || '', img = new Image(), tid = radioTuneInId(it.uri);
    if (!/^https?:\/\//.test(a) && tid) a = 'https://cdn-profiles.tunein.com/' + tid + '/images/logoq.jpg';   /* TuneIn favorite: logo directly via the station ID */
    img.style.cssText = 'width:100%;height:100%;object-fit:contain;border-radius:calc(1.5 * var(--vw));background:#fff;';
    img.onload = function(){ while (icon.firstChild) icon.removeChild(icon.firstChild); icon.appendChild(img); };
    img.src = TAGS + '/stationlogo?name=' + encodeURIComponent(name) + (/^https?:\/\//.test(a) ? '&url=' + encodeURIComponent(a) : '');
  });
}

/* With Volumio its stations alphabetically (Volumio gives them in the order they were added); without Volumio the own
   order (moved with the handle, new ones on top, tags/mpdlists.js). Back/forward on the radio follow it too. */
function radioSort(items) {
  if (typeof player !== 'undefined' && player.kind === 'mpd') return items.slice();
  return items.slice().sort(function(a, b){
    return String(a.title || a.name || '').localeCompare(String(b.title || b.name || ''), undefined, {sensitivity: 'base', numeric: true});
  });
}
/* playing a station (own list or search hit) */
function radioPlay(it) {
  if (queueForInput([{uri: it.uri, title: it.title || it.name || '', albumart: it.albumart || null, service: it.service || 'webradio', type: 'webradio'}])) return;
  player.replaceAndPlay({uri: it.uri, title: it.title || it.name || '', albumart: it.albumart || null, service: it.service || 'webradio'}, true);
  closeAllOverlays();
}
/* small round button at the end of a search hit (add) */
function radioSideBtn(path, title, fn) {
  var b = document.createElement('div');
  b.className = 'plSide'; b.title = title; b.setAttribute('role', 'button');
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + path + '"/></svg>';
  b.addEventListener('click', function(e){ e.stopPropagation(); fn(b); });
  return b;
}
var RADIO_PLUS = 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z';
var radioQuery = '';
/* without Volumio (player.kind 'mpd'): own stations with a search on radio-browser.info above them */
function loadMyRadioMpd() {
  while (radioPanel.firstChild) radioPanel.removeChild(radioPanel.firstChild);
  var form = document.createElement('div'); form.className = 'radioSearch';
  var inp = document.createElement('input');
  inp.type = 'search'; inp.className = 'radioInput'; inp.placeholder = T('radio.searchPh'); inp.value = radioQuery;
  inp.setAttribute('autocapitalize', 'off'); inp.spellcheck = false;
  form.appendChild(inp);
  var hits = document.createElement('div'), mine = document.createElement('div');
  radioPanel.appendChild(form); radioPanel.appendChild(hits); radioPanel.appendChild(mine);
  var own = {};
  function showMine() {
    player.browse('radio/favourites').then(function(j){
      var items = radioSort(browseItems(j));
      own = {}; items.forEach(function(it){ own[it.uri] = true; });
      renderPlList(items, mine, radioPlay, false, items.length ? '' : null);
      /* rows as in every list (listrows.js): ✕ or swipe takes a station out (with Undo), the handle moves it */
      var rows = [].slice.call(mine.querySelectorAll('.plRow'));
      rows.forEach(function(row, i){
        var it = items[i];
        listRemovable(row, T('radio.remove'), function(b){
          b.classList.add('busy');
          player.radioRemove(it.uri).then(function(){
            showMine();
            listUndo(T('list.removed', {name: it.title || it.name || ''}), function(){
              player.radioAdd({title: it.title || it.name || '', uri: it.uri, albumart: it.albumart || '', pos: i}).then(showMine, showMine);
            });
          }).catch(function(){ b.classList.remove('busy'); showToast(T('pl.loadError')); });
        });
        listHandle(row, {index: i, title: T('radio.move'), rows: function(){ return rows; }, move: function(from, to){
          player.radioMove(from, to, items[from].uri).then(showMine, showMine);
        }});
      });
      if (!items.length) { while (mine.firstChild) mine.removeChild(mine.firstChild); var h = document.createElement('div'); h.className = 'plHint'; h.textContent = T('radio.noneYet'); mine.appendChild(h); }
      else { var head = document.createElement('div'); head.className = 'plHint radioHead'; head.textContent = T('radio.mine'); mine.insertBefore(head, mine.firstChild); radioLogos(items, mine); }
    }).catch(function(){
      while (mine.firstChild) mine.removeChild(mine.firstChild);
      var err = document.createElement('div'); err.className = 'plHint'; err.textContent = T('pl.loadError'); mine.appendChild(err);
    });
  }
  var seq = 0;
  function search() {
    var q = inp.value.trim(), my = ++seq;
    radioQuery = q;
    while (hits.firstChild) hits.removeChild(hits.firstChild);
    if (q.length < 2) return;
    var h = document.createElement('div'); h.className = 'plHint'; h.textContent = T('pl.loading'); hits.appendChild(h);
    player.radioSearch(q).then(function(r){
      if (my !== seq) return;
      var list = (r && r.stations) || [];
      var found = list.map(function(st){ return {title: st.title, uri: st.uri, albumart: st.albumart, service: 'webradio'}; });
      renderPlList(found, hits, radioPlay, false, null, function(it){
        if (own[it.uri]) return null;
        return radioSideBtn(RADIO_PLUS, T('radio.add'), function(b){
          player.radioAdd(it).then(function(a){
            if (a && a.ok) { b.parentNode.removeChild(b); showToast(T('radio.added', {name: it.title})); showMine(); }
          });
        });
      });
      var head = document.createElement('div'); head.className = 'plHint radioHead';
      head.textContent = list.length ? T('radio.hits', {n: list.length}) : T('radio.noHits');
      hits.insertBefore(head, hits.firstChild);
      radioLogos(found, hits);
    }).catch(function(){
      if (my !== seq) return;
      while (hits.firstChild) hits.removeChild(hits.firstChild);
      var e = document.createElement('div'); e.className = 'plHint'; e.textContent = T('radio.searchError'); hits.appendChild(e);
    });
  }
  var timer = null;
  inp.addEventListener('input', function(){ clearTimeout(timer); timer = setTimeout(search, 500); });
  inp.addEventListener('keydown', function(e){ if (e.key === 'Enter') { clearTimeout(timer); search(); inp.blur(); } });
  showMine();
  if (radioQuery) search();
}

function loadMyRadio() {
  if (player.kind === 'mpd') return loadMyRadioMpd();
  while (radioPanel.firstChild) radioPanel.removeChild(radioPanel.firstChild);
  var hint = document.createElement('div');
  hint.className = 'plHint'; hint.textContent = T('pl.loading');
  radioPanel.appendChild(hint);

  player.browse('radio/favourites')
    .then(function(j){
      var lists = (j && j.navigation && j.navigation.lists) || [];
      var items = [];
      lists.forEach(function(l){ items = items.concat(l.items || []); });
      items = radioSort(items);
      renderPlList(items, radioPanel, function(it){
        if (queueForInput([{uri: it.uri, title: it.title || it.name || '', albumart: it.albumart || null, service: it.service || 'webradio', type: 'webradio'}])) return;
        player.replaceAndPlay({
          uri:      it.uri,
          title:    it.title || it.name || '',
          albumart: it.albumart || null,
          service:  it.service || 'webradio'
        }, true);
        closeAllOverlays();
      }, false, T('radio.manageHint'));
      radioLogos(items, radioPanel);
    }).catch(function(){
      while (radioPanel.firstChild) radioPanel.removeChild(radioPanel.firstChild);
      var err = document.createElement('div');
      err.className = 'plHint'; err.textContent = T('pl.loadError');
      radioPanel.appendChild(err);
    });
}

/* Tabs 0 Mood Mix (moodmix.js, visible only with the tag service), 1 playlists, 2 radio;
   the last selected one applies again on next opening */
var PL_TABS = [[T('pl.tab.mix'), 'mixBody'], [T('pl.tab.playlists'), 'playlistResults'], [T('pl.tab.radio'), 'radioPanel']];
try { plTabActive = +(localStorage.getItem('plTab') || 0) || 0; } catch (e) { plTabActive = 0; }
function plShowTab(n) {
  if (!(n >= 0 && n < PL_TABS.length)) n = 0;
  if (n === 0 && document.getElementById('plTab0').style.display === 'none') n = 1;
  plTabActive = n;
  PL_TABS.forEach(function(t, i){
    document.getElementById('plTab' + i).classList.toggle('on', i === n);
    document.getElementById(t[1]).style.display = i === n ? 'block' : 'none';
  });
  document.getElementById('plOverlayTitle').textContent = PL_TABS[n][0];
  if (n === 0 && typeof mixRender === 'function') mixRender();
  else if (n === 1) loadPlaylists();
  else if (n === 2) loadMyRadio();
}
PL_TABS.forEach(function(t, i){
  document.getElementById('plTab' + i).addEventListener('click', function(){
    try { localStorage.setItem('plTab', String(i)); } catch (e) { /* ignore */ }
    plShowTab(i);
  });
});

/* ---------- Search ---------- */
document.getElementById('searchTabBar').querySelectorAll('.qTab').forEach(function(t){
  t.addEventListener('click', function(){
    document.getElementById('searchTabBar').querySelectorAll('.qTab').forEach(function(x){
      x.className = 'qTab';
    });
    t.className = 'qTab on';
    searchCat = t.dataset.cat;
    renderSearchResults();
  });
});

/* open the search with this text in this tab (artists, albums, songs), e.g. from an album that has no tracks here */
function searchFor(q, cat) {
  closeAllOverlays();
  overlaySearch.classList.add('on');
  var tab = document.querySelector('#searchTabBar .qTab[data-cat="' + cat + '"]');
  if (tab && searchCat !== cat) tab.click();
  searchInput.value = q;
  paintSearchClear();
  triggerSearch();
}

function triggerSearch() {
  var q = searchInput.value.trim();
  if (q.length < 2 && q !== '*') {                 /* "*": everything (MPD alone: mpdlibrary.js) */
    searchData = streamEmptySearch();
    searchSuggest = null;
    searchSeq++;
    renderSearchResults();
    return;
  }
  doSearch(q);
}

var searchShowLocal = true;     /* "Local" checkbox next to the heading; those of the streaming services: STREAMS[i].show */
var searchSeq = 0;          /* discards answers to outdated searches */
var SEARCH_SLOW_MS = 5000;  /* then the note "Waiting for TIDAL/Qobuz" */
var SEARCH_TIMEOUT_MS = 20000;
var searchSuggest = null;   /* {q, items: [{kind, name, ar}]} "Did you mean …?" from the tag service, only without local hits */

/* "Best matches" from MyVolumio's SuperSearch (Premium only, Volumio 4): a ranked list of tracks from all sources,
   only over the websocket. Volumio answers several times, each time with the whole list so far (done after ~2 s).
   Asked only when Volumio reports Infinity Playback as available (volumioInfinity, autodj.js): without Premium the
   handler has nothing to call. Shown above the normal results, which stay complete. */
var SUPER_MAX = 8;
var SUPER_WAIT_MS = 15000;
var superHits = [], superSeq = 0, superUntil = 0, searchShownSeq = 0;
function superSearchStart(q, seq) {
  superHits = [];
  superSeq = seq;
  if (typeof volumioInfinity === 'undefined' || !volumioInfinity.avail) return;
  superUntil = Date.now() + SUPER_WAIT_MS;
  socket.emit('superSearch', {value: q});
}
socket.on('pushBrowseLibrary', function(d){
  var nav = d && d.navigation;
  if (!nav || !nav.isSearchResult || superSeq !== searchSeq || Date.now() > superUntil) return;
  var items = [];
  (nav.lists || []).forEach(function(l){ (l.items || []).forEach(function(it){ if (it && it.uri && it.type === 'song') items.push(it); }); });
  superHits = items;
  if (searchShownSeq === searchSeq) renderSearchResults();
});
/* source of a hit: null = local (mpd), else the entry in STREAMS; undefined = a service Xplorio does not know */
function superSource(it) {
  if (!it.service || it.service === 'mpd') return null;
  return STREAMS.filter(function(s){ return s.key.test(it.service); })[0];
}
/* hits of the sources ticked next to the heading */
function superVisible() {
  return superHits.filter(function(it){
    var src = superSource(it);
    return src === null ? searchShowLocal : (src ? src.show : true);
  }).slice(0, SUPER_MAX);
}
function superRow(it) {
  var row = document.createElement('div');
  row.className = 'sRow';
  var img = document.createElement('img');
  img.className = 'sCover';
  if (it.albumart) img.src = artUrl(it.albumart);
  var meta = document.createElement('div');
  meta.className = 'sMeta';
  var ti = document.createElement('div');
  ti.className = 'sTitle'; ti.textContent = it.title || '';
  var sub = document.createElement('div');
  sub.className = 'sSub';
  var src = superSource(it);
  sub.textContent = [it.artist || '', src === null ? T('search.local') : (src ? src.name : it.service)].filter(Boolean).join(' · ');
  meta.appendChild(ti); meta.appendChild(sub);
  row.appendChild(img); row.appendChild(meta);
  row.addEventListener('click', function(){ playSearchItem(it, 'song'); closeAllOverlays(); });
  return row;
}

function searchMessage(text) {
  while (searchResults.firstChild) searchResults.removeChild(searchResults.firstChild);
  var hint = document.createElement('div');
  hint.className = 'sHint'; hint.textContent = text;
  searchResults.appendChild(hint);
}

/* nothing found locally: ask the tag service for similar artist and album names (typos, accents, "The") */
function searchSuggestAsk(q, seq) {
  if (searchData.artists.length || searchData.albums.length || searchData.songs.length || typeof tagGetJson !== 'function') return;
  tagGetJson('/suggest?q=' + encodeURIComponent(q)).then(function(r){
    if (seq !== searchSeq || !r || !r.ok || !r.items || !r.items.length) return;
    /* the name contains the term: a real hit Volumio's search missed (albums without AlbumArtist tag); a typo: a suggestion */
    var typos = [];
    r.items.forEach(function(it){
      if (!it.exact) return typos.push(it);
      if (it.kind === 'artist') searchData.artists.push({type: 'folder', service: 'mpd', title: it.name, uri: 'artists://' + encodeURIComponent(it.name)});
      else if (it.dir) searchData.albums.push({type: 'folder', service: 'mpd', title: it.name, artist: it.ar || '', uri: 'music-library/' + it.dir,
                                               albumart: typeof histAlbumArt === 'function' ? histAlbumArt(it.ar, it.name, it.dir) : ''});
    });
    searchSuggest = typos.length ? {q: q, items: typos} : null;
    renderSearchResults();
  }).catch(function(){ /* without tag service: no suggestions */ });
}

function searchSuggestRow() {
  if (!searchShowLocal || !searchSuggest || searchSuggest.q !== searchQuery) return;
  var box = document.createElement('div');
  box.className = 'sSuggest';
  box.appendChild(document.createTextNode(T('search.didYouMean')));
  var chips = document.createElement('div');
  chips.className = 'mxChips';
  searchSuggest.items.forEach(function(it){
    var c = document.createElement('span');
    c.className = 'mxChip mxSmall';
    c.textContent = it.kind === 'album' && it.ar ? it.name + ' · ' + it.ar : it.name;
    c.addEventListener('click', function(){
      var tab = document.querySelector('#searchTabBar .qTab[data-cat="' + (it.kind === 'album' ? 'albums' : 'artists') + '"]');
      if (tab && searchCat !== tab.dataset.cat) tab.click();
      searchInput.value = it.name;
      triggerSearch();
    });
    chips.appendChild(c);
  });
  box.appendChild(chips);
  searchResults.appendChild(box);
}

function doSearch(q) {
  searchQuery = q;
  searchSuggest = null;
  var seq = ++searchSeq;
  searchMessage(T('search.searching'));
  superSearchStart(q, seq);
  if (typeof vinylSearch === 'function') vinylSearch(q, seq);   /* own records (vinyl.js) */
  var slow = setTimeout(function(){ if (seq === searchSeq) searchMessage(streamsOn().length ? T('search.slowWaiting', {services: streamNames()}) : T('search.slow')); }, SEARCH_SLOW_MS);
  withTimeout(player.search(q), SEARCH_TIMEOUT_MS)
    .then(function(j){
      clearTimeout(slow);
      if (seq !== searchSeq) return;
      searchData = streamSplitSearch((j && j.navigation && j.navigation.lists) || [], q);
      searchShownSeq = seq;
      renderSearchResults();
      searchSuggestAsk(q, seq);
    }).catch(function(){
      clearTimeout(slow);
      if (seq !== searchSeq) return;
      searchMessage(streamsOn().length ? T('search.noAnswerStreams', {services: streamNames()}) : T('search.noAnswer'));
    });
}

/* pictures of the search rows only once the row comes into view: "*" lists the whole library, and every cover at once
   made MPD read thousands of pictures from the disk (load spikes, dropouts on an old Mac) */
var searchImgSeen = null;
function searchLazySrc(img, src) {
  if (!src) return;
  if (!window.IntersectionObserver) { img.src = src; return; }
  if (!searchImgSeen) searchImgSeen = new IntersectionObserver(function(entries){
    entries.forEach(function(en){
      if (!en.isIntersecting) return;
      searchImgSeen.unobserve(en.target);
      en.target.src = en.target._lazySrc;
    });
  }, {rootMargin: '400px 0px'});
  img._lazySrc = src;
  searchImgSeen.observe(img);
}
/* a local artist: the photo from the tag service (Deezer), as in the history; Volumio's artist address
   (/albumart?web=<artist>/large&icon=users) has no picture without Volumio */
function searchArtistLocal(it) {
  return (!it.service || it.service === 'mpd') && /^artists:\/\//.test(it.uri || '') && typeof artistImgUrl === 'function' && typeof TAGS !== 'undefined' && TAGS;
}

listIndexOn(searchResults);                                  /* # 0-9 A … Z beside "*" (rows with data-az, listrows.js) */

function searchRow(it, stream) {
  var row = document.createElement('div');
  row.className = 'sRow';
  var img = document.createElement('img');
  img.className = 'sCover';
  if (searchArtistLocal(it)) { img.className += ' hRound'; searchLazySrc(img, artistImgUrl(it.title || it.name || '')); }
  else if (it.albumart) searchLazySrc(img, artUrl(it.albumart));
  var meta = document.createElement('div');
  meta.className = 'sMeta';
  var ti = document.createElement('div');
  ti.className = 'sTitle'; ti.textContent = it.title || it.name || '';
  var sub = document.createElement('div');
  sub.className = 'sSub';
  sub.textContent = searchCat === 'artists' ? '' : (it.artist || it.album || '');
  meta.appendChild(ti);
  if (sub.textContent) meta.appendChild(sub);
  row.appendChild(img); row.appendChild(meta);
  if (searchCat === 'songs' && !stream) {                   /* local track: edit tags */
    var pen = tagTrackButton(it);
    if (pen) row.appendChild(pen);
  }
  if (searchCat === 'artists' && !stream && (it.title || it.name)) {   /* local artist: tags of all their tracks */
    var name = it.title || it.name;
    row.appendChild(tagPenButton('tagEditMini', T('tag.editArtist'), function(){ openArtistEditor(name); }));
  }
  if (searchCat === 'albums' && !stream) {                  /* local album: tags of all tracks */
    var apen = tagAlbumButton(it);
    if (apen) row.appendChild(apen);
  }
  row.addEventListener('click', function(){
    if (searchCat === 'songs') { playSearchItem(it); closeAllOverlays(); return; }
    if (searchCat === 'artists') {
      openBrowse({kind:'artist', artist:it.title || it.name || '', uri:stream ? it.uri : undefined});
      return;
    }
    openBrowse({kind:'album', artist:it.artist || '', album:it.title || it.name || '', uri:it.uri,
                albumart:it.albumart, service:it.service});          /* back arrow leads to the search */
  });
  return row;
}

function streamNames() { return streamsOn().map(function(s){ return s.name; }).join('/'); }

function renderSearchResults() {
  if (searchCat === 'genres' && typeof genreSearch === 'function') return genreSearch();     /* genre.js */
  while (searchResults.firstChild) searchResults.removeChild(searchResults.firstChild);
  searchSuggestRow();
  var list = searchShowLocal ? (searchData[searchCat] || []) : [];
  var parts = streamsOn().filter(function(s){ return s.show; }).map(function(s){
    return {s: s, list: (searchData.stream && searchData.stream[s.id] && searchData.stream[s.id][searchCat]) || []};
  }).filter(function(p){ return p.list.length; });
  var supers = searchQuery && superSeq === searchSeq ? superVisible() : [];
  var vinylRows = typeof vinylSearchRows === 'function' ? vinylSearchRows() : [];

  if (!list.length && !parts.length && !supers.length && !vinylRows.length) {
    if (!searchQuery && typeof discoverShow === 'function' && discoverShow()) return;     /* Discover (discover.js) */
    var hint = document.createElement('div');
    hint.className = 'sHint';
    var none = !searchShowLocal && !streamsOn().some(function(s){ return s.show; }) && !(typeof vinylOn === 'function' && vinylOn() && searchShowVinyl);
    hint.textContent = none ? T('search.pickSource', {services: streamsOn().map(function(s){ return s.name; }).join(T('search.or'))})
                     : (searchQuery ? T('search.noResults') : T('search.minChars'));
    searchResults.appendChild(hint);
    return;
  }

  if (supers.length) {
    var bh = document.createElement('div');
    bh.className = 'infoSection'; bh.textContent = T('search.best');
    searchResults.appendChild(bh);
    supers.forEach(function(it){ searchResults.appendChild(superRow(it)); });
  }

  if (list.length) {
    var lh = document.createElement('div');
    lh.className = 'infoSection'; lh.textContent = T('search.local');
    searchResults.appendChild(lh);
  }
  var genreRows = [];
  list.forEach(function(it){
    var row = searchRow(it, false);
    if (searchQuery === '*') row.dataset.az = it.title || it.name || '';   /* "*": whole library, A–Z index beside it */
    searchResults.appendChild(row);
    if (searchCat === 'albums') genreRows.push({row: row, uri: it.uri, album: it.title || it.name || '', artist: it.artist || ''});
  });
  if (genreRows.length && typeof genreDecorate === 'function') genreDecorate(genreRows);
  if (vinylRows.length) {                                   /* own records (vinyl.js): after the local hits */
    var vh = document.createElement('div');
    vh.className = 'infoSection'; vh.textContent = T('vinyl.source');
    searchResults.appendChild(vh);
    vinylRows.forEach(function(r){ searchResults.appendChild(r); });
  }
  parts.forEach(function(p){
    var hd = document.createElement('div');
    hd.className = 'infoSection'; hd.textContent = p.s.name;
    searchResults.appendChild(hd);
    p.list.forEach(function(it){ searchResults.appendChild(searchRow(it, true)); });
  });

  var hint = document.createElement('div');
  hint.className = 'sHint'; hint.textContent = searchCat === 'songs' ? T('search.tapPlay') : T('search.tapOpen');
  searchResults.appendChild(hint);
}

function playSearchItem(it, type) {
  type = type || (searchCat === 'songs' ? 'song' : 'folder');
  playItems([{uri: it.uri, service: it.service || 'mpd', type: type, title: it.title || it.name || '', artist: it.artist || '', album: it.album || ''}], true);
}

searchInput.addEventListener('keydown', function(e){
  if (e.key === 'Enter') { e.preventDefault(); searchInput.blur(); triggerSearch(); }
});
document.getElementById('searchGoBtn').addEventListener('click', triggerSearch);


streamsApply();
document.getElementById('srcLocal').addEventListener('change', function(){ searchShowLocal = this.checked; renderSearchResults(); });
STREAMS.forEach(function(s){
  var box = document.getElementById('src' + streamCap(s));
  if (box) box.addEventListener('change', function(){ s.show = this.checked; renderSearchResults(); });
});

/* x in the search field: clear input */
var searchClear = document.getElementById('searchClear');
function paintSearchClear() { searchClear.style.display = searchInput.value ? 'block' : 'none'; }
searchInput.addEventListener('input', paintSearchClear);
searchClear.addEventListener('click', function(){
  searchInput.value = '';
  paintSearchClear();
  searchSeq++;                                  /* discard the running search */
  searchQuery = '';
  searchData = streamEmptySearch();
  renderSearchResults();
  searchInput.focus();
});
