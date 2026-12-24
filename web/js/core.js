/* Basics: elements, state, time display, requests (plugin, discography, Last.fm)
   Classic script, shared global scope; see xplorio.html for load order. */
/* an artist's name for sorting: without a leading article ("The Beatles" -> "Beatles", "Die Ärzte" -> "Ärzte") */
var ARTIST_ARTICLE = /^(the|die|der|das|les|la|le|el|los|las|il)\s+/i;
function artistSortName(name) { return String(name || '').trim().replace(ARTIST_ARTICLE, '').trim(); }
/* Images that fail to load (missing cover, server gone) stay empty instead of showing the question-mark icon.
   error/load do not bubble, so listen in the capture phase on the document; the space in the row is kept. */
function imgCheck(img) {
  if (img.complete && img.getAttribute('src') && !img.naturalWidth && !artistInitial(img)) img.classList.add('imgFail');
}
document.addEventListener('error', function(e){
  var t = e.target;
  if (t && t.tagName === 'IMG' && !artistInitial(t)) t.classList.add('imgFail');
}, true);
/* round artist pictures without a photo (none found, offline): the initial on a quiet circle instead of an empty space, so
   the rows of artists stay even. true when it took the image over */
function artistInitial(img) {
  var src = img.getAttribute('src') || '';
  var m = /\/artistimage\?name=([^&]*)/.exec(src) || /\/albumart\?web=([^&\/]*)\/[a-z]+&icon=users/.exec(src);   /* tag service; Volumio's address for an artist */
  if (!m || !img.classList.contains('hRound')) return false;
  var name = '';
  try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; }
  var ch = (artistSortName(name).charAt(0) || '?').toUpperCase();
  var esc = ch.replace(/[&<>"']/g, function(c){ return '&#' + c.charCodeAt(0) + ';'; });
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#85858b"/>' +
    '<text x="50" y="50" dy=".35em" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="38" ' +
    'font-weight="500" fill="#fff" fill-opacity=".85">' + esc + '</text></svg>');
  img.classList.remove('imgFail');
  return true;
}
document.addEventListener('load', function(e){
  var t = e.target;
  if (t && t.tagName === 'IMG') t.classList.remove('imgFail');
}, true);
/* errors that occurred before insertion into the document are handled on insertion */
if (window.MutationObserver) new MutationObserver(function(muts){
  muts.forEach(function(m){
    for (var i = 0; i < m.addedNodes.length; i++) {
      var n = m.addedNodes[i];
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'IMG') imgCheck(n);
      else if (n.getElementsByTagName) Array.prototype.forEach.call(n.getElementsByTagName('img'), imgCheck);
    }
  });
}).observe(document.documentElement, {childList: true, subtree: true});

/* alias for lyrics functions */
var body = document.getElementById('lyricsText');
var area = document.getElementById('overlayLyrics').querySelector('.overlayBody');

/* socket: Volumio's socket.io (player.js; with MPD a silent stand-in) */
socket.on('connect', function(){ socket.emit('getUiSettings'); });
/* Language of the Volumio UI: the app adopts it (i18n.js) unless ?lang= or LANGUAGE say otherwise.
   Volumio delivers info texts only in this language; if LANG differs, ask() fetches the texts itself first (infotext.js). */
var volumioLang = langStored().slice(0, 2);
socket.on('pushUiSettings', function(s){
  if (!s || !s.language) return;
  volumioLang = String(s.language).slice(0, 2).toLowerCase();
  if (typeof langFromVolumio === 'function') langFromVolumio(s.language);
});
/* Volumio reports playback errors as a toast (MPD: "Failed to open "alsa"…", "No such device" or Volumio's
   text for it): output device off or busy -> own short notice */
/* Playing while the amplifier is on another input: only fill the queue (items from track 1).
   Starting into the void would keep Volumio's clock running and skip through the tracks. Play on the player input then
   starts the first track (ui.js). true: done, otherwise play as usual */
var queuedForInput = false;
function queueForInput(items) {
  if (typeof amPlayItems === 'function' && amPlayItems(items, false)) return true;   /* "Apple Music" mode (amexport.js) */
  var inp = typeof rotelInput === 'function' ? rotelInput() : null;
  if (!inp) { queuedForInput = false; return false; }
  if (!items || !items.length) return true;
  queuedForInput = true;
  player.clear();
  setTimeout(function(){ player.add(items); }, 300);
  showToast(T('play.queuedInput', {name: inp.name}));
  if (typeof closeAllOverlays === 'function') closeAllOverlays();
  return true;
}
/* play a list (Volumio entries: tracks or folders), the same everywhere: replaces the queue, the first entry plays, the
   rest follows once Volumio has answered (a moment later, otherwise it may land before the queue is cleared) */
function playItems(items, stay) {   /* stay: leave the open overlay (search, check) as it is */
  if (!items || !items.length) return;
  if (!stay && typeof browseOrigin !== 'undefined') browseOrigin = null;   /* playing ends the way back (browse.js) */
  if (queueForInput(items)) return;
  player.replaceAndPlay(items[0]).then(function(){
    if (items.length > 1) setTimeout(function(){ player.add(items.slice(1)); }, 300);
  }).catch(function(){});
  if (!stay && typeof closeAllOverlays === 'function') closeAllOverlays();
}
function audioErrorText(m) {
  var s = String((m && m.message) || '');
  if (!m || m.type !== 'error') return '';
  if (/resource busy|device is busy/i.test(s)) return T('audio.busy');
  /* only the output: "Failed to open" alone is also MPD's message for a missing or unreadable music file */
  if (/alsa|no such device|output device|audio output/i.test(s)) {
    var inp = typeof rotelInput === 'function' ? rotelInput() : null;   /* amplifier on another input: say so */
    return inp ? T('audio.otherInput', {name: inp.name}) : T('audio.unreachable');
  }
  /* music file gone (e.g. deleted or renamed by a sync, MPD's database not yet updated): name the file */
  if (/no such file|failed to (open|decode)/i.test(s)) {
    var f = s.match(/\/([^\/]+?\.[a-z0-9]{2,4})\b/i);
    return T('audio.fileMissing', {name: f ? f[1] : ''}).replace(/:\s*$/, '');
  }
  return '';
}
/* Output device disconnected: Volumio opens a confirmation dialog for it (openModal, title "Kein Audio-Gerät
   verfügbar" or "Das Audiogerät ist nicht verfügbar"; Volumio's texts in German, English, French, Spanish
   and Italian); here just a short notice. Back again: Volumio reports this only for the USB DAC ("USB DAC verbunden")
   and then closes its dialogs. */
var AUDIO_GONE_TITLES = new RegExp('^(' + [
  'kein audio-gerät verfügbar', 'das audiogerät ist nicht verfügbar',
  'no audio output available', 'the selected output device is not available',
  'pas de sortie audio disponible', 'la sortie audio choisie n.est pas disponible',
  'no hay salida de audio disponible', 'el dispositivo de salida seleccionado no está disponible',
  'nessuna uscita audio disponibile', 'l.uscita audio selezionata non è disponibile'].join('|') + ')$', 'i');
var AUDIO_BACK_TITLES = /^(usb dac (verbunden|connected)|(dac )?usb dac connecté|dac usb (conectado|connesso))$/i;
var audioGone = false;
function audioToast(key) { if (typeof showToast === 'function') showToast(T(key)); }
socket.on('pushToastMessage', function(m){
  if (m && m.type === 'success' && AUDIO_BACK_TITLES.test(String(m.title || '').trim())) { audioGone = false; return audioToast('audio.connected'); }
  var t = audioErrorText(m);
  if (t && typeof showToast === 'function') showToast(t);
});
socket.on('openModal', function(m){
  if (!m || !AUDIO_GONE_TITLES.test(String(m.title || '').trim())) return;
  audioGone = true;
  audioToast('audio.disconnected');
});
socket.on('closeAllModals', function(){
  if (audioGone) { audioGone = false; audioToast('audio.connected'); }
});
var pushSeen = 0;                                       /* last pushState: while the socket speaks, poll.js asks less */
player.on('state', function(st){
  pushSeen = Date.now();
  if (typeof stateIn === 'function' && !document.hidden) return stateIn(st);   /* the whole display (poll.js) */
  if (typeof showVolumio === 'function') showVolumio(st);
  if (typeof st.random === 'boolean') { stRandom = st.random; updateCtrlUI(); }
  if (typeof st.repeat === 'boolean') {
    stRepeatMode = st.repeatSingle ? 'one' : (st.repeat ? 'all' : 'off');
    updateCtrlUI();
  }
});

/* Streaming services (streaming.js): enabled according to APP_CONFIG.TIDAL / QOBUZ, 'auto' by Volumio's sources.
   Until the answer arrives, only TIDAL is assumed present (so nothing hangs while loading). */
var appCfg = window.APP_CONFIG || {};
/* EFFECTS 'lite': no blurred cover behind everything and no frosted glass (base.css). Blur costs a lot on older Macs */
if (appCfg.EFFECTS === 'lite') document.documentElement.classList.add('fxLite');
var tidalOn = false;                                   /* shorthand for places that concern TIDAL only */
function streamCap(s) { return s.id.charAt(0).toUpperCase() + s.id.slice(1); }
/* without Volumio: the services the tag service is signed in to (TIDAL, Qobuz, HIGHRESAUDIO) */
function streamMpdSources() {
  fetch(player.base + '/mpd/streams')
    .then(function(r){ return r.json(); })
    .then(function(r){
      streamConfigure(appCfg, ((r && r.on) || []).map(function(id){ return {plugin_name: id}; }));
      streamsApply();
    })
    .catch(function(){});
}
function streamsApply() {
  var root = document.documentElement;
  STREAMS.forEach(function(s){
    root.classList.toggle('no' + streamCap(s), !s.on);         /* hides the service's checkbox in the search */
    var box = document.getElementById('src' + streamCap(s));
    if (box) box.checked = s.show;
  });
  root.classList.toggle('noStream', !streamsOn().length);
  root.classList.toggle('manyStreams', streamsOn().length > 2);
  tidalOn = streamById('tidal').on;
  if (!streamsOn().length && typeof searchShowLocal !== 'undefined') {
    searchShowLocal = true;
    document.getElementById('srcLocal').checked = true;
  }
}
streamConfigure(appCfg, null);
if (player.kind === 'mpd') {                           /* no Volumio: the services the tag service is signed in to (tags/tidal/, qobuz/, hra/) */
  streamConfigure(appCfg, []);
  if (streamNeedsSources(appCfg)) streamMpdSources();
} else if (streamNeedsSources(appCfg)) {
  socket.on('pushBrowseSources', function(list){ streamConfigure(appCfg, list || []); streamsApply(); });
  socket.emit('getBrowseSources');
}
streamsApply();

function fmtTime(s) {
  s = Math.floor(s || 0);
  var m = Math.floor(s / 60); s = s % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

var bg       = document.getElementById('bg');
var cover    = document.getElementById('cover');
/* non-square covers (e.g. a landscape photo): class on the frame so the image fits the square */
cover.addEventListener('load', function(){
  var r = cover.naturalHeight ? cover.naturalWidth / cover.naturalHeight : 1, w = cover.parentNode;
  w.classList.toggle('arWide', r > 1.03);
  w.classList.toggle('arTall', r < 0.97);
});
var mTitle   = document.getElementById('mTitle');
var mArtist  = document.getElementById('mArtist');
var mAlbum   = document.getElementById('mAlbum');
var mTech    = document.getElementById('mTech');
var mBadge   = document.getElementById('mBadge');
var seekFill = document.getElementById('seekFill');
var tElapsed = document.getElementById('tElapsed');
var tRemain  = document.getElementById('tRemain');
var playIcon = document.getElementById('playIcon');

var lyricsText       = document.getElementById('lyricsText');
var infoContent      = document.getElementById('infoContent');
var infoTabs         = document.getElementById('infoTabs');
var infoOverlayTitle = document.getElementById('infoOverlayTitle');
var infoOverlayBody  = document.getElementById('infoOverlayBody');

var overlayLyrics    = document.getElementById('overlayLyrics');
var overlayInfo      = document.getElementById('overlayInfo');
var overlayQueue     = document.getElementById('overlayQueue');
var overlayPlaylists = document.getElementById('overlayPlaylists');
var overlaySearch    = document.getElementById('overlaySearch');

var queueList        = document.getElementById('queueList');

var btnLyrics    = document.getElementById('btnLyrics');
var btnInfo      = document.getElementById('btnInfo');
var btnQueue     = document.getElementById('btnQueue');
var btnPlaylists = document.getElementById('btnPlaylists');
var btnSearch    = document.getElementById('btnSearch');

var cRepeat      = document.getElementById('cRepeat');
var cRandom      = document.getElementById('cRandom');
var repeatBadge  = cRepeat.querySelector('.badge');

var playlistResults = document.getElementById('playlistResults');
var radioPanel      = document.getElementById('radioPanel');
var searchInput     = document.getElementById('searchInput');
var searchResults   = document.getElementById('searchResults');

var radioArtist = '';          /* artist from the stream title (web radio only) */
var curRadio    = false;       /* is a web radio playing? */
var curStream   = null;        /* streaming service of the current track (streaming.js), otherwise null */
var lastKey     = '';
var lastLyrKey  = '';
var lastArt     = '';
var lyricLines  = [];
var infoItems   = [];
var infoIdx     = 0;
var curDur      = 0;
var curAlbum    = '';
var curArtist = '';
var curPos      = -1;
var curUri      = '';        /* file or uri and title of the current track (More like this track, browse.js) */
var curTitle    = '';
var curAlbumTitle = '', curAlbumUri = '';   /* album in now playing without "(year)" (genre.js) */
var queueData   = [];
var stRandom    = false;
var stRepeatMode= 'off';
var plTabActive = 1;

var searchData  = streamEmptySearch();
var searchCat   = 'artists';
var searchQuery = '';

/* The UI's Last.fm requests go through the tag service (GET /lastfmapi): the key stays on the player.
   Without the tag service no Last.fm requests; without a (working) key there only artist.getsimilar, which the service
   answers from Deezer/ListenBrainz (service: true).
   -> Promise {key, fetch, service}; empty key = no Last.fm requests */
var LFM_API = 'https://ws.audioscrobbler.com/2.0/';
var lastfmReady = null;
function lastfmAccess() {
  if (lastfmReady) return lastfmReady;
  var direct = {key: '', fetch: fetch.bind(window)};
  if (typeof TAGS === 'undefined') return Promise.resolve(direct);
  lastfmReady = withTimeout(fetch(TAGS + '/health'), 4000).then(function(r){ return r.json(); }).then(function(h){
    if (!h || (!h.lastfm && !h.similar)) return direct;
    return {key: h.lastfm ? 'tags' : '', service: true, fetch: function(u){
      if (u.indexOf(LFM_API) !== 0) return fetch(u);
      return fetch(TAGS + '/lastfmapi?' + u.slice(LFM_API.length + 1).replace(/(^|&)(api_key|format)=[^&]*/g, ''));
    }};
  }, function(){ lastfmReady = null; return direct; });   /* service not reachable (yet): ask again next time */
  return lastfmReady;
}
var similarCache = {};
var similarAllCache = {};       /* artist name -> all names from Last.fm (including those not in the collection) */          /* artist name -> array of found names */

/* ---------- Time display (keeps running by itself between polls) ---------- */
var seekBase = 0, seekStamp = 0, playing = false;

/* only write what has changed: setting the same texts again still forces a new layout */
var shownTime = {el: null, rem: null, fill: null};
function paintTime() {
  if (document.hidden) return;
  var pos = seekBase + (playing ? Date.now() - seekStamp : 0);
  if (curDur) pos = Math.min(pos, curDur * 1000);
  window.currentSeekMs = pos;          /* keeps lyrics flowing smoothly */
  var el = '', rem = '', fill = 0;     /* web radio: no duration */
  if (curDur) {
    el = fmtTime(pos / 1000);
    rem = '-' + fmtTime(Math.max(0, curDur - pos / 1000));
    fill = Math.round(Math.min(1, pos / 1000 / curDur) * 1000) / 1000;
  }
  if (el !== shownTime.el) tElapsed.textContent = shownTime.el = el;
  if (rem !== shownTime.rem) tRemain.textContent = shownTime.rem = rem;
  if (fill !== shownTime.fill) { shownTime.fill = fill; seekFill.style.transform = 'scaleX(' + fill + ')'; }
}
setInterval(paintTime, 250);

/* seek to a position in the song (ms) */
function seekToMs(ms) {
  if (!curDur) return;
  var sec = Math.max(0, Math.min(curDur, Math.ceil(ms / 1000)));
  seekBase = sec * 1000; seekStamp = Date.now();
  paintTime();
  player.seek(sec);
}


/* query value for Volumio's REST API: it decodes uri and query once more than the web server already did,
   so a single encoding breaks on a % in a name ("100% Rock") */
function volumioArg(s) { return encodeURIComponent(encodeURIComponent(s)); }
/* artists:// and albums:// addresses carry their parts encoded, as Volumio itself builds them */
function artistUri(artist) { return 'artists://' + encodeURIComponent(artist); }
function albumUri(artist, album) { return 'albums://' + encodeURIComponent(artist) + '/' + encodeURIComponent(album); }

/* wait at most ms milliseconds for an answer (Volumio/TIDAL sometimes hangs, session timeout) */
function withTimeout(p, ms) {
  return new Promise(function(resolve, reject){
    var t = setTimeout(function(){ reject(new Error('timeout')); }, ms);
    p.then(function(v){ clearTimeout(t); resolve(v); }, function(e){ clearTimeout(t); reject(e); });
  });
}

/* the X used in lists and search fields (the overlays' own X is in the HTML) */
var ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>';

/* dice (random row in Discover, random mix next to "Play all") */
var DICE_SVG = '<svg viewBox="0 0 24 24"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2.5 3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM7.5 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/></svg>';

/* new covers (album editor): time of the last cover change per folder from the tag service (GET /coverstamps). artUrl adds it
   to cover addresses of local folders as v=…: the address changes, the browser loads the new image instead of its copy */
var coverStamps = {}, coverStampsAt = 0;
var coverEmbeddedShown = true;                  /* false: Volumio shows no embedded covers (its setting), only image files */
function coverStampsLoad() {
  if (typeof TAGS === 'undefined' || !TAGS) return Promise.resolve(false);
  coverStampsAt = Date.now();
  return withTimeout(fetch(TAGS + '/coverstamps'), 5000).then(function(r){ return r.json(); }).then(function(j){
    if (!j || !j.stamps || typeof j.stamps !== 'object') return false;
    coverEmbeddedShown = j.embedded !== false;
    var changed = JSON.stringify(j.stamps) !== JSON.stringify(coverStamps);
    coverStamps = j.stamps;
    return changed;
  }).catch(function(){ return false; });
}
/* folder of a cover address: "/albumart?…path=/mnt/USB/A/B(/x.flac)", "/mpd/art?file=USB/A/B/x.flac" -> "USB/A/B" */
function coverDirOf(a) {
  var m = /[?&](path|file)=([^&]*)/.exec(a);
  if (!m) return '';
  var p;
  try { p = decodeURIComponent(m[2].replace(/\+/g, ' ')); } catch (e) { return ''; }
  p = p.replace(/^\/+/, '').replace(/^mnt\//, '').replace(/^music-library\//, '').replace(/\/+$/, '');
  if (m[1] === 'file' || /\.[a-z0-9]{2,5}$/i.test(p)) p = p.replace(/\/[^\/]*$/, '');
  return p;
}
function coverBust(a) {
  if (!a || a.indexOf('data:') === 0 || (a.indexOf('/albumart') < 0 && a.indexOf('/mpd/art') < 0)) return a;
  var d = coverDirOf(a), v = d && coverStamps[d];
  if (!v) return a;
  var base = a.replace(/([?&])v=[^&]*(&|$)/, function(all, p, q){ return q ? p : ''; });
  return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'v=' + Number(v).toString(36);
}

function artUrl(a) {
  if (!a) return '';
  a = coverBust(a);
  if (player.art) a = player.art(a);                        /* MPD alone: covers from the tag service (player.js) */
  return (a.indexOf('http') === 0 || a.indexOf('data:') === 0) ? a : (location.origin + a);   /* data: large input icon (poll.js) */
}

function askVolumio(payload) {
  return withTimeout(fetch('/api/v1/pluginEndpoint', {          /* Volumio 4 without subscription sometimes does not answer at all */
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({endpoint:'metavolumio', data:payload})
  }), 6000).then(function(r){ return r.json(); })
    .then(function(j){
      if (!j || !j.data || !j.data.value) return null;
      if (j.data.type === 'story')   return {kind:'story',   value:j.data.value};
      if (j.data.type === 'credits' && j.data.value.length)
                                     return {kind:'credits', value:j.data.value};
      return null;
    }).catch(function(){ return null; });
}

function askOwn(payload) {                     /* fetch texts ourselves (infotext.js), in language LANG */
  return withTimeout(lastfmAccess().then(function(lf){ return infoFallback(lf.fetch, lf.key, payload.mode, payload.artist, payload.album, LANG); }), 10000)
    .catch(function(){ return null; });
}

/* text for the single track (infotext.js); result cached per track, including "nothing found" (localStorage) */
var TRACKINFO_MAX = 400;
function trackInfoCache() {
  try { return JSON.parse(localStorage.getItem('trackInfo') || '{}'); } catch (e) { return {}; }
}
function askTrack(artist, title) {
  if (typeof infoTrack !== 'function' || !artist || !title) return Promise.resolve(null);
  var k = LANG + '|' + artist.toLowerCase() + '|' + title.toLowerCase(), c = trackInfoCache();
  if (k in c) return Promise.resolve(c[k] ? {kind: 'story', value: c[k]} : null);
  return withTimeout(lastfmAccess().then(function(lf){ return infoTrack(lf.fetch, lf.key, artist, title, LANG); }), 15000).then(function(res){
    c = trackInfoCache();
    c[k] = res ? res.value : 0;
    var keys = Object.keys(c);                                 /* drop oldest first (insertion order) */
    keys.slice(0, Math.max(0, keys.length - TRACKINFO_MAX)).forEach(function(x){ delete c[x]; });
    /* storage full: retry with fewer entries, otherwise the state would stay frozen forever */
    for (var keep = keys.length; keep > 0; keep = Math.floor(keep / 2)) {
      try { localStorage.setItem('trackInfo', JSON.stringify(c)); break; }
      catch (e) { Object.keys(c).slice(0, Math.ceil(keep / 2)).forEach(function(x){ delete c[x]; }); }
    }
    return res;
  }, function(){ return null; });                              /* timeout: do not cache, retry next time */
}

/* Wikipedia article chosen by hand per artist (tag service, wiki-links.json): the search sometimes finds the wrong one
   ("Airbag": the Argentine instead of the Norwegian band). Remembered per artist while the page is open. */
var wikiLinkCache = {};
function wikiTags() { return typeof TAGS !== 'undefined' ? TAGS : ''; }
function wikiLinkGet(artist) {
  var k = String(artist || '').trim().toLowerCase();
  if (!k || !wikiTags() || typeof infoWikiArticle !== 'function') return Promise.resolve('');
  if (k in wikiLinkCache) return Promise.resolve(wikiLinkCache[k]);
  return withTimeout(fetch(wikiTags() + '/wikilink?artist=' + encodeURIComponent(artist)).then(function(r){ return r.json(); }), 3000)
    .then(function(j){ return (wikiLinkCache[k] = (j && j.ok && j.url) || ''); }, function(){ return ''; });
}
/* artist photo from the tag service; with an own Wikipedia link the address differs (the browser keeps photos for 30 days,
   the old one from Deezer would stay otherwise) */
function artistImgUrl(name) {
  var u = wikiLinkCache[String(name || '').trim().toLowerCase()] || '', h = 0;
  for (var i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) | 0;
  return TAGS + '/artistimage?name=' + encodeURIComponent(name) + (u ? '&w=' + (h >>> 0).toString(36) : '');
}
function wikiLinkSet(artist, u) {
  return fetch(wikiTags() + '/wikilink', {method: 'POST', headers: {'Content-Type': 'text/plain;charset=UTF-8'},
                                          body: JSON.stringify({artist: artist, url: u})})
    .then(function(r){ return r.json(); }).then(function(j){
      if (j && j.ok) wikiLinkCache[String(artist).trim().toLowerCase()] = j.url || '';
      return !!(j && j.ok);
    }).catch(function(){ return false; });
}

/* small line under an artist text: "Wrong article?" (set a Wikipedia link) or, with an own link, "Reset";
   done(res) gets the new text after a change. Nothing without the tag service. */
function wikiFixLine(artist, res, done) {
  if (!artist || !wikiTags() || typeof infoWikiParse !== 'function') return null;
  var line = document.createElement('div');
  line.className = 'wikiFix';
  line.style.cssText = 'font-size:.8em;opacity:.6;padding:0 0 2vh;';
  function act(label, fn) {
    var a = document.createElement('a');
    a.href = '#'; a.textContent = label; a.style.cssText = 'color:inherit;text-decoration:underline;margin-right:1em;';
    a.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); fn(); });
    line.appendChild(a);
  }
  function reload() {
    ask({mode: 'storyArtist', artist: artist}).then(function(r){ done(r); });
  }
  function choose() {
    var cur = (res && res.own && wikiLinkCache[String(artist).trim().toLowerCase()]) || '';
    xpPrompt(T('info.wikiAsk', {artist: artist}), cur).then(function(u){
      if (u === null || !String(u).trim()) return;
      var l = infoWikiParse(u);
      if (!l) { xpAlert(T('info.wikiBad')); return; }
      wikiLinkSet(artist, l.url).then(function(ok){ if (ok) reload(); else xpAlert(T('info.wikiFail')); });
    });
  }
  if (res && res.own) {
    act(T('info.wikiChange'), choose);
    act(T('info.wikiReset'), function(){ wikiLinkSet(artist, '').then(function(ok){ if (ok) reload(); }); });
  } else act(T('info.wikiWrong'), choose);
  return line;
}

function ask(payload) {
  if (payload.mode === 'storyArtist' && payload.artist && typeof infoWikiArticle === 'function')
    return wikiLinkGet(payload.artist).then(function(u){
      if (!u) return askAuto(payload);
      return withTimeout(lastfmAccess().then(function(lf){ return infoWikiArticle(lf.fetch, u); }), 10000)
        .catch(function(){ return null; }).then(function(res){ return res || askAuto(payload); });
    });
  return askAuto(payload);
}
function askAuto(payload) {
  var own = /^story/.test(payload.mode) && typeof infoFallback === 'function';
  if (own && volumioLang && volumioLang !== LANG)      /* Volumio delivers another language: fetch ourselves first */
    return askOwn(payload).then(function(res){ return res || askVolumio(payload); });
  return askVolumio(payload).then(function(res){       /* nothing from Volumio (Volumio 4 without subscription): fetch ourselves */
    return (res || !own) ? res : askOwn(payload);
  });
}

function askDiscography(artist) {
  return player.browse(artistUri(artist)).then(function(j){
    var lists = (j && j.navigation && j.navigation.lists) || [];
    var out = [];
    lists.forEach(function(l){
      (l.items || []).forEach(function(it){
        if (it.title && it.uri && it.type === 'folder')
          out.push({title:it.title, uri:it.uri});
      });
    });
    if (!out.length) return null;
    return {kind:'disc', value:out};
  }).catch(function(){ return null; });
}


function loadSimilarArtists(artist) {
  if (similarCache[artist]) return Promise.resolve(similarCache[artist]);
  return lastfmAccess().then(function(lf){
    if (!lf.key && !lf.service) return null;     /* no similar artists without the tag service */
    return lf.fetch(LFM_API + '?method=artist.getsimilar&artist=' + encodeURIComponent(artist) +
                    '&api_key=' + encodeURIComponent(lf.key) + '&format=json&limit=15').then(function(r){ return r.json(); });
  })
    .then(function(j){
      var list = (j && j.similarartists && j.similarartists.artist) || [];
      var names = list.map(function(a){ return a.name; }).filter(function(n){ return n; });
      similarAllCache[artist] = names;
      if (!names.length) { similarCache[artist] = []; return []; }
      var checks = names.map(function(name){
        return player.browse(artistUri(name))
          .then(function(j){
            var lists = (j && j.navigation && j.navigation.lists) || [];
            var hasAlbums = lists.some(function(l){ return (l.items||[]).length > 0; });
            return hasAlbums ? name : null;
          }).catch(function(){ return null; });
      });
      return Promise.all(checks).then(function(results){
        var matched = results.filter(function(n){ return n; });
        similarCache[artist] = matched;
        return matched;
      });
    }).catch(function(){ similarCache[artist] = []; return []; });
}
