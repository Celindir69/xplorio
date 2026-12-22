/* Page "Art" (gear menu, and the palette button at the top right): Xplorio Art on the TV.
   Sets only the wished state in the tag service (GET/POST /art, tags/art.js); the TV window of Xplorio.app and every
   open art page (web/art.html) follow it live. While the page is open it listens to GET /art/events, so the status of
   the TV (running, no screen, program not connected) stays current. The button at the top right is lit while Art is on.
   Classic script, shared global scope; see xplorio.html for load order. */
var overlayArt = document.getElementById('overlayArt');
var artBody = document.getElementById('artBody');
var btnArt = document.getElementById('btnArt');
var artData = null, artSeq = 0, artMsg = '', artEs = null;
var ART_WORLDS = ['auto', 'fluid', 'geometric', 'particles', 'landscape', 'album', 'pieces', 'depth', 'ink', 'aurora', 'topo', 'glass', 'brush', 'fire', 'fractal'];
var ART_SCENES = ['auto', 'plain', 'mountains', 'city', 'beach', 'camp', 'road'];

function openArt() {
  closeAllOverlays();
  overlayArt.classList.add('on');
  artSeq++; artMsg = '';
  if (!artData) { while (artBody.firstChild) artBody.removeChild(artBody.firstChild); artBody.appendChild(browseNote(T('hist.loading'))); }
  else artRender();
  artLoad();
  artListen(true);
}
function artClosed() { artSeq++; artListen(false); }
function artLoad() {
  var seq = artSeq;
  return tagGetJson('/art').then(function(r){
    if (!r || !r.ok) throw new Error('no data');
    artData = r; artButton();
    if (seq === artSeq && overlayArt.classList.contains('on')) artRender();
  }).catch(function(){
    if (seq === artSeq && overlayArt.classList.contains('on') && !artData) { artMsg = T('art.offline'); artRender(); }
  });
}
function artListen(on) {
  if (!on) { if (artEs) { artEs.close(); artEs = null; } return; }
  if (artEs || typeof EventSource !== 'function' || typeof TAGS === 'undefined') return;
  artEs = new EventSource(TAGS + '/art/events');
  artEs.addEventListener('state', function(e){
    var r;
    try { r = JSON.parse(e.data); } catch (x) { return; }
    artData = r; artButton();
    if (overlayArt.classList.contains('on')) artRender();
    artViewTell();
  });
}
/* the picture in "view here" gets the settings from here (no second connection, see web/js/art.js EMBED) */
function artViewTell() {
  var fr = artView && artView.querySelector('iframe');
  if (fr && fr.contentWindow && artData) { try { fr.contentWindow.postMessage({type: 'xplorio-art-state', info: artData}, location.origin); } catch (e) { /* closed */ } }
}
function artSet(body) {
  if (!artData) return;
  Object.keys(body).forEach(function(k){ artData.state[k] = body[k]; });   /* show it at once */
  artMsg = ''; artButton(); artRender(); artViewTell();
  tagPostJson('/art', body).then(function(r){
    if (r && r.ok) artData = r; else artMsg = T('art.error');
    artButton(); if (overlayArt.classList.contains('on')) artRender();
    artViewTell();
  }).catch(function(){ artMsg = T('art.error'); artRender(); });
}
/* button at the top right: shown once the tag service knows Art, lit while it is on */
function artButton() {
  if (!btnArt) return;
  btnArt.style.display = artData ? '' : 'none';
  btnArt.classList.toggle('on', !!(artData && artData.state && artData.state.on));
}

function artChips(list, cur, label, fn) {
  var box = histEl('div', 'mxChips');
  list.forEach(function(v){
    var c = histEl('div', 'mxChip mxSmall' + (v === cur ? ' on' : ''), label(v));
    c.addEventListener('click', function(){ if (v !== cur) fn(v); });
    box.appendChild(c);
  });
  return box;
}
/* the TV: status from what Xplorio.app reports (POST /art/seen, renderer "mac") */
function artTvStatus(d) {
  var mac = (d.renderers || []).filter(function(r){ return r.id === 'mac'; })[0];
  if (!mac) return {text: T(d.state.on ? 'art.st.noapp' : 'art.st.noappOff'), warn: d.state.on};
  if (mac.status === 'nodisplay') return {text: T('art.st.nodisplay'), warn: true};
  if (mac.status === 'error') return {text: T('art.st.error'), warn: true};
  if (mac.status === 'running') return {text: mac.detail ? T('art.st.running', {screen: mac.detail}) : T('art.st.runningPlain'), warn: false};
  return {text: T(d.state.on ? 'art.st.starting' : 'art.st.ready'), warn: false};
}

function artRender() {
  while (artBody.firstChild) artBody.removeChild(artBody.firstChild);
  var grid = histEl('div', 'syGridBox');
  artBody.appendChild(grid);
  if (!artData) { grid.appendChild(histEl('div', 'syNote', artMsg || T('hist.loading'))); return; }
  var s = artData.state;

  var tv = sysCard(T('art.tv'), 'syWide');
  if (artData.tv === false) {                              /* Windows, Linux, Volumio: no TV window, a browser at the TV instead */
    var url = location.protocol + '//' + location.host + '/web/art.html';
    tv.appendChild(histEl('div', 'syNote', T('art.tvNone')));
    var link = histEl('a', 'syPath', url);        /* opens Art in a new tab; selectable for copying */
    link.href = url; link.target = '_blank'; link.rel = 'noopener';
    tv.appendChild(link);
    if (artMsg) tv.appendChild(histEl('div', 'syNote artWarn', artMsg));
    grid.appendChild(tv);
  } else {
  tv.appendChild(artChips([false, true], s.on, function(v){ return T(v ? 'art.on' : 'art.off'); }, function(v){ artSet({on: v}); }));
  var st = artTvStatus(artData), stEl = histEl('div', 'syNote' + (st.warn ? ' artWarn' : ''), st.text);
  tv.appendChild(stEl);
  if (artMsg) tv.appendChild(histEl('div', 'syNote artWarn', artMsg));
  grid.appendChild(tv);
  }

  var wc = sysCard(T('art.world'), 'syWide'), tiles = histEl('div', 'artTiles');
  ART_WORLDS.forEach(function(w){
    var tl = histEl('div', 'artTile' + (w === s.world ? ' on' : ''));
    var img = document.createElement('img');
    img.src = 'web/icons/art/' + w + '.jpg'; img.alt = ''; img.loading = 'lazy';
    tl.appendChild(img);
    tl.appendChild(histEl('div', 'artTileName', T('art.w.' + w)));
    tl.appendChild(histEl('div', 'artTileSub', T('art.w.' + w + 'Sub')));
    tl.addEventListener('click', function(){ if (w !== s.world) artSet({world: w}); });
    tiles.appendChild(tl);
  });
  wc.appendChild(tiles);
  grid.appendChild(wc);

  if (s.world === 'auto') {
    wc.appendChild(histEl('div', 'syNote', T('art.w.autoNote')));
    wc.appendChild(artChips(['album', 'track'], s.autoPer || 'album', function(v){ return T('art.per.' + v); }, function(v){ artSet({autoPer: v}); }));
    wc.appendChild(histEl('div', 'syNote', T('art.per.note')));
    var skip = s.autoSkip || [], box = histEl('div', 'mxChips');   /* worlds "auto" may choose: tap to leave one out */
    wc.appendChild(histEl('div', 'syNote', T('art.w.autoPick')));
    ART_WORLDS.forEach(function(w){
      if (w === 'auto') return;
      var on = skip.indexOf(w) < 0, c = histEl('div', 'mxChip mxSmall' + (on ? ' on' : ''), T('art.w.' + w));
      c.addEventListener('click', function(){
        var next = on ? skip.concat([w]) : skip.filter(function(x){ return x !== w; });
        if (next.length >= ART_WORLDS.length - 1) return;   /* at least one world stays */
        artSet({autoSkip: next});
      });
      box.appendChild(c);
    });
    wc.appendChild(box);
  }
  if (s.world === 'landscape' || s.world === 'auto') {
    var sc = sysCard(T('art.scene'), 'syWide');
    sc.appendChild(artChips(ART_SCENES, s.scene, function(v){ return T('art.sc.' + v); }, function(v){ artSet({scene: v}); }));
    if (s.scene === 'auto') sc.appendChild(histEl('div', 'syNote', T('art.sc.autoNote')));
    grid.appendChild(sc);
  }
  var dy = sysCard(T('art.dyn'));
  dy.appendChild(artChips(['calm', 'balanced', 'intense'], s.dyn, function(v){ return T('art.d.' + v); }, function(v){ artSet({dyn: v}); }));
  grid.appendChild(dy);
  var mo = sysCard(T('art.mode'));
  mo.appendChild(artChips(['live', 'independent'], s.mode, function(v){ return T('art.m.' + v); }, function(v){ artSet({mode: v}); }));
  mo.appendChild(histEl('div', 'syNote', T(s.mode === 'live' ? 'art.m.liveNote' : 'art.m.independentNote')));
  grid.appendChild(mo);
  var ti = sysCard(T('art.titleShow'));
  ti.appendChild(artChips([false, true], s.title, function(v){ return T(v ? 'art.on' : 'art.off'); }, function(v){ artSet({title: v}); }));
  grid.appendChild(ti);
  var ly = sysCard(T('art.lyrics'));
  ly.appendChild(artChips([false, true], !!s.lyrics, function(v){ return T(v ? 'art.on' : 'art.off'); }, function(v){ artSet({lyrics: v}); }));
  if (s.lyrics) ly.appendChild(artChips(['line', 'verse'], s.lyrMove || 'line', function(v){ return T('art.ly.' + v); }, function(v){ artSet({lyrMove: v}); }));
  ly.appendChild(histEl('div', 'syNote', T('art.lyricsNote')));
  grid.appendChild(ly);

  var pf = sysCard(T('art.perf'));   /* lighter = less work for old graphics (Mac mini HD 3000) */
  pf.appendChild(histEl('div', 'syNote', T('art.perf.fps')));
  pf.appendChild(artChips([20, 24, 30], s.fps || 24, function(v){ return v + ' fps'; }, function(v){ artSet({fps: v}); }));
  pf.appendChild(histEl('div', 'syNote', T('art.perf.res')));
  pf.appendChild(artChips([640, 800, 960, 1280], s.width || 800, function(v){ return Math.round(v * 9 / 16) + 'p'; }, function(v){ artSet({width: v}); }));
  pf.appendChild(histEl('div', 'syNote', T('art.perf.note')));
  grid.appendChild(pf);

  var here = sysCard(T('art.here'));
  var b = histEl('button', 'mxChip mxSmall', T('art.hereBtn'));
  b.addEventListener('click', artViewOpen);
  here.appendChild(b);
  here.appendChild(histEl('div', 'syNote', T('art.hereNote')));
  grid.appendChild(here);
}

/* "View here": the picture as a layer over Xplorio (an iframe), not as another page: leaving the page would stop the
   playback on this device (stream output on the phone), and the home-screen app has no tabs to go back to.
   The close button inside the picture (web/js/art.js) asks for closing with postMessage */
var artView = null;
function artViewOpen() {
  if (artView) return;
  artView = document.createElement('div');
  artView.id = 'artView';
  var fr = document.createElement('iframe');
  fr.src = 'web/art.html';
  fr.setAttribute('allow', 'fullscreen');
  fr.setAttribute('allowfullscreen', '');
  fr.addEventListener('load', function(){                  /* names in the chosen language, for the label on a swipe */
    var names = {};
    ART_WORLDS.forEach(function(w){ names[w] = T('art.w.' + w); });
    ART_SCENES.forEach(function(sc){ names['sc.' + sc] = T('art.sc.' + sc); });
    try { fr.contentWindow.postMessage({type: 'xplorio-art-names', names: names}, location.origin); } catch (e) { /* closed meanwhile */ }
  });
  artView.appendChild(fr);
  document.body.appendChild(artView);
  document.body.classList.add('artViewOn');   /* the page below rests while the picture covers it (memory on phones) */
  if (typeof vuUpdate === 'function') vuUpdate();   /* its meters stop their stream: one connection less */
}
function artViewClose() {
  if (!artView) return;
  var fr = artView.querySelector('iframe');
  if (fr) fr.src = 'about:blank';                          /* stops drawing and the spectrum at once */
  artView.parentNode.removeChild(artView);
  document.body.classList.remove('artViewOn');
  if (typeof vuUpdate === 'function') vuUpdate();
  artView = null;
}
window.addEventListener('message', function(e){
  if (e.origin !== location.origin) return;
  if (e.data === 'xplorio-art-close') artViewClose();
  else if (e.data && e.data.type === 'xplorio-art-hello') artViewTell();          /* the picture has started */
  else if (e.data && e.data.type === 'xplorio-art-set' && e.data.body) artSet(e.data.body);   /* a swipe in the picture */
});

document.getElementById('closeArt').addEventListener('click', function(){ artClosed(); navClose(); });
document.getElementById('artBack').addEventListener('click', function(){ artClosed(); navBackOrMenu(); });
if (btnArt) btnArt.addEventListener('click', function(){ if (overlayArt.classList.contains('on')) { artClosed(); closeAllOverlays(); } else openArt(); });
/* the button: once at the start, then every 30 s while the page is visible (another device may switch Art) */
if (typeof TAGS !== 'undefined') {
  artLoad();
  setInterval(function(){ if (!document.hidden && !artEs) artLoad(); }, 30000);
}
