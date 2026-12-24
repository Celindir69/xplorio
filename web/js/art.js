/* Xplorio Art (web/art.html): a large generative picture for the TV, styles "fluid", "geometric", "particles", "landscape", "album",
   "ink" (ink in water), "aurora", "topo" (sound relief), "glass" (light through glass), "brush" (brushwork).
   Live: colors from the cover, character from Essentia (energy, BPM, mood), the moment from the spectrum of the
   VU meter (GET /vu?spec=1 of the tag service, the same reader the meters use, so no second fifo reader).
   Without music (paused, stopped, or ?mode=independent): the same picture slowly on its own, with calm palettes,
   no invented audio. The picture is drawn here on the device (WebGL, Canvas 2D as fallback), nothing is streamed.

   Load: the Mac mini plays the music, so the picture is drawn small (at most ?width=800 pixels wide by default) and scaled up,
   at most ?fps=24 (both also set on the page "Art"), and smaller still while the frames come late. The spectrum is only asked for while music plays;
   the tag service then switches the fifo output on, and off again 5 s after the last listener.

   Address options: style=auto|fluid|geometric|particles|landscape|album|ink|aurora|topo|glass|brush, scene=plain|mountains|city|beach|camp|auto (landscape only; auto:
   by energy and mood, chosen once per album), mode=live|independent, dyn=calm|balanced|intense, title=0 (no artist/title on a track change),
   lyrics=1|verse (the current line of synchronized lyrics; each line or each verse at another place), stats=1 (measurements at the top left; key S); a tap shows a close button (back to Xplorio), width=…, fps=…, target=mac (Xplorio.app's TV window: only shown
   while Art is on). Double click or key F: full screen. Without an option in the address the page follows the settings
   of the page "Art" in Xplorio live (GET /art/events, tags/art.js); a change of style fades out and in.
   Pure parts in artcore.js. Classic script, ES5. */
(function(){
  var cfg = window.APP_CONFIG || {};
  var TAGS = 'http://' + location.hostname + ':' + (cfg.TAGS_PORT || 8766);
  var IS_MPD = String(cfg.PLAYER || 'volumio').toLowerCase() === 'mpd';
  var VU_DELAY = typeof cfg.VU_DELAY_MS === 'number' ? Math.max(0, cfg.VU_DELAY_MS) : 400;

  function param(name) { var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1]) : ''; }
  var OPT = {
    style: /^(auto|fluid|geometric|particles|landscape|album|pieces|ink|aurora|topo|glass|brush|depth|fire|fractal)$/.test(param('style')) ? param('style') : 'fluid',
    scene: /^(plain|mountains|city|beach|camp|auto)$/.test(param('scene')) ? param('scene') : 'auto',
    mode: param('mode') === 'independent' ? 'independent' : 'live',
    dyn: ART_DYN.hasOwnProperty(param('dyn')) ? param('dyn') : 'calm',
    title: param('title') !== '0',
    lyrics: param('lyrics') === '1' || param('lyrics') === 'verse',
    lyrMove: param('lyrics') === 'verse' ? 'verse' : 'line',
    layout: /^[0-2]$/.test(param('layout')) ? +param('layout') : -1,   /* Geometric and Fractal: 0 grid / whole figure, 1 spiral, 2 kaleidoscope (for trying) */
    stats: param('stats') === '1',
    fps: artClamp(+param('fps') || 24, 10, 60),
    width: artClamp(+param('width') || 800, 320, 3840),
    /* target=mac (Xplorio.app's TV window): only visible while Art is switched on in Xplorio */
    target: /^[a-z0-9][a-z0-9-]{0,31}$/.test(param('target')) ? param('target') : ''
  };
  /* what the address sets stays; the rest follows the settings of the page "Art" in Xplorio (GET /art/events) */
  var FROM_URL = {style: !!param('style'), scene: !!param('scene'), mode: !!param('mode'), dyn: !!param('dyn'), title: !!param('title'), lyrics: !!param('lyrics'), lyrMove: !!param('lyrics'), fps: !!param('fps'), width: !!param('width')};

  var canvas = document.getElementById('art'), statsEl = document.getElementById('stats'), titleEl = document.getElementById('title');
  statsEl.style.display = OPT.stats ? '' : 'none';

  /* ---------- State ---------- */
  var groups = artGroups();
  var calmAt = new Date().getHours() % ART_CALM.length, calmSince = 0;
  var S = {
    status: 'stop', key: '', info: null, coverPal: null,
    pal: copyPal(ART_CALM[calmAt]), palTo: copyPal(ART_CALM[calmAt]), palTau: 4000,
    chr: artCharacter(null, OPT.dyn), chrTo: artCharacter(null, OPT.dyn),
    seed: [0, 0], seedTo: null, startAt: performance.now(), trackAt: 0, ready: false, artKnown: false, infoKnown: false,
    a: [0, 0, 0, 0], aTo: [0, 0, 0, 0], slow: 0, t: 0,
    form: artForm(null), formTo: artForm(null), coverUrl: '', cov: 0, covTo: 0, covMix: 1,
    cur: {style: OPT.style === 'auto' ? 'fluid' : OPT.style, scene: OPT.scene === 'auto' ? 'plain' : OPT.scene}, autoScene: 'plain', autoWorld: 'fluid', wind: 0, gust: 0, recent: [], geoLay: 0, fade: 0, mix: artMixMem(), autoPer: 'album',
    moodMix: {id: 0, at: 0, n: 0, seed: [0, 0]}, au: copyPal(ART_AURORA[0]), auTo: ART_AURORA[0],
    artOn: false, dark: false,
    vu: 'off'               /* off | wait | live | none (no VU output in MPD) | error */
  };
  var gains = [artGain(), artGain(), artGain(), artGain()];
  function copyPal(p) { return p.map(function(c){ return c.slice(); }); }
  function live() { return OPT.mode === 'live' && !S.vinyl && S.status === 'play' && visible(); }   /* a record: without music */
  function visible() { return !OPT.target || S.artOn; }
  function wanted() {
    var st = OPT.style === 'auto' ? S.autoWorld : OPT.style;
    return {style: st, scene: st !== 'landscape' ? '' : OPT.scene === 'auto' ? S.autoScene : OPT.scene};
  }

  /* ---------- Settings from Xplorio (page "Art") ---------- */
  function onArt(j) {
    var a = j && j.state;
    if (!a) return;
    if (!FROM_URL.style) OPT.style = a.world;
    if (!FROM_URL.scene) OPT.scene = a.scene;
    if (!FROM_URL.title) OPT.title = a.title;
    if (!FROM_URL.lyrMove) OPT.lyrMove = a.lyrMove;
    S.autoSkip = a.autoSkip || [];
    S.autoPer = a.autoPer || 'album';
    if (S.autoSkip.indexOf(S.autoWorld) >= 0) S.autoWorld = pickWorld(S.info, !!S.coverUrl, artHash(S.albumKey || ''));   /* just left out: choose again */
    if (!FROM_URL.lyrics && a.lyrics !== OPT.lyrics) { OPT.lyrics = a.lyrics; lyrLoad(); }
    if (!FROM_URL.dyn && a.dyn !== OPT.dyn) { OPT.dyn = a.dyn; S.chrTo = artCharacter(S.info, OPT.dyn); }
    if (!FROM_URL.mode && a.mode !== OPT.mode) { OPT.mode = a.mode; setPalette(); }
    /* frame rate and drawn width (page "Art", card "Performance"): lighter settings spare old graphics (Mac mini HD 3000) */
    if (!FROM_URL.fps && a.fps && a.fps !== OPT.fps) { OPT.fps = artClamp(a.fps, 10, 60); win = {at: 0, n: 0, js: 0}; resizedAt = performance.now(); }
    if (!FROM_URL.width && a.width && a.width !== OPT.width) { OPT.width = artClamp(a.width, 320, 3840); adapt = adaptCeil = 1; resizedAt = performance.now(); size(); }
    S.artOn = a.on; S.artKnown = true;
    vuWanted();
  }
  /* inside Xplorio ("view here"): the page around it already follows the settings and passes them on, and saves a
     swipe for us. Safari allows only 6 connections to one address; the page, its stream to the phone, the spectrum and
     the picture together would exceed that, and a request then waits without end */
  var EMBED = window.parent && window.parent !== window;
  window.addEventListener('message', function(e){
    if (e.origin === location.origin && e.data && e.data.type === 'xplorio-art-state') onArt(e.data.info);
  });
  if (EMBED) { try { window.parent.postMessage({type: 'xplorio-art-hello'}, location.origin); } catch (x) { /* no parent page */ } }
  else if (typeof EventSource === 'function') {
    var artEs = new EventSource(TAGS + '/art/events');
    artEs.addEventListener('state', function(e){ try { onArt(JSON.parse(e.data)); } catch (x) { /* broken line */ } });
  }

  /* ---------- Player state: MPD (events of the tag service) or Volumio (asked every 2 s) ---------- */
  /* a record on the turntable (chosen in Xplorio, tag service /vinyl?now=1): while the player itself does not play
     (or plays the analog input), Art shows the record: its Discogs cover, artist and album, and runs without music
     (the record does not pass the computer, so there is no spectrum) */
  var vinylNow = null, lastSt = null;
  function vinylState(st) {
    if (!vinylNow || !vinylNow.item || (st.status === 'play' && st.trackType !== 'input')) return null;
    var it = vinylNow.item;
    return {status: 'play', artist: it.ar || '', album: it.al || '', title: it.al || '', albumart: '/vinyl/cover?id=' + it.id, vinyl: true};
  }
  function vinylCheck() {
    if (document.hidden) return;
    fetch(TAGS + '/vinyl?now=1').then(function(r){ return r.json(); }).then(function(j){
      var n = j && j.ok && j.now || null, was = vinylNow ? vinylNow.item.id + '|' + vinylNow.at : '';
      vinylNow = n;
      if ((n ? n.item.id + '|' + n.at : '') !== was && lastSt) onState(lastSt);
    }).catch(function(){});
  }
  setTimeout(vinylCheck, 1000); setInterval(vinylCheck, 5000);
  function onState(st) {
    if (!st) return;
    lastSt = st;
    st = vinylState(st) || st;
    S.vinyl = !!st.vinyl;
    S.status = st.status || 'stop';
    S.dur = +st.duration || 0;
    /* st.at: when the tag service asked MPD (the same clock when the picture runs on the Mac itself); a message that
       arrives late would otherwise hold the lyrics back by that much */
    var late = st.at && S.status === 'play' && !EMBED ? Date.now() - st.at : 0;   /* not in the phone's preview: another clock */
    S.seekMs = (+st.seek || 0) + (late > 0 && late < 15000 ? late : 0); S.seekAt = performance.now();
    var key = [st.artist, st.album, st.title].join('\u0001');
    if (key !== S.key) { newTrack(key, st); lyrTrack(st); }
    else if (L.track && (st.uri || '') !== L.uri) lyrTrack(st);     /* another file with the same names (e.g. live version) */
    vuWanted();
  }
  function newTrack(key, st) {
    S.key = key;
    var album = (st.artist || '') + '|' + (st.album || ''), perTrack = S.autoPer === 'track', h = artHash(perTrack ? key : album);
    var readable = /^\/(mpd|vinyl)\//.test(st.albumart || '') || /^\/(albumart|music-library)/.test(st.albumart || '');   /* own cover, Album Art can read it */
    var sd = [(h & 1023) / 64, ((h >>> 10) & 1023) / 64], now = Date.now();
    S.albumKey = album;
    /* album: new place per album; mix: held (artcore); switch "per track": new with every track */
    var mt = perTrack ? {mix: false, due: true} : artMixTrack(S.mix, album, now);
    if (mt.due) {
      if (!S.seedTo) S.seed = sd.slice();                  /* first track: in place at once, no flight across the picture */
      S.seedTo = sd; artMixChosen(S.mix, album, null, now);
    }
    S.info = null; S.coverPal = null;
    S.chrTo = artCharacter(null, OPT.dyn); S.formTo = artForm(null);
    setPalette();
    S.infoKnown = false; S.trackAt = performance.now();   /* the world may change with the analysis: wait for it (frame) */
    if (!st.title && !st.artist) { S.infoKnown = true; return; }
    var art = st.albumart || '';
    if (art.indexOf('/mpd/') === 0 || art.indexOf('/vinyl/') === 0) art = TAGS + art;
    var cands = artCandidates(st, art);
    if (cands.length && cands[0].indexOf(TAGS) === 0) readable = true;   /* web radio: cover and logo from the tag service */
    showTitle(st, cands);
    art = cands[0] || '';
    if (art !== S.coverUrl) S.covTo = 0;                    /* Album Art: no readable cover yet, the palette picture */
    else if (art) S.covTo = 1;
    (function tryCover(i){                                  /* the first that loads and can be read; web radio: song, then station */
      if (i >= cands.length) return;
      var u = cands[i];
      coverPalette(u, function(p, img){
        if (S.key !== key) return;
        if (!p && i + 1 < cands.length) return tryCover(i + 1);
        S.coverPal = p; setPalette();
        if (img && u !== S.coverUrl) { S.coverUrl = u; S.covImg = img; coverTexture(img); }   /* kept ready for a switch to Album Art */
      });
    })(0);
    if (st.artist && st.title) {
      var q = 'artist=' + encodeURIComponent(st.artist) + '&title=' + encodeURIComponent(st.title);
      var moodMix = fetch(TAGS + '/art/mix?' + q).then(function(r){ return r.json(); })
        .then(function(j){ return j && j.mix || null; }, function(){ return null; });
      Promise.all([fetch(TAGS + '/moodtags?' + q + '&album=' + encodeURIComponent(st.album || '')).then(function(r){ return r.json(); }), moodMix])
        .then(function(both){
          if (S.key !== key) return;
          S.infoKnown = true;
          var j = both[0], res = j && j.result || null;
          if (both[1]) { if (res) { S.info = res; S.chrTo = artCharacter(res, OPT.dyn); S.formTo = artForm(res); } moodMixTrack(both[1], readable); return; }
          S.moodMix.id = 0;
          if (res) { S.info = res; S.chrTo = artCharacter(res, OPT.dyn); S.formTo = artForm(res); }
          var jump = !mt.due && mt.mix && artMixJump(S.mix, res);   /* mix: a clear change of energy */
          if (jump) { S.seedTo = sd; artMixChosen(S.mix, album, res, Date.now()); }
          else if (mt.due && res) S.mix.energy = res.energy != null ? res.energy : null;
          if (mt.due || jump) {                            /* world and landscape: per album, in a mix held */
            S.autoScene = artScene(res);
            S.autoWorld = pickWorld(res, readable, artHash(perTrack ? key : album));
            S.auTo = ART_AURORA[artAuroraTint(res, artHash(album))];
          }
        })
        .catch(function(){ S.infoKnown = true; });
    } else S.infoKnown = true;
  }
  /* a mood mix plays (started on the page "Mood Mix", tags/art.js): one world from its criteria for the whole mix;
     after ART_MIX_HOLD the next best one, so it does not get monotonous. The place stays meanwhile */
  /* auto: the world for an album (or track or mix); the last three chosen get a penalty, for variety */
  function pickWorld(info, readable, seed) {
    var w = artWorld(info, readable, S.recent, seed, S.autoSkip);
    S.geoLay = artGeoLayout(artForm(info), seed);           /* Geometric: grid, spiral or kaleidoscope */
    S.recent = [w].concat(S.recent.filter(function(x){ return x !== w; })).slice(0, 3);
    return w;
  }
  function moodMixTrack(m, readable) {
    var now = Date.now(), M = S.moodMix;
    var same = M.id === m.id, due = !same || now - M.at >= ART_MIX_HOLD;
    if (!due) { S.seedTo = M.seed.slice(); return; }
    M.n = same ? M.n + 1 : 0; M.id = m.id; M.at = now;
    var h = artHash('mix' + m.id + ':' + M.n), info = artMixInfo(m);
    M.seed = [(h & 1023) / 64, ((h >>> 10) & 1023) / 64];
    S.seedTo = M.seed.slice();
    S.autoScene = artScene(info);
    S.autoWorld = pickWorld(info, readable, h);
    S.auTo = ART_AURORA[artAuroraTint(info, h)];
  }
  function setPalette() {
    var music = OPT.mode === 'live' && S.key && S.status !== 'stop';
    if (music && S.coverPal) { S.palTo = copyPal(S.coverPal); S.palTau = 2500; }
    else if (music) { S.palTo = copyPal(ART_CALM[artHash(S.key) % ART_CALM.length]); S.palTau = 2500; }
    else { S.palTo = copyPal(ART_CALM[calmAt]); S.palTau = 12000; }
  }
  function coverPalette(url, cb) {
    var img = new Image();
    img.crossOrigin = 'anonymous';                         /* foreign covers (Tidal, radio) cannot be read: calm palette */
    img.onload = function(){
      var p = null;
      try {
        var N = 32, cv = document.createElement('canvas'); cv.width = cv.height = N;
        var ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0, N, N);
        p = artPalette(ctx.getImageData(0, 0, N, N).data);
      } catch (e) { p = null; }
      cb(p, p ? img : null);
    };
    img.onerror = function(){ cb(null, null); };
    img.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'aw=art';
  }
  if (IS_MPD && typeof EventSource === 'function') {
    var es = new EventSource(TAGS + '/mpd/events');
    es.addEventListener('state', function(e){ try { onState(JSON.parse(e.data)); } catch (x) { /* broken line */ } });
    fetch(TAGS + '/mpd/state').then(function(r){ return r.json(); }).then(onState).catch(function(){});
    setInterval(function(){                                /* lyrics: the position fresh every 5 s, as Xplorio itself does */
      if (OPT.lyrics && L.lines.length && S.status === 'play' && visible() && !document.hidden)
        fetch(TAGS + '/mpd/state').then(function(r){ return r.json(); }).then(onState).catch(function(){});
    }, 5000);
  } else {
    var askState = function(){
      fetch('/api/v1/getState').then(function(r){ return r.json(); }).then(onState).catch(function(){});
    };
    askState(); setInterval(function(){ if (!document.hidden) askState(); }, 2000);
  }

  /* ---------- Spectrum (only while music plays in live mode) ---------- */
  var vuSrc = null, vuQueue = [], vuOffTimer = null, vuChecked = false;
  function vuWanted() {
    if (live()) {
      clearTimeout(vuOffTimer); vuOffTimer = null;
      if (!vuSrc) vuOpen();
    } else if (vuSrc && !vuOffTimer) {
      vuOffTimer = setTimeout(vuClose, 3000);              /* short pauses and track changes keep the line */
    }
  }
  function vuOpen() {
    if (vuSrc || typeof EventSource !== 'function' || S.vu === 'none') return;
    if (!vuChecked) {                                       /* without a VU output in MPD the line would only fail */
      vuChecked = true;
      fetch(TAGS + '/vustatus').then(function(r){ return r.json(); }).then(function(j){
        if (j && j.available === false) { S.vu = 'none'; return; }
        vuOpen();
      }).catch(function(){ vuOpen(); });
      return;
    }
    S.vu = 'wait';
    vuSrc = new EventSource(TAGS + '/vu?spec=1');
    vuSrc.onmessage = function(e){
      var v = artParseVu(e.data);
      if (!v || !v.bands.length) return;
      S.vu = 'live';
      vuQueue.push({at: performance.now() + VU_DELAY, v: v});   /* MPD fills the fifo ahead of the sound */
      if (vuQueue.length > 200) vuQueue.splice(0, vuQueue.length - 200);
    };
    vuSrc.onerror = function(){ if (S.vu === 'live' || S.vu === 'wait') S.vu = 'error'; };
  }
  function vuClose() {
    vuOffTimer = null;
    if (vuSrc) { vuSrc.close(); vuSrc = null; }
    vuQueue = [];
    if (S.vu !== 'none') S.vu = 'off';
  }
  function vuTake(now, dt) {
    var last = null;
    while (vuQueue.length && vuQueue[0].at <= now) last = vuQueue.shift().v;
    if (!live()) { S.aTo = [0, 0, 0, 0]; return; }
    if (!last) return;
    var lv = artLevels(last.bands, groups), rms = 10 * Math.log(Math.max(1e-10, (Math.pow(10, last.rms[0] / 10) + Math.pow(10, last.rms[1] / 10)) / 2)) / Math.LN10;
    S.aTo = [gains[0].feed(lv[0], dt), gains[1].feed(lv[1], dt), gains[2].feed(lv[2], dt), gains[3].feed(rms, dt)];
    if (S.cur.style === 'topo') {                          /* per band against its group's level, with a short hold */
      if (!S.bands) S.bands = [];
      for (var b = 0; b < last.bands.length && b < 32; b++) {
        var v = artClamp((last.bands[b] - gains[groups[b]].ref() + 34) / 34, 0, 1);
        S.bands[b] = Math.max(v, (S.bands[b] || 0) * 0.88);
      }
    }
  }

  /* ---------- Title on a track change ---------- */
  var titleTimer = null;
  /* pictures for a track, best first. Web radio ("Artist - Title" in the stream): the song's cover the tag service
     finds (iTunes, Deezer, as Xplorio shows it), then the station's logo from the state, then the logo the tag
     service keeps for the station's name. A logo from elsewhere cannot be read (no CORS) and is skipped */
  function artCandidates(st, art) {
    var radio = st.service === 'webradio' || st.trackType === 'webradio';
    if (!radio) return art ? [art] : [];
    var out = [], t = st.title || '', p = t.indexOf(' - ');
    if (p > 0 && t.slice(0, p).trim() && t.slice(p + 3).trim())
      out.push(TAGS + '/radiocover?artist=' + encodeURIComponent(t.slice(0, p).trim()) + '&title=' + encodeURIComponent(t.slice(p + 3).trim()));
    if (art) out.push(art);
    var name = st.name || st.album || '';
    if (name && name !== t) out.push(TAGS + '/stationlogo?name=' + encodeURIComponent(name));
    return out;
  }
  /* artist and title, with the cover in front (the next picture when one does not load, none when all fail) */
  function showTitle(st, cands) {
    if (!OPT.title || OPT.mode !== 'live' || !visible()) return;
    titleEl.innerHTML = '';
    var ar = st.artist || '', ti = st.title || '', cut = ti.indexOf(' - ');
    if ((st.service === 'webradio' || st.trackType === 'webradio') && cut > 0) { ar = ti.slice(0, cut).trim(); ti = ti.slice(cut + 3).trim(); }   /* stream title "Artist - Title" */
    var a = document.createElement('div'); a.className = 'artist'; a.textContent = ar;
    var t = document.createElement('div'); t.className = 'track'; t.textContent = ti;
    var txt = document.createElement('div'); txt.className = 'text';
    txt.appendChild(a); txt.appendChild(t);
    if (cands.length) {
      var img = document.createElement('img'), i = 0; img.className = 'cover'; img.alt = '';
      img.onerror = function(){ if (++i < cands.length) img.src = cands[i]; else if (img.parentNode) img.parentNode.removeChild(img); };
      img.src = cands[0];
      titleEl.appendChild(img);
    }
    titleEl.appendChild(txt);
    titleEl.classList.add('on');
    clearTimeout(titleTimer);
    titleTimer = setTimeout(function(){ titleEl.classList.remove('on'); }, 7000);
  }

  /* ---------- Lyrics (optional, ?lyrics=1 or the switch on the page "Art"): the current synchronized line from
     LRCLIB, like Xplorio's lyrics, with the same offset per track (GET /lyricsoffset). One line at a time, faded in
     and out; with each line (or each verse, artcore.js artLrc) it moves to another place, the old line fading meanwhile. Only DOM work when the line changes. ---------- */
  var lyricEl = document.getElementById('lyric');
  var L = {track: null, key: '', uri: '', nosync: false, lines: [], offset: 0, at: -2, spot: -1, el: null, tick: 0, lum: null, lumAt: 0, lumEl: null, dark: false};
  function lyrTrack(st) {
    L.track = st.service === 'webradio' || !st.artist || !st.title ? null : {artist: st.artist, title: st.title};
    L.uri = L.track && st.uri || '';               /* "No Sync" is per file (Xplorio's lyrics): then no lines here */
    L.key = ''; L.lines = []; L.offset = 0; L.nosync = false; lyrShow(-1);
    lyrLoad();
  }
  function lyrLoad() {
    if (!OPT.lyrics) { lyrShow(-1); return; }
    var tr = L.track;
    if (!tr) return;
    var key = artLyrKey(tr.artist, tr.title);
    if (key === L.key) return;
    L.key = key;
    fetch('https://lrclib.net/api/get?artist_name=' + encodeURIComponent(tr.artist) + '&track_name=' + encodeURIComponent(tr.title))
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(j){ if (L.key === key) L.lines = j && typeof j.syncedLyrics === 'string' ? artLrc(j.syncedLyrics) : []; })
      .catch(function(){});
    lyrOffsetAsk(key);
  }
  function lyrOffsetAsk(key) {
    var uri = L.uri;
    fetch(TAGS + '/lyricsoffset?key=' + encodeURIComponent(key) + (uri ? '&uri=' + encodeURIComponent(uri) : '')).then(function(r){ return r.json(); })
      .then(function(j){ if (L.key === key && L.uri === uri && j && j.ok) { L.offset = +j.ms || 0; L.nosync = !!j.nosync; } }).catch(function(){});
  }
  /* the offset and "No Sync" can change while the track plays (Xplorio's lyrics, "earlier/later" on the phone): ask again every 4 s
     while lines are shown */
  setInterval(function(){
    if (!OPT.lyrics || !L.key || !L.lines.length || !visible() || document.hidden) return;
    lyrOffsetAsk(L.key);
  }, 4000);
  function lyrPos(now) { return S.seekMs + (S.status === 'play' ? now - S.seekAt : 0) - L.offset; }
  function lyrShow(i) {
    if (i === L.at) return;
    L.at = i;
    if (L.el) {                                            /* the old line rises a little and fades */
      var old = L.el; old.classList.remove('in'); old.classList.add('out');
      setTimeout(function(){ if (old.parentNode) old.parentNode.removeChild(old); }, 1600);
      L.el = null;
    }
    if (i < 0) return;
    var line = L.lines[i], p = artLyricSpot(OPT.lyrMove === 'verse' ? line.b : i, L.key);   /* every line or every verse elsewhere */
    var el = document.createElement('div');
    el.className = 'line ' + p.align; el.textContent = line.text;
    var x = innerHeight > innerWidth ? 0.5 + (p.x - 0.5) * 0.35 : p.x;   /* portrait (phone): closer to the middle, wider lines */
    el.style.left = (x * 100) + 'vw'; el.style.top = (p.y * 100) + 'vh';
    el.style.maxWidth = (Math.min(x, 1 - x) * 200 - 8) + 'vw';
    lyricEl.appendChild(el);
    void el.offsetWidth;                                   /* start the transition from the hidden state */
    el.classList.add('in');
    L.el = el;
  }
  function lyrStep(now, style) {
    var on = OPT.lyrics && OPT.mode === 'live' && !S.vinyl && visible() && S.ready && S.status !== 'stop' && L.lines.length && !L.nosync;
    lyrShow(on ? artLyricAt(L.lines, lyrPos(now)) : -1);
    if (!L.el || now - L.tick < 250) return;               /* colors and the soft glow: 4 times a second is plenty */
    L.tick = now;
    var look = artLyricLook(L.lum, L.dark, S.pal[3], S.pal[0], S.a[0]);
    L.dark = look.dark;
    function rgba(c) { return 'rgba(' + c.slice(0, 3).map(function(v){ return Math.round(v * 255); }).join(',') + ',' + c[3].toFixed(2) + ')'; }
    lyricEl.className = 'w-' + style;
    lyricEl.style.color = 'rgb(' + look.color.slice(0, 3).map(function(v){ return Math.round(v * 255); }).join(',') + ')';
    lyricEl.style.setProperty('--sh', rgba(look.sh));
    lyricEl.style.setProperty('--sh2', rgba(look.sh2));
    lyricEl.style.setProperty('--gl', rgba(look.glow));
  }
  /* how bright the picture is behind the line: right after drawing (WebGL keeps the picture only until then), at most
     twice a second and only while a line is shown, a small piece of the canvas under the line (artLyricLum). On the Mac
     mini 2011 one readPixels of a few thousand pixels every 500 ms costs well under a millisecond. */
  var lumBuf = null;
  function lyrMeasure(now) {
    if (!L.el || now - L.lumAt < 500 && L.lumEl === L.el) return;
    var fresh = L.lumEl !== L.el;
    L.lumAt = now; L.lumEl = L.el;
    var r = L.el.getBoundingClientRect(), sx = W / innerWidth, sy = H / innerHeight, pad = innerWidth * 0.01;
    var x0 = Math.max(0, Math.floor((r.left - pad) * sx)), x1 = Math.min(W, Math.ceil((r.right + pad) * sx));
    var y0 = Math.max(0, Math.floor((r.top - pad) * sy)), y1 = Math.min(H, Math.ceil((r.bottom + pad) * sy));
    var w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) return;
    var px, step = Math.max(1, Math.round(Math.sqrt(w * h / 3000)));   /* about 3000 pixels are plenty */
    try {
      if (gl) {
        if (!lumBuf || lumBuf.length < w * h * 4) lumBuf = new Uint8Array(w * h * 4);
        px = lumBuf.subarray(0, w * h * 4);
        gl.readPixels(x0, H - y1, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);   /* WebGL counts rows from the bottom */
      } else px = ctx2d.getImageData(x0, y0, w, h).data;
    } catch (e) { return; }
    var v = artLyricLum(px, step);
    if (v == null) return;
    L.lum = v;
    if (fresh) { L.dark = false; L.tick = 0; }             /* a new line at a new place: decided anew, and at once */
  }

  /* ---------- Drawing ---------- */
  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  /* shared head of all styles. Uniforms: uC0..3 palette (ground, color A, color B, highlight), uA = bass, mids,
     highs, level (0..1, already scaled by the dynamics), uK = warp, contrast, saturation, density (0..1, energy),
     uT = flow time (runs faster with the mids), uSeed = place per album */
  var FS_HEAD = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform vec2 uRes;uniform float uT;uniform vec3 uC0,uC1,uC2,uC3;uniform vec4 uA;uniform vec4 uK;uniform vec2 uSeed;uniform float uFade;',
    /* large inputs (time runs up to 10000) are folded back into -256..256 first: beyond that the float precision
       of p*456 breaks the hash into stripes and blocks (seen on the HD 3000); below it nothing changes */
    'float hash(vec2 p){p-=512.*floor(p/512.+.5);p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float noise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.-2.*f);',
    ' return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),u.x),u.y);}',
    'const mat2 R=mat2(1.6,1.2,-1.2,1.6);',
    'float fbm3(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);return v/.875;}',
    'float fbm4(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);p=R*p;v+=.0625*noise(p);return v/.9375;}',
    /* the same finish for all: saturation, contrast, a soft vignette */
    'vec3 finish(vec3 c,vec2 uv){float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,uK.z);c=(c-.35)*uK.y+.35;',
    ' c*=(.62+.38*smoothstep(1.1,.15,length((uv-.5)*vec2(1.25,1.))))*uFade;',
    ' c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/170.;return clamp(c,0.,1.);}'
  ].join('\n');
  var FS = {
    /* Fluid: domain-warped noise. Bass swells the large shapes, mids speed up the flow (in uT), highs a fine shimmer */
    fluid: [
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y*1.5+uSeed;',
      ' float t=uT;',
      ' vec2 q=vec2(fbm3(p+vec2(0.,.11*t)),fbm3(p+vec2(5.2,1.3)-.09*t));',
      ' float w=uK.x*(1.+.45*uA.x);',
      ' vec2 r=vec2(fbm3(p+w*q+vec2(1.7,9.2)+.07*t),fbm3(p+w*q+vec2(8.3,2.8)-.06*t));',
      ' float f=fbm4(p+w*r);',
      ' vec3 c=mix(uC0,uC1,smoothstep(.32,.7,f));',
      ' c=mix(c,uC2,smoothstep(.2,.8,q.y*1.3-.15+.4*(r.x-.5))*smoothstep(.2,.5,f));',
      ' c=mix(c,uC3,smoothstep(.62,.95,f*r.x*1.6)*(.35+.65*uA.w));',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Geometric: abstract shapes whose language comes from uG = edge (circle .. polygon), regular (jittered, own
       rhythm per shape .. strict grid pulsing together), fine (outlines and contour lines), soft (transparent fills).
       Two layers: a pattern of small shapes in cells and three large shapes drifting through, overlapping translucently.
       Bass makes shapes swell, mids turn them, highs light up the lines */
    geometric: [
      'uniform vec4 uG;uniform float uLay,uPulse;',
      'mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}',
      /* "radius" of a shape: circle when edge=0, regular n-gon when edge=1; organic wobble when edge is low */
      'float shape(vec2 p,float k,float t){',
      ' float n=floor(3.+k*3.99),a=atan(p.y,p.x),r=length(p),sg=6.2832/n;',
      ' float poly=cos(floor(.5+a/sg)*sg-a)*r;',
      ' vec2 dir=r>0.?p/r:vec2(1.,0.);',
      ' float wob=(1.-uG.x)*.22*(noise(dir*1.6+vec2(k*9.+t*.3,k*5.))-.5);',
      ' return mix(r,poly,uG.x)*(1.+wob);',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT,px=1.5/uRes.y;',
      ' vec3 c=mix(uC0,uC0*1.6+uC1*.08,smoothstep(1.,0.,length(p)));',
      /* layer 1: pattern in cells; uLay (per album, artcore.js artGeoLayout): 0 grid, 1 spiral (log-polar: rings of
         shapes flowing slowly into the centre), 2 kaleidoscope (the grid mirrored into six turning segments) */
      ' float sc=3.5+3.*uK.w+2.*uG.z,rr=length(p),aa=atan(p.y,p.x);',
      ' vec2 q;',
      ' float ls=sc,N=floor(sc*2.);',
      ' if(uLay>1.5){float sg=1.0472,ka=mod(aa+t*.012,sg);ka=abs(ka-.5*sg);q=vec2(cos(ka),sin(ka))*rr*sc+vec2(.03*t,0.)+uSeed;}',
      ' else if(uLay>.5){ls=N/(6.2832*max(rr,.03));q=vec2(aa/6.2832*N+t*.004*N,log(rr+.001)*N/6.2832+t*.05+uSeed.y);}',
      ' else q=rot(.15*sin(t*.02)+uSeed.x*.2)*p*sc+vec2(.04*t,.025*t)+uSeed;',
      ' vec2 id=floor(q),f=fract(q)-.5;',
      ' if(uLay>.5&&uLay<1.5)id.x=mod(id.x,N);',   /* spiral: the same shapes on both sides of the seam */
      ' float h=hash(id),h2=hash(id+7.7);',
      ' f+=(1.-uG.y)*.28*(vec2(noise(id+t*.07),noise(id+3.3-t*.06))-.5);',
      ' float grp=h<.4?uA.x:h<.75?uA.y:uA.z;',
      ' float beat=mix(.5+.5*sin(t*(.6+h2)+h*20.),.5+.5*sin(t*.8),uG.y);',
      ' float rip=exp(-pow((rr-uPulse*.75)*6.,2.))*exp(-uPulse*1.1);',
      ' float sz=mix(.12+.2*h2,.26,uG.y)*(1.+.35*grp)*(.75+.35*beat)*(1.+.7*rip);',
      ' float on=mix(step(.35,h2),1.,uG.y)*(uLay>.5&&uLay<1.5?smoothstep(.03,.14,rr):1.);',
      ' float d=shape(rot(t*.1*(h-.5)*2.*(1.-uG.y)+uG.y*t*.05)*f,mix(h,.5,uG.y),t)-sz;',
      ' vec3 col=h2<.5?uC1:h2<.85?uC2:uC3*.85;',
      ' float fill=smoothstep(px*ls,-px*ls,d)*on*mix(.85,.35,uG.w)*(1.-.55*uG.z);',
      ' c=mix(c,col,fill*(.45+.4*beat+.3*rip));',
      ' float line=smoothstep(px*ls*1.5,0.,abs(d))*on;',
      ' c+=uC3*line*(.1+.8*uG.z)*(.4+.6*uA.z);',
      ' c+=uC3*smoothstep(.08,0.,abs(fract(d*sc*2.5)-.5)-.42)*step(d,0.)*on*uG.z*uG.z*.35*(.5+uA.z);',
      /* layer 2: three large shapes drifting */
      ' for(int i=0;i<3;i++){',
      '  float fi=float(i),k=hash(vec2(fi,uSeed.x));',
      '  vec2 ce=vec2(.6*sin(t*.05*(1.+fi*.3)+fi*2.1+uSeed.y),.32*cos(t*.04*(1.+fi*.2)+fi*1.3));',
      '  float R=(.22+.12*fi)*(1.+.25*uA.x);',
      '  float D=shape(rot(t*.03*(fi-1.)+uA.y*.2)*(p-ce),k,t+fi)-R;',
      '  vec3 sc2=i==0?uC1:i==1?uC2:mix(uC3,uC1,.5);',
      '  c=mix(c,sc2,smoothstep(px*4.+uG.w*.12,-px*4.,D)*mix(.55,.22,uG.w));',
      '  c+=uC3*smoothstep(px*2.5,0.,abs(D))*(.1+.35*uG.z)*(.5+.5*uA.w);',
      ' }',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Particles: three layers of light points, each point alone in its cell (cheap: no neighbours to look at), drifting
       with the flow over a faint nebula, up and to the left, turned up and to the right by gusts of wind (uWind, with
       the mids). Far layer twinkles with the highs, middle with the mids, near one swells with the bass */
    particles: [
      'uniform float uWind;',
      'vec3 layer(vec2 p,float n,float sp,float rad,vec3 col,float e,float k){',
      ' vec2 s=p*n+vec2(uWind*sp,-uT*sp*.6)+k*7.1;',
      ' vec2 i=floor(s),f=fract(s);',
      ' float h=hash(i+k),h2=hash(i+k+3.7);',
      ' vec2 c=.5+.1*vec2(sin(uT*.6*(.5+h)+h*40.),cos(uT*.5*(.5+h2)+h2*40.));',
      ' float r=min(rad*(.6+.8*h)*(1.+.9*e*step(.5,h)),.13);',
      ' float d=length(f-c);',
      ' float tw=.55+.45*sin(uT*2.+h*60.);',
      ' float edge=smoothstep(.5,.42,max(abs(f.x-.5),abs(f.y-.5)));',
      ' return col*exp(-d*d/(r*r))*edge*step(.35,h2)*(.35+.65*h2)*(tw*.6+.4+e*.8);',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y+uSeed*.1;',
      ' float neb=fbm3(p*1.4+uSeed+vec2(uT*.03,0.));',
      ' vec3 c=mix(uC0,uC1*.55,smoothstep(.35,.85,neb)*.8);',
      ' float dens=1.+.6*uK.w;',
      ' c+=layer(p,26.*dens,.10,.07,mix(uC3,uC2,.3),uA.z,1.);',
      ' c+=layer(p,13.*dens,.18,.09,uC2+.15,uA.y,2.);',
      ' c+=layer(p,6.5*dens,.30,.11,mix(uC1,uC3,.5)+.1,uA.x,3.);',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Living Album Art: the cover itself, filling the screen, panning and zooming very slowly, and step by step turned
       into a painting (art.js albumStep, artcore.js artAlbumPhase): uSt = style A, style B, mix A..B, amount (0 the
       cover as it is .. 1 the painting). Styles: 0 impressionism (short strokes), 1 expressionism (strong colors, dark
       outlines, a swirl), 2 cubism (facets with shifted views), 3 pointillism (dots on paper), 4 op art (stripes
       bent by the picture), 5 pop art (flat colors, halftone dots). Bass: dots and stripes breathe a little, mids
       move the strokes, highs a fine grain. Without a readable cover: a soft picture in the palette */
    album: [
      'uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;uniform vec4 uSt;',
      /* a new cover: the old one falls apart into tiles that shrink away one after the other, the new one builds up from
         tiles growing in their place (uCovMix 0..1, each tile with its own moment) */
      'vec3 cov(vec2 st){',
      ' st=1.-abs(1.-mod(st,2.));',
      ' if(uCovMix>.995)return texture2D(uCovB,st).rgb;',
      ' vec2 g=st*9.,id=floor(g),f=fract(g)-.5;',
      ' float h=hash(id+floor(uSeed*3.)),m=clamp(uCovMix*1.7-h*.7,0.,1.);',
      ' float so=1.-smoothstep(0.,.5,m),sn=smoothstep(.5,1.,m);',
      ' vec2 dr=(vec2(hash(id+1.),hash(id+2.))-.5)*.5*(1.-so);',
      ' vec3 bg=mix(texture2D(uCovA,(id+.5)/9.).rgb,texture2D(uCovB,(id+.5)/9.).rgb,m)*.5;',
      ' if(max(abs(f.x-dr.x),abs(f.y-dr.y))<.5*so)return texture2D(uCovA,(id+.5+(f-dr))/9.).rgb;',
      ' if(max(abs(f.x),abs(f.y))<.5*sn)return texture2D(uCovB,st).rgb;',
      ' return bg;',
      '}',
      'float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}',
      'vec3 sat(vec3 c,float s){return clamp(mix(vec3(lum(c)),c,s),0.,1.);}',
      'vec3 impr(vec2 st){',
      ' vec3 c=(cov(st+vec2(.006,0.))+cov(st-vec2(.006,0.))+cov(st+vec2(0.,.006))+cov(st-vec2(0.,.006)))*.25;',
      ' vec2 g=st*64.,gi=floor(g-.5);',
      ' for(int y=0;y<2;y++)for(int x=0;x<2;x++){',
      '  vec2 id=gi+vec2(float(x),float(y)),ct=id+.5+.7*(vec2(hash(id),hash(id+3.))-.5);',
      '  float an=6.2832*noise(id*.08)+.3*sin(uT*.1+hash(id)*6.);',
      '  vec2 r=g-ct,d=vec2(cos(an),sin(an));',
      '  float u=dot(r,d),v=dot(r,vec2(-d.y,d.x));',
      '  float a=smoothstep(.95,.6,abs(u))*smoothstep(.32,.18,abs(v))*(.7+.3*noise(vec2(u*3.,v*20.)));',
      '  c=mix(c,sat(cov(ct/64.),1.35)*(.88+.24*hash(id+5.)),a);',
      ' }',
      ' return c;',
      '}',
      'vec3 expr(vec2 st){',
      ' st+=.012*vec2(sin(st.y*14.+uT*.15),cos(st.x*12.-uT*.12));',
      ' float o=.004;vec3 c=cov(st),cx=cov(st+vec2(o,0.)),cy=cov(st+vec2(0.,o));',
      ' float e=length(c-cx)+length(c-cy);',
      ' vec3 q=floor(sat(c,1.9)*4.+.5)/4.;',
      ' q=mix(q,mix(uC2,uC1,lum(c))*1.3,.3);',
      ' return q*(1.-.9*smoothstep(.07,.22,e));',
      '}',
      'vec3 cubi(vec2 st){',   /* facets that follow the picture: the forms keep their outlines (edges of the cover drawn dark), each facet a flat, slightly shifted plane with its own light; seams only faint */
      ' vec2 g=st*5.,gi=floor(g),gf=fract(g),cid=gi;float d1=9.,d2=9.;vec2 cp=vec2(0.);',
      ' for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){',
      '  vec2 o=vec2(float(x),float(y)),pt=o+.1+.8*vec2(hash(gi+o),hash(gi+o+9.)),r=pt-gf;float d=dot(r,r);',
      '  if(d<d1){d2=d1;d1=d;cid=gi+o;cp=pt;}else if(d<d2)d2=d;',
      ' }',
      ' float h=hash(cid);',
      ' vec2 q=st+(vec2(hash(cid+2.),hash(cid+4.))-.5)*.035;',
      ' vec3 c=mix(cov(q),cov((gi+cp)/5.),.3);',
      ' c=floor(sat(c,1.25)*4.+.5)/4.;',
      ' vec2 ld=vec2(cos(h*6.28),sin(h*6.28));',
      ' c*=.78+.32*smoothstep(-.6,.6,dot(gf-cp,ld)*2.)+.08*(h-.5);',
      ' float e=.004,gx=lum(cov(q+vec2(e,0.)))-lum(cov(q-vec2(e,0.))),gy=lum(cov(q+vec2(0.,e)))-lum(cov(q-vec2(0.,e)));',
      ' float edge=smoothstep(.12,.26,length(vec2(gx,gy)));',
      ' c*=1.-.75*edge;',
      ' return c*mix(.88,1.,smoothstep(.0,.03,sqrt(d2)-sqrt(d1)));',
      '}',
      'vec3 poin(vec2 st){',
      ' vec3 paper=vec3(.92,.9,.85),c=paper;',
      ' for(int k=0;k<2;k++){',
      '  float fk=float(k);vec2 g=st*54.+fk*.5,gi=floor(g);',
      '  vec3 d=sat(cov((gi+.5-fk*.5)/54.),1.6+.3*fk);',
      '  float r=.24+.16*(1.-lum(d))+.05*uA.x+.07*hash(gi+fk);',
      '  c=mix(c,d*(.9+.2*hash(gi+7.)),smoothstep(r,r-.09,length(fract(g)-.5-(vec2(hash(gi+1.),hash(gi+2.))-.5)*.2))*(1.-.2*fk));',
      ' }',
      ' return c;',
      '}',
      'vec3 opar(vec2 st){',
      ' float l=lum((cov(st)+cov(st+vec2(.01,0.))+cov(st+vec2(0.,.01)))/3.);',
      ' float w=st.y*34.+7.*l+1.4*sin(st.x*7.+uT*.15)+.6*uA.x;',
      ' float b=smoothstep(.42,.58,abs(fract(w)-.5)*2.);',
      ' vec3 c=mix(vec3(.04),vec3(.95),b);',
      ' return mix(c,c*sat(cov(st),1.2)*1.6,.22);',
      '}',
      'vec3 popa(vec2 st){',
      ' float o=.004;vec3 c=cov(st),cx=cov(st+vec2(o,0.)),cy=cov(st+vec2(0.,o));',
      ' float l=lum(c),e=length(c-cx)+length(c-cy);',
      ' vec3 A=sat(uC1,2.4)*1.2+.08,B=sat(uC2,2.4)*1.2+.08,C=vec3(1.,.92,.35);',
      ' vec2 g=st*70.,f=fract(g)-.5;float dot_=step(length(f),.22+.2*l+.04*uA.x);',
      ' vec3 q=l<.28?vec3(.06,.03,.1):l<.5?mix(A,B,dot_*.8):l<.72?B:C;',
      ' return q*(1.-.9*smoothstep(.12,.3,e));',
      '}',
      /* watercolor: soft washes, colors run into each other, dark rims where the pigment pools, paper showing */
      'vec3 aqua(vec2 st){',
      ' vec2 w=st+.012*vec2(noise(st*9.+uT*.02),noise(st*9.+5.-uT*.02))-.006;',
      ' float r=.011;vec3 c=(cov(w)*2.+cov(w+vec2(r,0.))+cov(w-vec2(r,0.))+cov(w+vec2(0.,r))+cov(w-vec2(0.,r)))/6.;',
      ' float lev=lum(c)*5.+.7*noise(st*14.),rim=smoothstep(.8,1.,1.-abs(fract(lev)-.5)*2.);',
      ' vec3 paper=vec3(.96,.94,.89)*(.94+.06*noise(st*260.));',
      ' c=mix(paper,sat(c,1.15),.55+.4*smoothstep(.15,.7,1.-lum(c)));',
      ' return c*(1.-.22*rim)*(.97+.06*noise(st*60.));',
      '}',
      'vec3 hsv(float h,float s,float v){vec3 k=clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);return v*mix(vec3(1.),k,s);}',
      /* Warhol: the cover four times, each in its own loud colors (three tones); the colors move on, tile by tile */
      'vec3 warh(vec2 st){',
      ' vec2 g=(st-.5)*2.15+1.,id=floor(g),q=fract(g);',
      ' float edge=step(.035,q.x)*step(q.x,.965)*step(.035,q.y)*step(q.y,.965);',
      ' float l=lum(cov(q));',
      ' float k=id.x+2.*id.y+floor(uT*.06+hash(id)*.5),h0=hash(vec2(k,uSeed.x));',
      ' vec3 a=hsv(h0,.85,.95),b=hsv(fract(h0+.38),.9,.9),dk=hsv(fract(h0+.62),.7,.25);',
      ' vec3 c=l<.33?dk:l<.62?b:a;',
      ' return mix(vec3(.97),c,edge);',
      '}',
      /* comic: flat colors from the cover, thick black ink lines, Ben-Day dots in the shadows */
      'vec3 comi(vec2 st){',
      ' float o=.003;vec3 c=cov(st),cx=cov(st+vec2(o,0.)),cy=cov(st+vec2(0.,o)),cz=cov(st-vec2(o,o));',
      ' float e=length(c-cx)+length(c-cy)+length(c-cz);',
      ' vec3 f=floor(sat(c,1.7)*3.+.5)/3.;',
      ' float l=lum(c);',
      ' vec2 g=mat2(.707,-.707,.707,.707)*st*95.;float dt=step(length(fract(g)-.5),.36*(1.-l)+.04*uA.x);',
      ' f=mix(f,f*.35,dt*smoothstep(.55,.2,l));',
      ' f=mix(f,vec3(.98,.96,.88),smoothstep(.75,.95,l));',
      ' return f*(1.-smoothstep(.1,.22,e));',
      '}',
      /* mosaic: small stones in the cover's colors, light grout, each stone slightly bevelled */
      'vec3 mosa(vec2 st){',
      ' vec2 g=st*38.,gi=floor(g),gf=fract(g),cid=gi,cp=vec2(.5);float d1=9.,d2=9.;',
      ' for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){',
      '  vec2 o=vec2(float(x),float(y)),pt=o+.25+.5*vec2(hash(gi+o),hash(gi+o+5.)),r=pt-gf;float d=dot(r,r);',
      '  if(d<d1){d2=d1;d1=d;cid=gi+o;cp=pt;}else if(d<d2)d2=d;',
      ' }',
      ' vec3 c=sat(cov((gi+cp)/38.),1.2)*(.86+.22*hash(cid+3.));',
      ' vec2 l=gf-cp;c*=1.+.18*dot(l,vec2(-.6,.8))*(1.+.4*uA.x);',
      ' return mix(vec3(.78,.76,.72),c,smoothstep(.03,.09,sqrt(d2)-sqrt(d1)));',
      '}',
      'vec3 paint(float s,vec2 st){',   /* only the two styles of this program (PA, PB, art.js albumSource) */
      '#if PA>=0&&PB>=0',
      ' if(abs(s-float(PA))<.5)return SA(st);return SB(st);',
      '#elif PA>=0',
      ' return SA(st);',
      '#else',
      ' return cov(st);',
      '#endif',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT;',
      ' float z=.58+.04*sin(t*.023);',
      ' vec2 st=vec2(p.x,-p.y)*z+.5+.035*vec2(sin(t*.015+uSeed.x),cos(t*.012+uSeed.y));',
      ' vec3 col=cov(st);',
      ' if(uSt.w>.002&&uCov>.02){',
      '  vec3 pa=vec3(0.);',   /* one place that calls paint(): the shader stays shorter (compiling takes long on old chips) */
      '  for(int k=0;k<2;k++){float w=k==0?1.-uSt.z:uSt.z;if(w>.002)pa+=paint(k==0?uSt.x:uSt.y,st)*w;}',
      '  col=mix(col,pa,uSt.w);',
      ' }',
      ' float f=fbm3(p*1.5+uSeed+vec2(t*.05,0.));',
      ' vec3 alt=mix(uC0,mix(uC1,uC2,f),smoothstep(.3,.7,f));',
      ' col=mix(alt,col*.95,uCov);',
      ' gl_FragColor=vec4(finish(col,uv),1.);',
      '}'
    ].join('\n'),
    /* Ink in water: clouds of color sinking slowly through dark water. Drops (uDrop: x, y, age in s, color mix;
       age < 0 = empty) come with bass beats (art.js inkStep), the plume grows, trails a stem and dissolves after
       half a minute. Bass stirs the tendrils, level lights the densest parts */
    ink: [
      'uniform vec4 uDrop[6];',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT;',
      ' vec3 c=mix(uC0*.5+.03,mix(uC0,uC3,.25)*.9+.1,smoothstep(-.7,.6,p.y))+.05*(fbm3(p*2.5+vec2(0.,t*.04))-.5);',
      ' for(int i=0;i<6;i++){',
      '  vec4 d=uDrop[i];',
      '  float a=max(d.z,0.),r=.06+.028*a;',
      '  vec2 q=p-vec2(d.x,d.y-.03*a);',
      '  if(d.z>=0.&&length(q*vec2(1.,.55))<=r*2.4+.08){',
      '  q/=r;',
      '  vec2 w=vec2(fbm3(q*1.3+vec2(d.x*9.,t*.12)),fbm3(q*1.3+vec2(4.,d.x*7.-t*.1)))-.5;',
      '  vec2 k=q+w*(1.3+.8*uK.x)*(1.+.6*uA.x);',
      '  float head=exp(-dot(k*vec2(1.,1.35),k*vec2(1.,1.35)));',
      '  float stem=exp(-k.x*k.x*5.)*smoothstep(-.2,1.6,k.y)*smoothstep(3.2,1.,k.y)*.55;',
      '  float f=fbm4(k*2.1+vec2(d.x*13.,a*.07));',
      '  float dn=(head+stem)*smoothstep(.2,.62,f)*1.9*smoothstep(0.,.9,a)*smoothstep(34.,14.,a);',
      '  vec3 ink=mix(uC1,uC2,d.w)*(.55+.45*smoothstep(.3,.9,f));ink=mix(ink,uC3,smoothstep(.68,1.,f)*.55*(.4+.6*uA.w));',
      '  c=mix(c,ink,clamp(dn,0.,.92));',
      '  }',
      ' }',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Aurora over a lake: wide, mostly horizontal ribbons of light (folded, with faint rays upwards) over a shore of
       trees, mirrored in still water that ripples with the bass. Loudness (level) brightens the light, quiet parts stay
       faint; mids drive the flow (uT), energy makes the light flicker, highs let the stars twinkle. Colors: the palette, half way towards one of four natural looks (uAu, artcore.js artAuroraTint) */
    aurora: [
      'uniform vec3 uAu[3];',
      'float shore(float x){',
      ' float m=smoothstep(.05,.38,abs(x-.42-.07*sin(uSeed.x*3.)))*(1.35-.6*smoothstep(-.9,.9,x));',
      ' float tx=x*40.+1.5*noise(vec2(x*6.,5.)),th=hash(vec2(floor(tx),3.)),tr=pow(1.-abs(2.*fract(tx)-1.),.8+th)*(.25+.75*th)*.03;',
      ' return (.02+.06*fbm3(vec2(x*2.5+uSeed.y,1.))+tr)*m+.004;',
      '}',
      'vec3 sky(vec2 p,float t){',
      ' vec3 c=mix(uC0*.22+vec3(.02,.02,.05),uC0*.06+vec3(0.,0.,.015),smoothstep(0.,.6,p.y));',
      ' c+=mix(uC1,uAu[2],.4)*.32*exp(-p.y*3.5)*(.5+.5*fbm3(vec2(p.x*.7+t*.02,3.)));',
      ' vec2 sg=(p+5.)*110.;vec2 si=floor(sg);float h=hash(si+floor(uSeed*7.)),sr=clamp(1.8*110./uRes.y,.12,.45);',   /* fixed grid: the stars stay put when the resolution adapts; size in pixels */
      ' c+=step(.993,h)*smoothstep(sr,0.,length(fract(sg)-.5))*(.8+.2*sin(t*(.6+.8*uA.z*uK.w)+h*90.))*(.5+.5*h)*vec3(.85,.9,1.)*smoothstep(.02,.12,p.y);',
      ' for(int k=0;k<3;k++){',
      '  float fk=float(k);',
      '  float x=p.x*(.7+.2*fk)+uSeed.x+fk*2.3;',
      '  float yc=.16+.09*fk+.22*(fbm3(vec2(x*.4+t*.03,fk*4.+uSeed.y))-.5)+.09*sin(x*.45+fk*1.7+uSeed.y+t*.02)+.03*sin(x*1.3+t*.07+fk*2.);',
      '  float th=.03+.035*noise(vec2(x*1.1-t*.04,fk+7.));',
      '  float dy=p.y-yc;',
      '  float patch=.25+.75*smoothstep(.25,.65,noise(vec2(x*.55+t*.025,fk*6.+1.)));',
      '  float rib=exp(-dy*dy/(th*th))*(.35+.9*fbm3(vec2(x*1.8-t*.05,fk*3.)));',
      '  float up=smoothstep(-.01,0.,dy)*exp(-max(dy,0.)/(.1+.05*fk))*(.25+.5*smoothstep(.35,.8,fbm3(vec2(x*9.+2.*sin(t*.15+fk),t*(.15+.4*uK.w)))));',
      '  float I=(rib+up)*patch*2.*(.35+.3*uA.w+.2*uA.y)*(1.+.6*uK.w*uA.x*(noise(vec2(x*5.,t*2.))))*(.85-.2*fk);',
      '  vec3 lo=mix(uC2,uAu[0],.5),hi=mix(uC1,uAu[1],.45);',
      '  I=I/(1.+.5*I);',   /* soft ceiling: loud parts glow, the band never burns out to white */
      '  c+=mix(lo,hi,smoothstep(-th,th*3.5,dy))*I;',
      ' }',
      ' return c;',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y,t=uT,hz=.34;',
      ' float x=(uv.x-.5)*asp,sh=shore(x);',
      ' vec3 c,dark=uC0*.05+.004;',
      /* one call of sky() for sky and mirror image: the shader stays half as long (compiling it takes seconds on an
         old graphics chip) */
      ' float d=hz-uv.y,wv=0.;',
      ' if(d>0.)wv=((noise(vec2(x*5.,d*30./(d*3.+.15)-t*.2))-.5)*.008+.003*sin(x*4.+d*30.-t*.5)*uA.x)*(1.+.6*uA.x)*(d*3.+.15);',
      ' float y=d>0.?d+wv:uv.y-hz;',
      ' c=y<sh?dark:sky(vec2(x+wv*.5,y),t)*(d>0.?.62:1.);',
      ' if(d>0.){',
      '  c*=.8+.2*noise(vec2(x*30.,d*8.));',
      '  c=mix(c,dark,smoothstep(.0,.3,d)*.35);',
      /* left foreground: the lake ends at a shore with large stones (their mirror images darken the water) */
      '  float sx=-.5*asp+.1+.62*pow(d/hz,1.5)+.07*(fbm3(vec2(d*6.,9.))-.5);',
      '  vec3 glow=mix(uC2,uAu[0],.5)*.12+mix(uC1,uAu[2],.4)*.05;',
      '  if(x<sx)c=(uC0*.07+.012)*(.7+.6*fbm3(vec2(x,uv.y)*25.))+glow*.3*smoothstep(sx-.06,sx,x);',
      '  for(int i=0;i<7;i++){',
      '   float fi=float(i),h=hash(vec2(fi,uSeed.x));',
      '   float di=.07+.04*fi+.025*h,r=.015+.13*di*(.55+.9*h);',
      '   vec2 ct=vec2(-.5*asp+.1+.62*pow(di/hz,1.5)+(hash(vec2(fi,4.))-.55)*.12,hz-di+r*.45);',
      '   vec2 q=(vec2(x,uv.y)-ct)/vec2(r*1.35,r*.85);',
      '   q.x+=.25*q.y*(h-.5);',
      '   float k=dot(q,q)+.15*(noise(q*3.+fi*7.)-.5);',
      '   if(k<1.){',
      '    vec3 st=mix(uC0*.12+.02,vec3(.06,.06,.07),.5)*(.8+.4*noise(q*6.+fi));',
      '    c=st+glow*(.6+.4*uA.y)*smoothstep(.1,.9,q.y)*smoothstep(1.,.6,k);',
      '   }else{',
      '    vec2 m2=vec2(q.x,(2.*(ct.y-r*.85)-uv.y-ct.y)/(r*.85));',
      '    if(dot(m2,m2)<1.&&uv.y<ct.y-r*.6&&x>=sx)c*=.4;',
      '   }',
      '  }',
      ' }',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Sound relief: the spectrum of the last seconds as rows of lines, the newest in front (uHist: 32 bands x 48 rows,
       row 0 newest, art.js histStep). Bass in the middle, highs to the sides; each row hides the ones behind it, so
       the music passes by as a range of mountains. Energy: higher peaks */
    topo: [
      'uniform sampler2D uHist;',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' vec3 gr=uC0*.3;',
      ' vec3 c=mix(gr,uC0*.12,smoothstep(-.5,.5,p.y));',
      ' float lw=1.7/uRes.y;',
      ' for(int j=0;j<36;j++){',
      '  float i=float(35-j),z=i/36.;',
      '  float ps=1.-.55*z;',
      '  float base=-.42+.95*z*(1.-.3*z);',
      '  float ax=abs(p.x/ps);',
      '  float v=texture2D(uHist,vec2((clamp(ax/.62,0.,1.)*31.+.5)/32.,(i*1.3+.5)/48.)).r;',
      '  float env=smoothstep(.66,.18,ax);',
      '  float hh=(v*v*.26*(.55+.8*uK.w)+.008*sin(p.x*40./ps+i*1.7+uT*.3))*env*ps;',
      '  float d=p.y-(base+hh);',
      '  c=mix(c,gr*(.75+.25*z),step(d,0.));',
      '  vec3 lc=mix(mix(uC1,uC2,z),uC3,smoothstep(.55,.95,v*env))*(1.15-.6*z);',
      '  c=mix(c,lc,smoothstep(lw*1.6,0.,abs(d))*(.65+.35*env));',
      ' }',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Light through glass: panes of colored glass (cells, the cover or the palette as glass) with lead between them,
       and caustics moving over them like sunlight on the floor of a pool: ridges of warped noise. Bass makes the light
       waver, mids move it, level brightens it. The panes wander slowly and change their color one by one (a new color
       about every 80 s of flow per pane, crossfaded), so the window rearranges itself over minutes */
    glass: [
      'uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;',
      'vec3 cov(vec2 st){st=1.-abs(1.-mod(st,2.));return mix(texture2D(uCovA,st).rgb,texture2D(uCovB,st).rgb,uCovMix);}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT,sc=3.2+2.2*uK.w;',
      ' vec2 g=p*sc+uSeed,gi=floor(g),gf=fract(g),cid=gi;',
      ' float d1=9.,d2=9.;',
      ' for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){',
      '  vec2 o=vec2(float(x),float(y)),hh=vec2(hash(gi+o),hash(gi+o+17.));',
      '  vec2 r=o+.5+.35*sin(hh*6.28+t*.02*(.6+.8*hh.yx))+.03*sin(t*.15+hh*6.)-gf;',
      '  float d=dot(r,r);',
      '  if(d<d1){d2=d1;d1=d;cid=gi+o;}else if(d<d2)d2=d;',
      ' }',
      ' float edge=sqrt(d2)-sqrt(d1);',
      ' vec2 cc=(cid+.5-uSeed)/sc;',
      ' float ph=t*.012+hash(cid+7.)*10.,k=floor(ph),fk=smoothstep(.72,1.,fract(ph));',
      ' float hv=mix(hash(cid+k*3.1),hash(cid+k*3.1+3.1),fk),hw=mix(hash(cid+k*3.1+5.),hash(cid+k*3.1+8.1),fk);',
      ' vec3 gc=mix(uC1,uC2,hv);gc=mix(gc,uC3,smoothstep(.8,.86,hw)*.6);',
      ' gc=mix(gc,cov(vec2(cc.x,-cc.y)*.7+.5)*1.1,uCov*.85);',
      ' vec2 q=p*2.6+vec2(t*.07,t*.045);',
      ' vec2 w=vec2(fbm3(q*.6+t*.03),fbm3(q*.6+5.-t*.03));',
      ' float n1=noise(q+w*(1.4+.8*uA.x)),n2=noise(q*1.7-w*1.1+3.+t*.06);',
      ' float ca=pow(1.-abs(2.*n1-1.),8.)+.8*pow(1.-abs(2.*n2-1.),8.);',
      ' float lit=.32+.5*fbm3(p*1.6+vec2(t*.02,0.));',
      ' vec3 c=gc*lit+gc*ca*(.55+.5*uA.w)+uC3*ca*ca*.12;',
      ' c*=mix(.07,1.,smoothstep(.015,.05,edge));',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Brushwork: the picture paints itself stroke by stroke. Two layers of strokes in cells; each stroke has its own
       cycle: it is painted on along its length, stays, fades and comes back elsewhere in another color. The
       direction follows a slow flow field. uG.soft (calm, soft music) with low energy turns it into ink wash on paper:
       dark strokes on a light ground; otherwise impressionist strokes in the palette. Bass brightens the light strokes */
    brush: [
      'uniform vec4 uG;',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT*.8;',
      ' float mono=smoothstep(.5,.8,uG.w*(1.-.6*uK.w));',
      ' vec3 c=mix(uC0*.55+.03,vec3(.84,.82,.76),mono)*(.93+.07*noise(gl_FragCoord.xy*(540./uRes.y)*.6));',
      ' for(int L=0;L<2;L++){',
      '  float fl=float(L),sc=(fl<.5?3.2:6.)*(1.+.35*uK.w);',
      '  vec2 g=p*sc+uSeed*(1.+fl),gi=floor(g);',
      '  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){',
      '   vec2 o=vec2(float(x),float(y)),id=gi+o+fl*31.;',
      '   float P=12.+10.*hash(id+5.),tt=t+hash(id)*30.,cy=floor(tt/P),age=mod(tt,P);',
      '   vec2 hd=id+cy*7.31;',
      '   vec2 ct=gi+o+vec2(hash(hd),hash(hd+1.));',
      '   vec2 r=g-ct;',
      '   float an=3.6*noise(ct/sc*.8+uSeed)+.8*sin(t*.03)+(hash(hd+2.)-.5)*.45;',
      '   vec2 dr=vec2(cos(an),sin(an));',
      '   float u=dot(r,dr),v=dot(r,vec2(-dr.y,dr.x));',
      '   float ln=.8+.5*hash(hd+3.),wd=.15+.1*hash(hd+4.)+.05*(1.-fl);',
      '   if(dot(r,r)<=1.75&&abs(v)<=wd*1.4&&abs(u)<=ln&&u<=-ln+2.*ln*smoothstep(0.,1.6,age)){',
      '   float br=.55+.45*noise(vec2(u*2.5,v*55./(wd*10.))+hd);',
      '   float a=smoothstep(wd,wd*.55,abs(v)*(1.+.35*(noise(vec2(u*3.,hd.x))-.5)))*smoothstep(ln,ln*.55,abs(u))*br;',
      '   a*=smoothstep(P,P*.82,age);',
      '   float h=hash(hd+6.);',
      '   vec3 col=h<.35?uC1:h<.7?uC2:h<.88?uC3*(1.+.35*uA.x):uC0*1.5+.05;',
      '   col*=.85+.3*hash(hd+8.);',
      '   col=mix(col,mix(vec3(.07,.07,.09)+uC0*.12,vec3(.45,.44,.42),hash(hd+9.)*.7),mono);',
      '   c=mix(c,col,clamp(a,0.,1.)*.93);',
      '   }',
      '  }',
      ' }',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Landscapes (2,5D): sky with clouds and a wandering light behind, ridges in front of each other (1D noise, the
       farther the paler), in front water or a wet street that mirrors the scene. SCENE (set before compiling):
       0 wide misty plain with water, 1 mountains, 2 city at night. Bass: slow waves, in the mountains the fir tops in front sway
       (the mountains stay still); highs: small glints; level: strength of the light. Passing by: every layer moves
       sideways with the flow (uT: tempo, energy, mids), the nearer the faster, so the scene drifts past like from a
       slow train; a ridge crosses the screen in one to a few minutes */
    landscape: [
      'float ridge(float x,float k){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*noise(vec2(x,k));x*=2.03;a*=.5;}return v;}',
      'float rridge(float x,float k){float v=0.,a=.55;for(int i=0;i<4;i++){float n=noise(vec2(x,k));v+=a*(1.-abs(2.*n-1.));x*=2.1;a*=.5;}return v;}',
      'float cut(float y,float h){return smoothstep(h+.0025,h-.0025,y);}',
      'vec3 sky(vec2 uv,float asp,float t){',
      ' vec3 top=uC0*1.1+.015,hor=mix(uC1,uC3,.45)*.85;',
      '#if SCENE==2',
      ' top*=.6;hor=mix(uC0,uC1,.35)*.8;',
      '#endif',
      ' vec3 c=mix(hor,top,smoothstep(.3,1.,uv.y));',
      ' vec2 sun=vec2(.5+.28*sin(t*.012+uSeed.x),.56+.07*sin(t*.017));',
      ' vec2 d=(uv-sun)*vec2(asp,1.);',
      '#if SCENE==2',
      ' c+=uC3*.5*exp(-dot(d,d)*900.)+uC3*(.05+.08*uA.w)*exp(-dot(d,d)*30.);',
      '#else',
      ' c+=uC3*(.22+.35*uA.w)*exp(-dot(d,d)*16.);',
      '#endif',
      ' float cl=fbm3(vec2(uv.x*asp*1.8+t*(.025+.02*uK.w),uv.y*5.)+uSeed);',
      ' float cm=smoothstep(.45,.8,cl)*smoothstep(.42,.75,uv.y);',
      ' c=mix(c,mix(uC3,uC2,.5)*.7+.06,cm*.5);',
      ' return c;',
      '}',
      'vec3 land(vec2 uv,float asp,float t){',
      ' vec3 c=sky(uv,asp,t);',
      ' float x=uv.x*asp+uSeed.y;',
      ' vec3 fog=mix(uC1,uC3,.3);',
      '#if SCENE==0',
      ' float h1=.39+.13*ridge(x*.9+t*.0016,1.),h2=.385+.06*ridge(x*2.+t*.007,2.);',
      ' c=mix(c,mix(uC1*.6,fog,.6),cut(uv.y,h1));',
      ' c=mix(c,mix(uC2*.45,fog,.35),cut(uv.y,h2));',
      ' c=mix(c,fog*.9+.05,smoothstep(.1,0.,abs(uv.y-.4))*.35*(.6+.4*fbm3(vec2(x*2.+t*.009,uv.y*8.))));',
      '#elif SCENE==1',
      ' float ru=1.+.6*uK.w;',
      ' float h1=.42+.26*ru*rridge(x*.8+t*.015,1.),h2=.30+.24*ru*rridge(x*1.5+t*.03,2.);',
      ' float h3=.10+.2*ru*rridge(x*2.6+t*.055,3.);',
      ' float lt=.5+.5*sin(t*.05);',
      ' vec3 l1=mix(mix(uC1*.5,fog,.6),uC3*.6+fog*.3,smoothstep(h1-.05,h1,uv.y)*(.25+.45*uA.z));',
      ' c=mix(c,mix(l1,fog,smoothstep(h1-.12,h1-.3,uv.y)*.6),cut(uv.y,h1));',
      ' vec3 l2=mix(mix(uC1,uC2,.5)*.32,fog*.6,.3);',
      ' c=mix(c,mix(l2,fog*.8,smoothstep(h2-.1,h2-.28,uv.y)*.55),cut(uv.y,h2));',
      ' vec3 near=uC0*1.3+uC1*.08+uC3*.12*smoothstep(h3-.04,h3,uv.y)*(.4+.6*lt);',
      ' c=mix(c,near,cut(uv.y,h3));',
      ' c=mix(c,fog*.8,smoothstep(.25,0.,uv.y)*.25);',
      /* in front: a row of fir tops; they sway with the bass (the tips most), the mountains stay still */
      ' float xs=(x+t*.032)*6.5,tr=0.;',   /* nearest: fastest */
      ' for(int i=-1;i<=1;i++){',
      '  float id=floor(xs)+float(i),h=hash(vec2(id,7.));',
      '  float th=.13+.12*h,f=uv.y/th;',
      '  float sw=(.05*sin(t*.5+h*6.)+.22*uA.x*(.6+.4*sin(t*2.1+h*9.)))*f*f;',
      '  float hw=(1.-f)*(.36+.14*h)*(.72+.28*fract(f*(6.+3.*h)+h));',
      '  float dx=abs(xs-(id+.5+.3*(h-.5))-sw);',
      '  tr=max(tr,smoothstep(hw+.03,hw-.03,dx)*step(f,1.));',
      ' }',
      ' c=mix(c,uC0*.45+uC3*.05*smoothstep(.0,.25,uv.y),tr);',
      '#else',
      ' float xf=x+t*.0015,xn=x+t*.0035;',   /* far and near houses pass at their own speed */
      ' float px=asp/uRes.x;',   /* one pixel in x: the house edges are blended over it, so they glide instead of jumping pixel by pixel */
      ' float n1=floor(xf*16.),h1=.33+.14*hash(vec2(n1,1.))*step(.2,hash(vec2(n1,4.)));',
      ' float g1=.33+.14*hash(vec2(n1+1.,1.))*step(.2,hash(vec2(n1+1.,4.)));',
      ' float n2=floor(xn*9.+.37),h2=.31+.26*pow(hash(vec2(n2,2.)),1.5)*step(.15,hash(vec2(n2,5.)));',
      ' float g2=.31+.26*pow(hash(vec2(n2+1.,2.)),1.5)*step(.15,hash(vec2(n2+1.,5.)));',
      ' float e1=smoothstep(1.-16.*px,1.,fract(xf*16.)),e2=smoothstep(1.-9.*px,1.,fract(xn*9.+.37));',
      ' vec3 far=mix(uC0*1.3,uC1*.35,.4),nb=uC0*1.15;',
      ' c=mix(c,far,mix(cut(uv.y,h1),cut(uv.y,g1),e1));',
      ' c=mix(c,nb,mix(cut(uv.y,h2),cut(uv.y,g2),e2));',
      ' float xw=cut(uv.y,h2-.008)>.5?xn:xf;',   /* windows go with their house */
      ' vec2 w=vec2(xw*90.,uv.y*170.);vec2 wi=floor(w),wf=fract(w);',
      ' float wx=45.*px;',
      ' float on=step(.86,hash(wi+floor(t*.012+hash(wi)*5.)))*smoothstep(.3-wx,.3+wx,wf.x)*smoothstep(1.,1.-2.*wx,wf.x)*step(.35,wf.y)*step(.35,noise(wi*.15+n2));',
      ' float inb=max(cut(uv.y,h2-.008),cut(uv.y,h1-.008)*.5)*step(.305,uv.y);',
      ' c+=mix(uC3,vec3(1.,.85,.6),.3)*on*inb*(.5+.15*uA.w+.06*uA.z*uK.w*hash(wi+3.));',
      '#endif',
      ' return c;',
      '}',
      '#if SCENE==3',
      /* beach at sunset: a palm as silhouette (trunk bent, fronds drooping with notched edges), swaying gently as in a
         side wind (the level lets it swing a little further, never to the beat) */
      'float palm(vec2 p,float bx,float h,float ln,float sw){',
      ' float f=clamp(p.y/h,0.,1.),cx=bx+(ln+sw)*f*f;',
      ' float m=smoothstep(.004,0.,abs(p.x-cx)-.011*(1.-.45*f))*step(p.y,h)*step(0.,p.y);',
      ' vec2 tp=vec2(bx+ln+sw,h);',
      ' if(length(p-tp)<.36){',   /* fronds: each a drooping curve of five pieces, tapered, with a notched edge */
      ' for(int k=0;k<8;k++){',
      '  float fk=float(k),a=-.45+fk*.58+.06*sin(fk*3.7);',
      '  vec2 nd=normalize(vec2(cos(a),.55*sin(a)+.2));',
      '  float L=.24+.05*sin(fk*1.7),dr=1.6+.8*abs(nd.x);',
      '  vec2 pa=tp;',
      '  for(int i=1;i<=5;i++){',
      '   float s1=L*float(i)/5.;',
      '   vec2 pb=tp+nd*s1-vec2(0.,dr*s1*s1+sw*.6*s1);',
      '   vec2 ab=pb-pa,ap=p-pa;float u=clamp(dot(ap,ab)/dot(ab,ab),0.,1.);',
      '   float s=(float(i)-1.+u)/5.;',
      '   float w=.02*pow(sin(3.1416*min(1.,s*1.1)),.5)*(.7+.3*sin(s*L*170.+fk))+.002;',
      '   m=max(m,smoothstep(.003,0.,length(ap-ab*u)-w));',
      '   pa=pb;',
      '  }',
      ' }',
      ' }',
      ' return m;',
      '}',
      'uniform float uProg;',   /* how far the track is (0..1): the sun sets with it, just gone at the end */
      'vec3 beach(vec2 uv,float asp,float t){',
      ' float x=uv.x*asp,hz=.36,set=clamp(uProg/.9,0.,1.),dusk=smoothstep(.86,1.,uProg);',
      ' vec3 top=mix(uC0,vec3(.1,.05,.2),.55),mid=mix(uC1,vec3(.75,.28,.35),.55),hor=mix(uC3,vec3(1.,.55,.22),.6);',
      ' top*=1.-.55*set;mid=mix(mid,mid*vec3(.9,.6,.7),set)*(1.-.45*dusk);hor=mix(hor,hor*vec3(1.,.7,.55),set)*(1.-.35*dusk);',
      ' vec2 sun=vec2(asp*(.5+.12*sin(t*.01+uSeed.x)),hz+mix(.22,-.075,set));',
      ' vec3 c;',
      ' if(uv.y>=hz){',
      '  float y=uv.y-hz;',
      '  c=mix(hor,mid,smoothstep(0.,.25,y));c=mix(c,top,smoothstep(.2,.64,y));',
      '  float sd=length(vec2(x,uv.y)-sun);',
      '  c+=hor*(.35+.25*uA.w)*exp(-sd*sd*12.)+vec3(1.,.75,.45)*smoothstep(.062,.058,sd)*.9;',
      '  vec2 sg=(vec2(x,uv.y)+5.)*110.;float hs=hash(floor(sg)+floor(uSeed*7.)),sr=clamp(1.8*110./uRes.y,.12,.45);',   /* first stars after sunset */
      '  c+=step(.993,hs)*smoothstep(sr,0.,length(fract(sg)-.5))*dusk*smoothstep(.1,.4,y)*vec3(.85,.9,1.)*(.7+.3*sin(t+hs*90.));',
      '  float cl=fbm3(vec2(x*.9+t*.02,y*9.)+uSeed);',   /* thin streaks of cloud lit from below */
      '  c=mix(c,mix(mid,hor,.6)*1.1,smoothstep(.55,.8,cl)*smoothstep(.04,.12,y)*smoothstep(.45,.2,y)*.6);',
      '  float is=.022*ridge(x*3.+uSeed.y,4.)*step(.6,noise(vec2(x*.8+uSeed.x,1.)));',   /* low islands on the horizon */
      '  c=mix(c,top*.6,smoothstep(is+.002,is,y));',
      ' }else{',
      '  float d=hz-uv.y,wash=.5+.5*sin(t*.35),shore=.16+.018*sin(x*1.7+uSeed.x)+.012*noise(vec2(x*4.,3.))+.03*wash;',   /* the surf runs up and back evenly, without the bass */
      '  if(uv.y>shore){',   /* sea: the sky mirrored, darker towards the viewer, the sun's path of glitter */
      '   float wv=(noise(vec2(x*6.,d*50./(d*5.+.1)-t*.25))-.5)*.02*(d*5.+.2);',
      '   float ry=hz+d*.9+wv;c=mix(hor,mid,smoothstep(0.,.25,ry-hz))*.7;',
      '   c=mix(c,top*.7,smoothstep(0.,.2,d));',
      '   float pw=.03+.25*d,path=smoothstep(pw,0.,abs(x-sun.x+wv*2.));',
      '   float sv=smoothstep(-.06,.0,sun.y-hz);path*=sv;',   /* no glitter once the sun is gone */
      '   c+=hor*path*(.25+.2*uA.w);',
      '   c+=vec3(1.,.85,.6)*pow(noise(vec2(x*70.,d*260./(d*4.+.2)-t*.6)),14.)*path*(.6+1.2*uA.z*uK.w);',
      '   for(int k=0;k<3;k++){',   /* waves rolling in: foam lines that move towards the shore and fade */
      '    float ph=fract(t*.07+float(k)/3.),yl=shore+(1.-ph)*(hz-shore)*.6+.008*sin(x*3.+float(k)*2.+t*.05)+.006*noise(vec2(x*6.,float(k)));',
      '    c+=vec3(.9,.85,.8)*smoothstep(.006,0.,abs(uv.y-yl))*ph*(1.-ph)*1.4*(.5+.5*noise(vec2(x*12.,float(k)*5.+floor(t*.07+float(k)/3.))));',
      '   }',
      '   c+=vec3(.95,.9,.85)*smoothstep(.012,0.,uv.y-shore)*(.5+.5*noise(vec2(x*20.,t*.3)));',
      '  }else{',   /* sand: wet and mirroring near the water, dry and warm further down */
      '   float ws=smoothstep(shore-.05,shore,uv.y);',
      '   vec3 sand=mix(vec3(.62,.42,.28),uC2,.25)*mix(.45,.75,uv.y/shore)*(.9+.1*noise(vec2(x*40.,uv.y*60.)));',
      '   c=mix(sand,hor*.45+mid*.2,ws*.7);',
      '  }',
      ' }',
      ' vec3 sil=top*.18;',   /* palms in front, by the album: one or two on the left, one on the right */
      ' float sw=(.012+.01*uA.w)*(.7*sin(t*.35)+.3*sin(t*.13+1.7));',
      ' float m=palm(vec2(x,uv.y+.02),asp*(.08+.06*fract(uSeed.y)),.78,.10,sw);',
      ' m=max(m,palm(vec2(x,uv.y+.06),asp*(.2+.05*fract(uSeed.x)),.52,.06,sw*.8)*step(.4,fract(uSeed.x+uSeed.y)));',
      ' m=max(m,palm(vec2(x,uv.y+.03),asp*(.9-.05*fract(uSeed.x)),.66,-.12,sw*1.1));',
      ' return mix(c,sil,m);',
      '}',
      '#endif',
      '#if SCENE==4',
      /* campfire close up: a fire in a round pit of concrete on a beach at dusk; behind it the sand, the sea and a
         range of hills, the sky from violet to pink. The fire is large in the picture: leaning logs, flames that
         blaze up with loudness, sparks with the highs */
      'vec3 fram(float f){return clamp(vec3(1.6*f,1.6*f*f-.1,2.4*f*f*f*f-.4),0.,1.);}',
      'vec3 camp(vec2 uv,float asp,float t){',
      ' float x=uv.x*asp,ft=uT*.4,hz=.5;',
      ' float amp=.55+.45*uA.w+.15*uA.x;',
      ' vec3 top=mix(vec3(.22,.24,.62),uC0+.1,.2),mid=mix(vec3(.62,.48,.85),uC1,.15),hor=mix(vec3(.98,.62,.68),uC3,.15);',
      ' vec3 c=mix(hor,mid,smoothstep(hz,.68,uv.y));c=mix(c,top,smoothstep(.6,1.,uv.y));',
      ' float cl=fbm3(vec2(x*.7+t*.01,uv.y*7.)+uSeed);',   /* pink streaks of cloud */
      ' c=mix(c,vec3(1.,.55,.6),smoothstep(.55,.8,cl)*smoothstep(.56,.62,uv.y)*smoothstep(.78,.66,uv.y)*.55);',
      ' float hl=hz+.02+.045*ridge(x*1.3+uSeed.y,5.)*smoothstep(.0,.3,x)*(1.-smoothstep(asp-.2,asp,x)*.6);',   /* hills far away */
      ' c=mix(c,mix(top,mid,.4)*.75,smoothstep(.002,0.,uv.y-hl)*step(hz,uv.y));',
      ' if(uv.y<hz){',
      '  float d=hz-uv.y;',
      '  if(d<.055){',   /* the sea: a band of light water, surf at the beach */
      '   c=mix(mix(hor,mid,.5)*.85,top*.7,smoothstep(0.,.055,d));',
      '   c+=vec3(.9,.85,.95)*smoothstep(.004,0.,abs(d-.05-.004*sin(x*9.+t*.4)))*(.4+.3*sin(t*.5));',
      '   c+=vec3(.5)*smoothstep(.002,0.,abs(fract(d*60.-t*.05+noise(vec2(x*3.,d*20.)))-.5)-.47)*.15;',
      '  }else{',   /* sand: violet in the dusk, warm near the fire */
      '   vec3 sand=mix(vec3(.3,.22,.26),uC2*.4+.1,.15)*(.88+.12*fbm3(vec2(x*18.,uv.y*30.)))*(.55+.6*smoothstep(0.,.45,uv.y));',
      '   c=sand;',
      '  }',
      ' }',
      ' vec2 pc=vec2(.45*asp,.07);',   /* the pit, close in front, cut by the lower edge */
      ' vec2 q=vec2(x,uv.y)-pc;',
      ' float gl=exp(-dot(q*vec2(.7,1.2),q*vec2(.7,1.2))*4.)*amp;',
      ' c+=vec3(1.,.5,.2)*gl*.3*step(uv.y,hz);',
      ' vec2 R=vec2(.62,.15);',
      ' float ro=length(q/R),ri=length((q-vec2(0.,.015))/(R*vec2(.84,.66)));',
      ' float body=step(ro,1.)+step(q.y,0.)*step(abs(q.x),R.x*sqrt(max(0.,1.-q.y*q.y/(R.y*R.y))))*0.;',
      ' float outer=smoothstep(1.,.99,ro)+smoothstep(.003,0.,abs(q.x)-R.x)*step(q.y,0.)*step(-.2,q.y);',   /* the wall seen from outside, down to the edge */
      ' float inPit=smoothstep(1.,.985,ri);',
      ' vec3 conc=vec3(.5,.45,.44)*(.82+.18*fbm3(q*40.));',
      ' float side=step(q.y,-.0)*(1.-smoothstep(.99,1.,ro));',
      ' vec3 wallc=conc*(.3+.25*smoothstep(-.2,.05,q.y))+vec3(.55,.25,.1)*gl*.3;',
      ' vec3 rimc=conc*(.6+.15*gl)+vec3(.8,.35,.12)*gl*.5*smoothstep(-.03,.03,q.y);',
      ' c=mix(c,wallc,clamp(outer,0.,1.));',
      ' c=mix(c,rimc,smoothstep(1.,.985,ro)*(1.-inPit));',
      ' float far=smoothstep(-.02,.06,q.y);',   /* inside: the far wall lit by the fire, ash and embers at the bottom */
      ' vec3 inner=mix(vec3(.08,.05,.045)+vec3(.9,.38,.12)*gl*.25,conc*.35+vec3(1.,.45,.15)*gl*.55,far);',
      ' inner+=vec3(1.,.35,.08)*pow(fbm3(q*vec2(30.,60.)+ft*.05),5.)*1.6*(1.-far)*amp*exp(-q.x*q.x*14.);',
      ' c=mix(c,inner,inPit);',
      ' vec2 fp=q-vec2(0.,.03);',   /* the fire */
      ' float xm=1.-smoothstep(.06,.26,abs(fp.x));',
      ' float h=(.26+.18*amp*(.7+.3*noise(vec2(fp.x*5.,ft*.7))))*(.3+.7*xm);',
      ' float y=max(fp.y,0.);',
      ' vec2 fq=vec2(fp.x*10.,y*5.5-ft*3.2);',
      ' float n=fbm4(fq+vec2(fbm3(fq*.7+vec2(0.,ft*.5))*1.3,0.));',
      ' float f=clamp((n*1.65-y/h*1.15+.02)*1.2,0.,1.)*xm*smoothstep(-.01,.02,fp.y);',
      ' vec3 fire=fram(smoothstep(.05,.95,f))*1.1+vec3(1.,.4,.1)*exp(-y/h*2.)*.12*amp*xm;',
      ' for(int k=0;k<5;k++){',   /* logs leaning together over the middle from both sides, one lying in front */
      '  float fk=float(k),sd=fk<1.5?-1.:1.,j=mod(fk,2.);',
      '  vec2 base=vec2(sd*(.12+.08*j),-.012-.01*j),tip=vec2(-sd*(.015+.01*j),.15+.025*j);',
      '  if(k==4){base=vec2(-.19,-.03);tip=vec2(.19,-.018);}',
      '  vec2 ab=tip-base,ap=fp-base;float u=clamp(dot(ap,ab)/dot(ab,ab),0.,1.);',
      '  float r=.017-.005*u,lg=smoothstep(.003,0.,length(ap-ab*u)-r);',
      '  float cr=pow(noise(vec2(u*25.+fk*7.,dot(ap,normalize(vec2(-ab.y,ab.x)))*200.)),4.);',
      '  float lit=smoothstep(-r,r,dot(ap-ab*u,normalize(vec2(-ab.y,ab.x)))*sign(ab.x+.001));',
      '  vec3 lc=vec3(.2,.13,.1)*(.5+.5*lit)*(.75+.25*noise(vec2(u*50.,fk)))+vec3(1.,.38,.08)*(cr*1.4+.3*(1.-u))*amp;',
      '  c=mix(c,lc,lg*(1.-.8*smoothstep(.15,.7,f)));',
      ' }',
      ' c+=fire*step(-.04,fp.y);',
      ' for(int l=0;l<2;l++){',   /* sparks */
      '  float fl=float(l),sz=30.+18.*fl;',
      '  vec2 sq=vec2(fp.x*sz+sin(ft+fp.y*8.)*.8,fp.y*sz-ft*(5.+3.*fl));',
      '  vec2 gi=floor(sq),gf=fract(sq)-.5;',
      '  float hh=hash(gi+fl*13.);',
      '  vec2 o=vec2(.3*sin(ft*2.+hh*20.),hh-.5)*.6;',
      '  c+=vec3(1.,.6,.25)*smoothstep(.1,0.,length(gf-o))*step(.9-.1*uA.z*uK.w,hh)*smoothstep(.1,.25,fp.y)*smoothstep(.7,.25,fp.y)*smoothstep(.1+fp.y*.5,0.,abs(fp.x))*(.6+.6*uA.z);',
      ' }',
      ' return c;',
      '}',
      '#endif',
      '#if SCENE==5',
      '/* a drive on a country road, seen from the driver\'s seat: the road runs in gentle curves to the horizon, the',
      '   centre dashes, the posts and trees at the roadside pass by, now and then a car comes the other way. The light',
      '   follows the real time of day (uSt: sun direction, y = height of the sun): by day sun and blue sky, at dusk warm',
      '   light, at night stars, the cone of the own headlights and the lights of oncoming cars. The pace follows the',
      '   music only gently */',
      'uniform vec4 uSt;',
      'float rX(float d){return 60.*sin(d*.0042+uSeed.x*3.)+26.*sin(d*.0113+uSeed.y*5.);}',
      'float rD(float d){return 60.*.0042*cos(d*.0042+uSeed.x*3.)+26.*.0113*cos(d*.0113+uSeed.y*5.);}',
      'vec3 road(vec2 uv,float asp,float t){',
      ' float hz=.47,F=1.,CAM=1.15,s=t*14.;',
      ' float X0=rX(s),D0=rD(s);',
      ' float sy=uSt.y,day=smoothstep(-.1,.1,sy),dusk=smoothstep(.35,.02,abs(sy+.02))*(1.-smoothstep(.25,.45,sy)),night=1.-day;',
      ' float hi=smoothstep(.35,.8,sy);   /* a high sun (summer around noon): deeper blue, clearer air, lusher green */',
      ' float HZD=day>.5?mix(380.,750.,hi):220.;   /* haze distance */',
      ' /* the sky */',
      ' vec3 zen=mix(vec3(.012,.018,.05),mix(mix(vec3(.18,.36,.72),vec3(.08,.27,.78),hi),uC0*1.2+.08,.25-.1*hi),day);',
      ' vec3 hor=mix(vec3(.04,.05,.1),mix(mix(vec3(.62,.74,.88),vec3(.66,.8,.95),hi),uC3*.5+.4,.2-.1*hi),day);',
      ' hor=mix(hor,vec3(1.,.55,.3),dusk*.75);zen=mix(zen,vec3(.25,.2,.45),dusk*.4);',
      ' float az=atan(uSt.x,-uSt.z);',
      ' vec2 sun=vec2(asp*(.5+.35*sin(az)),hz+.85*sy);',
      ' vec2 p=vec2(uv.x*asp,uv.y);',
      ' vec3 c;',
      ' float x=p.x-.5*asp;',
      ' if(uv.y>=hz){',
      '  float y=uv.y-hz;',
      '  c=mix(hor,zen,smoothstep(0.,.45,y));',
      '  float sd=length(p-sun);',
      '  c+=mix(vec3(1.,.6,.3),vec3(1.,.95,.85),day)*(exp(-sd*sd*14.)*(.25+.3*dusk)+smoothstep(.034,.03,sd)*1.2)*smoothstep(-.06,.02,sy);',
      '  vec2 sg=(p+5.)*120.;float hs=hash(floor(sg)+floor(uSeed*7.)),sr=clamp(1.8*120./uRes.y,.12,.45);',
      '  c+=step(.994,hs)*smoothstep(sr,0.,length(fract(sg)-.5))*night*smoothstep(.04,.2,y)*vec3(.85,.9,1.)*(.7+.3*sin(t*.5+hs*90.));',
      '  float cl=fbm3(vec2(p.x*1.2+t*.004,y*6.)+uSeed);',
      '  c=mix(c,mix(hor,vec3(1.),.35*day)*mix(.25,1.,day)+vec3(.3,.12,.05)*dusk,smoothstep(.55,.8,cl)*smoothstep(.03,.15,y)*.6);',
      '  /* hills far away, then a band of forest; they turn with the road */',
      '  float sx=x/F+D0*.6;',
      '  float h1=.05+.07*ridge(sx*1.3+uSeed.y,1.),h2=.012+.03*ridge(sx*5.+uSeed.x,2.)+.012*noise(vec2(sx*40.,3.));',
      '  vec3 fog=mix(hor,zen,.15);',
      '  c=mix(c,mix(fog,uC1*.4*mix(.15,1.,day),.35),smoothstep(.002,0.,y-h1));',
      '  c=mix(c,mix(fog,uC1*.25*mix(.1,.8,day)+vec3(.02,.05,.02)*day,.55),smoothstep(.002,0.,y-h2));',
      ' }else{',
      '  float dz=hz-uv.y,z=CAM*F/dz;',
      '  float pw=z/(F*uRes.y);   /* one pixel in metres at this depth */',
      '  float wx=x*z/F;   /* metres across from the camera */',
      '  float rc=rX(s+z)-X0-D0*z-1.75;   /* the middle of the road; we drive on the right lane */',
      '  float lx=wx-rc,ad=abs(lx),dd=s+z;',
      '  float lit=mix(.06,1.,day);   /* light: ambient by day, at night mainly the own headlights */',
      '  float beam=night*exp(-z/40.)*smoothstep(.3*z+2.,.12*z+.8,abs(wx+.3))*1.5;',
      '  float fn=noise(vec2(wx*.05,dd*.02)+uSeed);   /* meadows and fields in patches */',
      '  vec3 g=mix(mix(mix(vec3(.17,.25,.1),vec3(.2,.34,.09),hi),mix(vec3(.3,.28,.14),vec3(.42,.38,.14),hi),smoothstep(.45,.7,fn)),uC2*.45,.2)*(.85+.3*noise(vec2(wx*.6,dd*.3)))*(.92+.08*step(.5,fract(dd/24.)));',
      '  float isg=step(4.6,ad);',
      '  vec3 col=g;',
      '  if(ad<4.6)col=mix(vec3(.3,.28,.25),vec3(.42,.4,.36),noise(vec2(wx*3.,dd*2.)));   /* gravel shoulder */',
      '  if(ad<3.6){',
      '   col=vec3(.17,.17,.18)*(.85+.15*noise(vec2(wx*6.,dd*3.)))+vec3(.03)*step(.5,fract(dd/60.))*.0;',
      '   float edge=smoothstep(.07+pw,.07-pw,abs(ad-3.3));',
      '   float dash=step(fract(dd/12.),.5);',
      '   float dzp=z*z/(CAM*F*uRes.y);',
      '   dash=mix(dash,.5,smoothstep(2.,10.,dzp));',
      '   float mid=smoothstep(.065+pw,.065-pw,ad)*dash;',
      '   col=mix(col,vec3(.85),clamp(edge+mid,0.,1.)*(1.-smoothstep(100.,300.,z)*.6));',
      '  }',
      '  col*=(lit+beam*mix(1.,.45,isg))*mix(vec3(1.),vec3(1.,.72,.55),dusk*.6);',
      '  col+=vec3(1.,.95,.8)*beam*.02;',
      '  vec3 hz2=mix(mix(hor,zen,.15),uC1*.25*mix(.1,.8,day)+vec3(.02,.05,.02)*day,.55);',
      '  c=mix(col,mix(hor*mix(.6,1.,day),hz2,smoothstep(120.,500.,z)),1.-exp(-z/HZD));   /* haze towards the horizon, into the colour of the forest band */',
      ' }',
      ' /* the roadside: posts every 50 m, trees at random; zb keeps the nearest drawn so far, so a tree far away on',
      '   the other side of a curve never covers a nearer one */',
      ' float zb=1e9;',
      ' for(int side=0;side<2;side++){',
      '  float sg=side==0?-1.:1.;',
      '  for(int i=13;i>=0;i--){',
      '   float sp=19.,k=floor(s/sp)+1.+float(i),hh=hash(vec2(k,sg+3.));',
      '   float zi=k*sp+sp*.6*hash(vec2(k,sg))-s;',
      '   if(zi<2.||hh>.62)continue;',
      '   float off=7.+14.*hash(vec2(k,sg+7.));',
      '   float cx=.5*asp+F*(rX(s+zi)-X0-D0*zi-1.75+sg*off)/zi,gy=hz-CAM*F/zi,sc=F/zi;',
      '   float th=(5.+6.*hash(vec2(k,sg+9.)))*sc,tw=(2.+2.*hash(vec2(k,sg+11.)))*sc;',
      '   vec2 q=vec2(p.x-cx,uv.y-gy);',
      '   float cone=hash(vec2(k,sg+13.))<.5?1.:0.;',
      '   vec2 qn=q/sc;float lum=noise(qn*2.2+k*1.7)-.5;',
      '   float cr=cone>.5?step(abs(q.x),tw*(.5+.25*lum)*(1.-(q.y-th*.22)/(th*.78))*(.8+.2*step(.5,fract(qn.y*1.4))))*step(th*.18,q.y)*step(q.y,th)',
      '                   :step(length(vec2(q.x/tw,(q.y-th*.6)/(th*.42*1.4))),.47+.22*lum+.08*(noise(qn*7.+k)-.5));',
      '   float tr=step(abs(q.x),.09*sc+.001)*step(0.,q.y)*step(q.y,th*.45);',
      '   float m=max(cr,tr);',
      '   if(m>0.&&zi<zb){zb=zi;',
      '    vec3 tc=mix(vec3(.04,.08,.03),uC2*.3+vec3(.02,.06,.02),.4)*mix(.1,1.,day)*(.55+.6*noise(qn*6.+k))*(cr>.5?1.+.35*day*smoothstep(-.3,.3,q.x/tw*sign(uSt.x+.001)):.7);',
      '    tc=mix(tc,hor*mix(.5,1.,day),1.-exp(-zi/HZD));',
      '    c=mix(c,tc,m);',
      '   }',
      '  }',
      '  for(int i=7;i>=0;i--){',
      '   float k=floor(s/50.)+1.+float(i),zi=k*50.-s;',
      '   if(zi<2.)continue;',
      '   float cx=.5*asp+F*(rX(s+zi)-X0-D0*zi-1.75+sg*4.1)/zi,gy=hz-CAM*F/zi,sc=F/zi;',
      '   vec2 q=vec2(p.x-cx,uv.y-gy);',
      '   float m=step(abs(q.x),.07*sc+.0008)*step(0.,q.y)*step(q.y,1.*sc);',
      '   if(m>0.&&zi<zb){zb=zi;',
      '    float rf=step(.75*sc,q.y)*step(q.y,.88*sc);',
      '    vec3 pc=mix(vec3(.05),vec3(.85),day*.9)*mix(1.,.0,rf);',
      '    pc+=mix(vec3(1.,.4,.1),vec3(.9),step(0.,sg))*rf*(.3*day+night*(2.5*exp(-zi/80.)+.1));',
      '    c=mix(c,pc,m*(1.-smoothstep(150.,350.,zi)));',
      '   }',
      '  }',
      ' }',
      ' /* now and then a car comes the other way, on the left lane */',
      ' float P=20.,cyc=floor(t/P),ph=fract(t/P);',
      ' if(hash(vec2(cyc,5.)+uSeed)<.75){',
      '  float zc=420.*(1.-ph)-12.;',
      '  if(zc>2.){',
      '   float lc=rX(s+zc)-X0-D0*zc-3.5;',
      '   float cx=.5*asp+F*lc/zc,gy=hz-CAM*F/zc,sc=F/zc;',
      '   vec2 q=vec2(p.x-cx,uv.y-gy);',
      '   float hw=.9*sc,bh=.75*sc,ch=1.4*sc;',
      '   float body=step(abs(q.x),hw)*step(.15*sc,q.y)*step(q.y,bh);',
      '   float cab=step(abs(q.x),hw*(.78-.25*(q.y-bh)/(ch-bh)))*step(bh,q.y)*step(q.y,ch);',
      '   float wh=step(abs(abs(q.x)-hw*.72),.18*sc)*step(0.,q.y)*step(q.y,.3*sc);',
      '   float hk=hash(vec2(cyc,9.)+uSeed);   /* the usual car colours, now and then one in a colour of the cover */',
      '   vec3 cc=hk<.16?vec3(.75,.76,.78):hk<.3?vec3(.45,.47,.5):hk<.42?vec3(.05,.05,.06):hk<.52?vec3(.55,.06,.05):hk<.6?vec3(.08,.15,.4):hk<.67?vec3(.08,.22,.12):hk<.73?vec3(.7,.55,.15):hk<.79?vec3(.92,.92,.9):hk<.85?vec3(.3,.18,.1):uC1*.8;',
      '   cc*=mix(.08,1.,day);',
      '   vec3 gl=mix(hor*.3,zen*.4,.5)*mix(.2,1.,day);',
      '   float fz=1.-exp(-zc/HZD);',
      '   float vis=step(zc,zb);   /* behind a nearer tree or post: hidden */',
      '   c=mix(c,mix(vec3(.02),hor,fz),wh*vis);',
      '   c=mix(c,mix(cc,hor,fz),body*vis);',
      '   c=mix(c,mix(gl,hor,fz),cab*vis);',
      '   /* headlights: always a little, at night two bright glows with a glare, a glow on the road in front */',
      '   vec2 l1=q-vec2(-hw*.68,.5*sc),l2=q-vec2(hw*.68,.5*sc);',
      '   float rr=.11*sc+.0012;',
      '   float hl=smoothstep(rr,0.,length(l1))+smoothstep(rr,0.,length(l2));',
      '   float gw=exp(-dot(l1,l1)/(rr*rr*30.))+exp(-dot(l2,l2)/(rr*rr*30.));',
      '   c+=vec3(1.,.95,.85)*(hl*(.3+1.7*night)+gw*night*.5*(.3+.7*exp(-zc/150.)));',
      '   if(uv.y<gy)c+=vec3(1.,.9,.7)*night*.25*exp(-zc/120.)*exp(-pow(q.x/(1.5*hw+.01),2.))*smoothstep(.0,.04,gy-uv.y)*exp(-(gy-uv.y)/(.4*sc+.01));',
      '  }',
      ' }',
      ' /* the own bonnet at the bottom: dark paint, the sky mirrored in it, a soft highlight */',
      ' float bx=x/(.62*asp),hy=.085+.045*(1.-bx*bx);',
      ' if(uv.y<hy){',
      '  float k=uv.y/hy;',
      '  vec3 paint=mix(uC0*.5+.02,vec3(.05,.06,.08),.4);',
      '  vec3 refl=mix(hor,zen,k)*mix(.18,.45,day);',
      '  c=paint+refl*(.3+.7*k*k)+vec3(1.)*smoothstep(.02,0.,abs(k-.82))*.05*(.4+.6*day);',
      '  c=mix(c,c*.6,smoothstep(.75,1.,abs(bx)));',
      ' }',
      ' return c;',
      '}',
      '#endif',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;float t=uT;',
      '#if SCENE==3',
      ' vec3 c=beach(uv,asp,t);',
      '#elif SCENE==4',
      ' vec3 c=camp(uv,asp,t);',
      '#elif SCENE==5',
      ' vec3 c=road(uv,asp,t);',
      '#elif SCENE==1',
      ' vec3 c=land(uv,asp,t);',
      '#else',
      '#if SCENE==0',
      ' float hz=.385;',
      '#else',
      ' float hz=.30;',
      '#endif',
      ' vec3 c;',
      ' if(uv.y>=hz)c=land(uv,asp,t);',
      ' else{',
      '  float d=hz-uv.y;',
      '  float wv=(noise(vec2(uv.x*asp*4.,d*40./(d*4.+.2)-t*.22))-.5)*.008*(1.+.6*uA.x)*(d*4.+.1);',
      '  wv+=.003*sin(uv.x*asp*3.+d*25.-t*.5)*uA.x;',
      '#if SCENE==2',
      '  wv+=(noise(vec2(uv.x*asp*40.,d*4.))-.5)*.01;',
      '  d*=1.+.6*noise(vec2(uv.x*asp*12.,d*2.));',
      '#endif',
      '  vec2 r=vec2(uv.x+wv,hz+d*1.1);',
      '  c=land(r,asp,t)*.55+uC0*.3;',
      '  c*=.75+.25*noise(vec2(uv.x*asp*25.,d*6.));',
      '  c+=uC3*pow(noise(vec2(uv.x*asp*45.,d*140.+t*.5)),22.)*(.1+.2*uA.z*uK.w)*smoothstep(.0,.08,d);',
      ' }',
      '#endif',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Fireplace: a modern gas fireplace set into a wall of light stone in a living room at night: a long, low glass
       box, a row of flames rising from a bed of glass beads (blue at the burner, orange and yellow above), the glass
       mirroring them; beside it a tall window onto city lights. Loudness lets the flames grow slowly (no flashing to
       the beat), bass lifts them a little, highs make the beads glint; the flames flicker at their own steady pace */
    fire: [
      'vec2 leaf(vec2 p,vec2 o,float an,float L,float W,float bend){',   /* one leaf: a curved midrib, pointed at both ends; y = lit edge and midrib */
      ' vec2 d=vec2(cos(an),sin(an)),n=vec2(-d.y,d.x),q=p-o;',
      ' float u=dot(q,d)/L,v=dot(q,n)-bend*L*u*u;',
      ' float w=W*L*pow(max(0.,sin(3.1416*clamp(u,0.,1.))),.8);',
      ' float a=smoothstep(.006,-.002,abs(v)-w)*step(0.,u)*step(u,1.);',
      ' return vec2(a,a*(smoothstep(.55,1.,v/max(w,.001))*.8+smoothstep(.004,0.,abs(v))*.35));',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-vec2(.5*uRes.x,0.))/uRes.y;',
      ' float asp=uRes.x/uRes.y,t=uT*.4+uSeed.x*.1;',
      ' float amp=.55+.45*uA.w+.12*uA.x;',
      ' float x0=-.6,x1=.44,y0=.33,y1=.57,yb=.347,xs2=x1+.075;',   /* front glass, bead bed, and the side glass going round the corner to xs2 */
      ' float kk=clamp((p.x-x1)/(xs2-x1),0.,1.),sb=y0+.012*kk,st=y1-.02*kk;',   /* the side pane recedes: its edges converge */
      ' vec2 fc=vec2(clamp(p.x,x0,x1),y0+.04);',
      ' float glow=exp(-pow(length((p-fc)*vec2(1.,1.8)),2.)*7.)*amp;',   /* light of the flames on the room */
      ' float mv=sin(p.x*3.+p.y*5.+fbm4(p*2.2+uSeed)*7.);',   /* stone: light marble with thin, irregular veins */
      ' float vein=pow(1.-abs(mv),22.)*.7+pow(1.-abs(sin(p.x*7.-p.y*4.+fbm3(p*4.+3.)*5.)),40.)*.3;',
      ' vec3 stone=mix(vec3(.62,.6,.58),uC1*.6+.3,.12)*(1.-vein*.35)*(.92+.08*noise(p*60.));',
      ' vec3 c=stone*(.16+.05*uv.y)+stone*vec3(1.,.62,.35)*glow*.75;',
      ' c*=1.-.35*smoothstep(xs2-.03,xs2,p.x);',   /* the wall ends at the corner, its edge in shade */
      ' float wx=xs2;',   /* beyond the corner: a tall window, city lights at night */
      ' if(p.x>wx&&p.y>.1){',
      '  vec2 w=p-vec2(wx,.1);',
      '  vec3 wc=mix(vec3(.01,.015,.04),uC0*.25+vec3(.02,.03,.08),smoothstep(0.,.9,w.y));',
      '  for(int k=0;k<2;k++){',   /* two rows of towers, their windows lit */
      '   float fk=float(k),bw=.05+.03*fk,bi=floor(w.x/bw+fk*.37),bh=.25+.35*hash(vec2(bi,fk+2.))-.12*fk;',
      '   float inb=step(w.y,bh);',
      '   vec2 wg=vec2(w.x*90.,w.y*120.),wi=floor(wg),wf=fract(wg);',
      '   float lit=step(.7,hash(wi+bi+fk*30.))*step(.3,wf.x)*step(.35,wf.y);',
      '   vec3 tc=mix(vec3(.015,.018,.03),vec3(.03,.035,.05),fk);',
      '   vec3 lc=mix(vec3(1.,.8,.55),mix(uC3,vec3(.7,.85,1.),.5),step(.75,hash(wi+7.)));',
      '   wc=mix(wc,tc+lc*lit*(.5-.25*fk),inb);',
      '  }',
      '  wc+=vec3(.6,.4,.3)*glow*.08;',   /* the fire mirrored faintly in the pane */
      '  c=mix(c,wc,smoothstep(.0,.004,p.x-wx-.004));',
      ' }',
      ' float floor_=smoothstep(.1,.097,p.y);',   /* floor, dark wood, the fire's light on it */
      ' c=mix(c,vec3(.05,.035,.03)*(.8+.2*noise(vec2(p.x*3.,p.y*80.)))+vec3(.5,.25,.1)*glow*.35*smoothstep(-.3,.1,p.y),floor_);',
      ' float inF=step(x0,p.x)*step(p.x,x1)*step(y0,p.y)*step(p.y,y1);',
      ' float inS=step(x1,p.x)*step(p.x,xs2)*step(sb,p.y)*step(p.y,st);',
      ' if(inF+inS>.5){',   /* inside the glass box (the side pane mapped onto the same box) */
      '  vec2 pp=inS>.5?vec2(p.x,y0+(p.y-sb)/(st-sb)*(y1-y0)):p;',
      '  float d=pp.y-yb;',
      '  vec3 ic=vec3(.012,.01,.012)+vec3(.25,.12,.05)*glow*.25*smoothstep(y1,y0,pp.y);',
      '  float bead=step(d,0.);',   /* bed of glass beads, glinting */
      '  vec2 bg=pp*vec2(260.,300.);float bh=hash(floor(bg));',
      '  ic=mix(ic,vec3(.05,.05,.06)+vec3(1.,.55,.2)*glow*.25+vec3(.9,.8,.6)*step(.93,bh)*(.3+.6*uA.z*uK.w)*(.5+.5*sin(t*3.+bh*40.)),bead);',
      '  float xs=pp.x;',
      '  float hh=(.07+.1*amp)*(.45+.55*fbm3(vec2(xs*5.,t*.8)))*smoothstep(x0,x0+.04,xs)*smoothstep(xs2,xs2-.03,xs);',
      '  vec2 q=vec2(xs*34.,d*20.-t*5.5);',
      '  float n=fbm4(q+vec2(fbm3(q*.6+vec2(0.,t))*1.4,0.));',
      '  float tongue=pow(.5+.5*sin(xs*95.+n*4.),1.5);',   /* many thin tongues side by side */
      '  float f=clamp(n*1.35*(.55+.45*tongue)-d/hh,0.,1.)*step(0.,d);',
      '  vec3 fl=vec3(1.4,.55,.12)*smoothstep(.0,.35,f)+vec3(.6,.55,.3)*smoothstep(.45,.95,f);',
      '  fl=mix(fl,vec3(.12,.3,1.)*1.3*smoothstep(.0,.25,f),smoothstep(.02,.004,d));',   /* blue at the burner */
      '  ic+=fl+vec3(1.,.42,.1)*exp(-max(d,0.)/hh*1.6)*.14*amp*smoothstep(x0,x0+.06,xs)*smoothstep(xs2,xs2-.05,xs);',   /* warm haze over the flames */
      '  float top=smoothstep(.006,0.,y1-pp.y)+smoothstep(.004,0.,pp.y-y0);',   /* glass edges and a soft reflection */
      '  ic+=vec3(.3,.3,.32)*top*.4;',
      '  ic+=fl*.15*smoothstep(.06,.0,abs(pp.y-(y1-.03)));',
      '  if(inS>.5)ic=ic*.7+vec3(.09,.09,.1)*smoothstep(.0,1.,kk)*(1.-kk)*2.;',   /* seen at an angle: dimmer, a sheen on the glass */
      '  c=ic;',
      ' }',
      ' float inX=step(x0,p.x)*step(p.x,x1);',   /* the frame: slim, and only a hair of a post at the corner */
      ' float fr=max(smoothstep(.004,0.,abs(p.y-y0)),smoothstep(.004,0.,abs(p.y-y1)))*inX;',
      ' fr=max(fr,smoothstep(.004,0.,abs(p.x-x0))*step(y0,p.y)*step(p.y,y1));',
      ' float inK=step(x1,p.x)*step(p.x,xs2);',
      ' fr=max(fr,max(smoothstep(.003,0.,abs(p.y-sb)),smoothstep(.003,0.,abs(p.y-st)))*inK);',
      ' c=mix(c,vec3(.02),fr*.8);',
      ' c+=vec3(.5,.45,.4)*smoothstep(.0015,0.,abs(p.x-x1))*step(y0,p.y)*step(p.y,y1)*.35;',
      ' c+=vec3(1.,.55,.2)*exp(-pow(length((p-fc)*vec2(.9,2.4)),2.)*30.)*.05*amp;',
      ' float lx=-.5*asp;',   /* a house plant in front on the left, only some of its leaves, out of focus */
      ' vec2 pl=vec2(0.);',
      ' for(int k=0;k<9;k++){',
      '  float fk=float(k),sw=.012*sin(t*.3+fk*1.3);',
      '  vec2 o=vec2(lx-.06,.16+.022*fk+.03*hash(vec2(fk,2.)));',
      '  vec2 lf=leaf(p,o,-.55+.15*fk+sw+.1*hash(vec2(fk,4.)),.24+.18*hash(vec2(fk,1.)),.07,-.6-.4*hash(vec2(fk,8.)));',
      '  pl=lf.x>pl.x?lf:pl;',
      ' }',
      ' vec3 pc=vec3(.014,.03,.018)+vec3(.02,.04,.03)*noise(p*30.)+vec3(.5,.26,.08)*glow*(.05+.3*pl.y);',
      ' c=mix(c,pc,pl.x*.96);',
      ' c*=1.-.35*smoothstep(.5,1.,length((uv-.5)*vec2(1.2,1.)));',
      ' gl_FragColor=vec4(finish(c,uv),1.);',
      '}'
    ].join('\n'),
    /* Camera flight (2.5D): the cover as a relief. Brightness, smoothed wide (so faces and fine shapes do not warp), and the
       height in the picture (lower is nearer) are read as nearness, and the
       picture is shifted by the camera per depth (parallax), so bright parts stand out in front of dark ones. The
       camera glides slowly over the whole cover (about a minute for a pass) and zooms in and out (no bass push, too
       restless); mids sway it a little, highs make dust in the light glitter, level brightens. Far parts are a little
       darker and softer. Without a readable cover a relief of the palette (noise) */
    /* Fractal: a Julia set z^2+c that keeps changing its form. c walks along the edge of the Mandelbrot set's main
       cardioid (there the shapes are richest: spirals, chains, branches): its place per album (uSeed), a slow walk with
       the flow time, and the track's course (uProg) carry it on, so a track ends in another form than it began.
       Energy and the loudness of the last half minute (uK.x) push c a little outward: the figure breaks up into finer
       branches. Bass: the figure breathes (a small zoom) and its inside glows, highs: the fine edges light up (distance
       estimate), level: the halo. Never an endless zoom (that would turn into pixels): only a gentle drift in and out.
       uLay per album like Geometric (artGeoLayout): 0 the whole figure, 1 spiral (close up on its spiral centre, the
       alpha fixed point), 2 kaleidoscope (six mirrored segments, turning slowly). Costs about as much as Fluid */
    fractal: [
      'uniform float uProg,uLay;',
      'vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}',
      'vec2 csq(vec2 w){float r=length(w);return vec2(sqrt(max(0.,.5*(r+w.x))),(w.y<0.?-1.:1.)*sqrt(max(0.,.5*(r-w.x))));}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT,lv=clamp((uK.x-2.2)/2.,0.,1.);',
      ' float th=uSeed.x*.9+uSeed.y*.37+t*.018+uProg*1.4+.3*sin(t*.011);',
      ' vec2 e1=vec2(cos(th),sin(th));',
      ' vec2 c=(.5*e1-.25*cm(e1,e1))*(1.006+.03*lv);',
      ' float ra=t*.015+uSeed.x;',
      ' vec2 cs=vec2(cos(ra),sin(ra));',
      ' p=cm(p,cs);',
      ' float zm,br=1.-.035*uA.x;',
      ' vec2 o=vec2(0.);',
      ' if(uLay>1.5){',
      '  float a=atan(p.y,p.x),sg=6.2832/6.;',
      '  a=abs(mod(a+t*.01,sg)-.5*sg);',
      '  p=length(p)*vec2(cos(a),sin(a));',
      '  zm=.9+.25*sin(t*.021+uSeed.y);',
      '  o=vec2(-.15+.2*sin(t*.009),0.);',
      ' }else if(uLay>.5){',
      '  o=.5-csq(vec2(.25,0.)-c);',
      '  zm=.32+.12*sin(t*.023+uSeed.y);',
      ' }else{',
      '  zm=1.05+.3*sin(t*.023+uSeed.y);',
      '  o=.12*vec2(sin(t*.017+uSeed.y),cos(t*.013));',
      ' }',
      ' zm*=1.9*br;',
      ' vec2 z=o+p*zm,dz=vec2(1.,0.);',
      ' float px=zm/uRes.y,tr=9.,tl=9.,m2=0.,n=0.;',
      ' for(int i=0;i<64;i++){',
      '  dz=2.*cm(z,dz);',
      '  z=cm(z,z)+c;',
      '  m2=dot(z,z);',
      '  tr=min(tr,abs(length(z)-.45));',            /* orbit traps: a ring and a line, for the patterns inside */
      '  tl=min(tl,abs(z.x*cs.y-z.y*cs.x));',
      '  if(m2>256.)break;',
      '  n+=1.;',
      ' }',
      ' vec3 col;',
      ' if(m2>256.){',
      '  float sm=n+1.-log2(log2(m2)*.5);',           /* smooth iteration count */
      '  float de=.25*sqrt(m2)*log(m2)/length(dz);',   /* distance to the figure */
      '  float f=sm*.06-t*.04;',                        /* colour bands that flow slowly outward */
      '  vec3 b=mix(uC1,uC2,.5+.5*cos(6.2832*f));',
      '  float g=smoothstep(1.,30.,sm);',
      '  col=mix(uC0,b,.25+.75*sqrt(g));',
      '  col*=.75+.25*cos(6.2832*(f*2.+.3));',
      '  col+=b*.6*exp(-de/(px*14.))*(.5+.5*uA.w);',
      '  col+=uC3*exp(-de/(px*(1.2+2.5*uA.z)))*(.35+.65*uA.z)*g;',
      '  col+=uC3*.2*exp(-tl*30.)*g;',
      ' }else{',
      '  col=uC0*.6+uC2*.5*exp(-tr*12.)*(.75+.35*uA.x)+uC3*.4*exp(-tl*40.);',
      ' }',
      ' gl_FragColor=vec4(finish(col,uv),1.);',
      '}'
    ].join('\n'),
    /* Pieces: the cover is taken apart and put together again, each round another way (artcore.js artPiecesStep) */
    pieces: [
      'uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;uniform vec4 uSt;',
      '/* Pieces: the cover falls apart and the pieces leave the picture, each round another way, while behind them the whole',
      '   cover comes forward again. uSt from art.js (artcore.js artPiecesStep): x = the way (0 puzzle, 1 sand, 2 split-flap',
      '   tiles, 3 polaroids, 4 glass, 5 explosion, 6 shredder, 7 torn apart, 8 honeycomb, 9 glitch, 10 melting, 11 blinds), y = how far (0 whole .. 1 all gone, the cover behind in full),',
      '   z = 1 when the round was started by a new cover (the pieces show the old one, the new one comes up behind), w = seed */',
      'vec3 covm(vec2 st,float m){st=clamp(st,.002,.998);st.y=1.-st.y;vec3 c=mix(texture2D(uCovA,st).rgb,texture2D(uCovB,st).rgb,m);',
      ' vec3 pc=mix(uC0,mix(uC1,uC2,st.x),smoothstep(.1,.9,st.y+.2*fbm3(st*3.+uSeed)));return mix(pc,c,uCov);}',
      'float FM;   /* the cover the pieces show */',
      'vec3 cov(vec2 st){return covm(st,FM);}',
      'mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}',
      'float h2(vec2 p){return hash(p+uSt.w*13.1);}',
      'float tabX(float i,float j,float N){return (i<=0.||i>=N)?0.:(h2(vec2(i,j*1.7+.3))<.5?-1.:1.);}',
      'float tabY(float i,float j,float N){return (j<=0.||j>=N)?0.:(h2(vec2(i*1.3+.7,j))<.5?-1.:1.);}',
      'float jig(vec2 u,float i,float j,float N){',
      ' float r=tabX(i+1.,j,N),l=-tabX(i,j,N),t=tabY(i,j+1.,N),b=-tabY(i,j,N);',
      ' float m=step(max(abs(u.x),abs(u.y)),.5);',
      ' vec2 c0=vec2(.62,0.),c1=vec2(-.62,0.),c2=vec2(0.,.62),c3=vec2(0.,-.62);',
      ' float o=max(max(step(length(u-c0),.17)*step(.5,r),step(length(u-c1),.17)*step(.5,l)),max(step(length(u-c2),.17)*step(.5,t),step(length(u-c3),.17)*step(.5,b)));',
      ' vec2 d0=vec2(.38,0.),d1=vec2(-.38,0.),d2=vec2(0.,.38),d3=vec2(0.,-.38);',
      ' float n=max(max(step(length(u-d0),.17)*step(r,-.5),step(length(u-d1),.17)*step(l,-.5)),max(step(length(u-d2),.17)*step(t,-.5),step(length(u-d3),.17)*step(b,-.5)));',
      ' return max(m,o)*(1.-n);',
      '}',
      '/* glass: the shard (ring, sector) at q around the point of impact ic; -1 outside the cover */',
      'vec2 shard(vec2 q,vec2 ic,float M){',
      ' if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)return vec2(-1.);',
      ' vec2 d=q-ic;float r=length(d),ph=atan(d.y,d.x);',
      ' float k0=floor(pow(r/.035,1./1.35)),k=-1.;',
      ' for(int i=-1;i<=1;i++){',
      '  float kk=k0+float(i);if(kk<0.)continue;',
      '  float r0=kk<.5?0.:.035*pow(kk,1.35)*(1.+.22*sin(ph*3.+kk)+.08*sin(ph*7.+kk*2.));',
      '  float r1=.035*pow(kk+1.,1.35)*(1.+.22*sin(ph*3.+kk+1.)+.08*sin(ph*7.+kk*2.+2.));',
      '  if(r>=r0&&r<r1)k=kk;',
      ' }',
      ' if(k<0.)return vec2(-1.);',
      ' float u=(ph+3.1416)/6.2832*M,m=floor(u);',
      ' float b=.32*(h2(vec2(k,mod(m+1.,M)+40.))-.5);',
      ' if(u-m>1.+b-.0001)m+=1.;',
      ' float b0=.32*(h2(vec2(k,mod(m,M)+40.))-.5);',
      ' if(u-m<b0)m-=1.;',
      ' return vec2(k,mod(m,M));',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT,asp=uRes.x/uRes.y;',
      ' int v=int(uSt.x+.5);float ar=clamp(uSt.y,0.,1.),old=uSt.z;',
      ' float a=min(ar/.58,1.);   /* the first half: the pieces leave, the second half: the cover comes in */',
      ' float S=.84;',
      ' vec2 s=p/S+.5;   /* cover coordinates, y up */',
      ' float px=1./(S*uRes.y);',
      ' FM=uCovMix*(1.-old);',
      ' float BM=max(uCovMix,old);',
      ' /* the room: the cover\'s own colours carried softly outwards from its edge, darker and more blurred the further',
      '    away, with a faint shadow round the cover, so the cover seems to float in front of it */',
      ' vec2 ce=clamp(s,0.,1.);float od=length(s-ce);',
      ' vec2 g=ce*4.,gi=floor(min(g,3.999)),gf=smoothstep(0.,1.,g-gi);   /* a coarse 5 x 5 grid of the cover, each point',
      '    the mean of 4 samples, smoothly in between: a soft, steady blur */',
      ' vec3 g00=vec3(0.),g10=vec3(0.),g01=vec3(0.),g11=vec3(0.);',
      ' for(int i=0;i<4;i++){vec2 o=vec2(i==1||i==3?.06:-.06,i>1?.06:-.06);',
      '  g00+=covm(gi/4.+o,BM);g10+=covm((gi+vec2(1.,0.))/4.+o,BM);g01+=covm((gi+vec2(0.,1.))/4.+o,BM);g11+=covm((gi+1.)/4.+o,BM);}',
      ' vec3 bg=mix(mix(g00,g10,gf.x),mix(g01,g11,gf.x),gf.y)*.25;',
      ' bg=mix(bg,(g00+g10+g01+g11)*.0625,smoothstep(0.,.8,od));   /* further out only the mean colour of the nearby part */',
      ' bg=mix(uC0*.4,bg,.8)*mix(.8,.4,smoothstep(0.,.7,od))*(1.-.2*length(p))*(1.-.35*smoothstep(.06,0.,od)*step(.0001,od));',
      ' bg+=uC1*.03*fbm3(p*2.+t*.01);',
      ' /* behind: after the pieces have left the new cover comes in, each round another way (from the seed):',
      '    0 grows from a point, 1 spins in, 2 turns in like a card, 3 unfolds from the top edge, 4 flies in from the side,',
      '    5 tiles that grow each from its own point */',
      ' float eg=clamp((ar-.5)/.5,0.,1.),ea=1.-(1.-eg)*(1.-eg),bz=max(ea,.001);   /* starts as the last pieces leave */',
      ' int en=int(mod(floor(uSt.w*7.3),6.));',
      ' vec2 bs=(s-.5)/bz+.5;float sh=1.,shz=bz;',
      ' if(en==1){bs=rot(-(1.-ea)*7.)*(s-.5)/bz+.5;}',
      ' else if(en==2){float w=max(ea*ea,.001),e=s.x-.5;',
      '  bs=vec2(e/w+.5,(s.y-.5)/(1.+.25*(1.-w)*e/w)+.5);sh=.45+.55*w;shz=1.;}',
      ' else if(en==3){float w=max(ea,.001);bs=vec2((s.x-.5)/(1.-.2*(1.-w)*(1.-s.y)/w)+.5,1.-(1.-s.y)/w);shz=1.;sh=.4+.6*w;}',
      ' else if(en==4){float k=1.-ea;bs=rot(k*.9)*(s-.5-vec2(k*1.4,k*.15))/mix(.55,1.,ea)+.5;shz=mix(.55,1.,ea);}',
      ' else if(en==5){vec2 c=floor(s*4.),l=fract(s*4.)-.5;',
      '  float pp=clamp(ea*1.8-.8*h2(c+7.),0.,1.);pp=max(1.-(1.-pp)*(1.-pp),.001);',
      '  bs=(abs(l.x)<.5*pp&&abs(l.y)<.5*pp)?(c+.5+l/pp)/4.:vec2(-1.);',
      '  if(s.x<0.||s.y<0.||s.x>1.||s.y>1.)bs=vec2(-1.);shz=1.;}',
      ' vec2 dd=max(abs(bs-.5)-.5,0.);',
      ' vec3 col=bg*(1.-.5*step(.001,eg)*float(en!=5)*smoothstep(.08*shz,0.,length(dd)*shz)*step(.001,length(dd)));',
      ' if(eg>0.&&max(abs(bs.x-.5),abs(bs.y-.5))<.5)col=covm(bs,BM)*mix(.35,1.,ea)*sh;',
      ' bool hit=false;vec3 pc=vec3(0.);',
      ' if(v==0){   /* puzzle: the pieces come loose, lift, turn and fall down out of the picture one after another */',
      '  float N=6.;',
      '  for(int i=0;i<4;i++){',
      '   float fi=float(i),l=clamp((a-fi*.14)/.5,0.,1.);',
      '   float fall=1.7*l*l;',
      '   vec2 g=floor((s+vec2(0.,fall))*N);',
      '   for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){',
      '    vec2 c=g+vec2(float(x),float(y));',
      '    if(c.x<0.||c.y<0.||c.x>=N||c.y>=N)continue;',
      '    if(floor(h2(c+2.2)*4.)!=fi)continue;',
      '    vec2 cc=(c+.5)/N;',
      '    float hA=h2(c),hB=h2(c+5.1);',
      '    vec2 o=vec2((hA-.5)*.9/N*l,-fall+.04*smoothstep(0.,.15,l));',
      '    float an=l*(hB-.5)*1.4;',
      '    vec2 u=rot(-an)*(s-cc-o)*N/(1.+.06*smoothstep(0.,.15,l));',
      '    if(jig(u,c.x,c.y,N)>.5){',
      '     float e=(1.-jig(u*1.05,c.x,c.y,N))*step(.001,a);',
      '     pc=cov(cc+u/N)*(1.-.35*e)+vec3(.08)*e*step(0.,u.y);hit=true;',
      '    }',
      '   }',
      '  }',
      ' }else if(v==1){   /* sand: the cover crumbles from the left into grains the wind carries out of the picture */',
      '  float th0=clamp(s.x*.6+(1.-s.y)*.2+.2*noise(s*14.+uSt.w),0.,1.)*.5;',
      '  if(s.x>0.&&s.y>0.&&s.x<1.&&s.y<1.&&th0>a-.01){hit=true;pc=cov(s)*(1.-.45*smoothstep(.03,0.,th0-a+.01)*step(.001,a));}',
      '  for(int j=0;j<14;j++){',
      '   if(hit)break;',
      '   float tau=(float(j)+.5)*.26;',
      '   vec2 q=s-vec2(.9,.3)*tau-vec2(.05*sin(tau*3.+s.y*7.+t*.3),.06*sin(tau*2.+s.x*5.))*min(tau,1.);',
      '   if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)continue;',
      '   float tq=clamp(q.x*.6+(1.-q.y)*.2+.2*noise(q*14.+uSt.w),0.,1.)*.5;',
      '   float rel=a-.01-tq;',
      '   if(rel<0.||abs(rel*3.6-tau)>.13)continue;',
      '   vec2 gq=q*240.;float hg=hash(floor(gq));',
      '   float gd=smoothstep(.45,.15,length(fract(gq)-.5))*step(.4,hg);',
      '   if(gd>.3){hit=true;pc=cov(q)*(1.05+.3*uA.z);}',
      '  }',
      ' }else if(v==2){   /* split-flap tiles: they flip over and drop out of the picture, row after row from the top */',
      '  float N=8.;',
      '  for(int i=0;i<4;i++){',
      '   float fi=float(i),l=clamp((a-fi*.13)/.48,0.,1.);',
      '   float fall=1.8*max(0.,l-.2)*max(0.,l-.2)/.64;',
      '   vec2 q=s+vec2(0.,fall);',
      '   vec2 c=floor(q*N),f=fract(q*N)-.5;',
      '   if(c.x<0.||c.y<0.||c.x>=N||c.y>=N)continue;',
      '   if(floor(h2(c+3.3)*.6*4.+(N-1.-c.y)/N*.4*4.)!=fi)continue;',
      '   float th=min(l/.2,1.)*3.1416+max(0.,l-.2)*9.;',
      '   float ah=abs(cos(th));',
      '   if(abs(f.y)<.5*ah&&abs(f.x)<.47){',
      '    bool front=cos(th)>0.;',
      '    pc=front?cov((c+.5+vec2(f.x,f.y/max(ah,.001)))/N):mix(vec3(.12),uC0*.4,.3)*(1.-.3*abs(f.y/max(ah,.001)));',
      '    pc*=.55+.45*ah;hit=true;',
      '   }',
      '  }',
      ' }else if(v==3){   /* polaroids: the cover splits into photos with white frames, which slide off the table to the sides',
      '                      and down */',
      '  float N=3.,best=-1.;',
      '  for(int j=0;j<3;j++)for(int i=0;i<3;i++){',
      '   vec2 c=vec2(float(i),float(j));',
      '   float hA=h2(c),hB=h2(c+5.1),hC=h2(c+9.3);',
      '   float l=clamp((a-hC*.4)/.6,0.,1.);',
      '   vec2 cc=(c+.5)/N;',
      '   vec2 dir=normalize(cc-.5+vec2(hA-.5,hB-.5)*.8+vec2(0.,-.35));',
      '   vec2 o=dir*2.1*l*l*l+dir*.06*smoothstep(0.,.2,l);',
      '   float an=(l*(hA-.5)*2.+(hB-.5)*.3*smoothstep(0.,.15,l));',
      '   float sc=1.-.1*smoothstep(0.,.2,l);',
      '   vec2 u=rot(-an)*(s-cc-o)*N/sc;',
      '   float fr=.07*smoothstep(0.,.12,l);',
      '   float m=step(abs(u.x),.5+fr)*step(-.5-fr-.18*smoothstep(0.,.12,l),u.y)*step(u.y,.5+fr);',
      '   float z=l+hC*.01;',
      '   if(m>.5&&z>best){',
      '    best=z;hit=true;',
      '    pc=step(max(abs(u.x),abs(u.y)),.5)>.5?cov(cc+u/N):vec3(.93,.92,.88)*(.85+.15*noise(u*40.));',
      '   }',
      '  }',
      ' }else if(v==4){   /* glass: from a point cracks run over the cover, then the shards fall out of the picture */',
      '  vec2 ic=vec2(.5,.55)+(vec2(h2(vec2(1.,2.)),h2(vec2(3.,4.)))-.5)*.3;',
      '  float M=13.,cr=smoothstep(0.,.18,a)*1.3;',
      '  for(int i=0;i<5;i++){',
      '   float fi=float(i),l=clamp((a-.18-fi*.1)/.42,0.,1.);',
      '   float fall=1.8*l*l,dx=(fi-2.)*.06*l;',
      '   vec2 q=s+vec2(-dx,fall);',
      '   vec2 sh=shard(q,ic,M);',
      '   if(sh.x<0.)continue;',
      '   if(floor(h2(sh+1.7)*5.)!=fi)continue;',
      '   vec2 dq=q-ic;float rq=length(dq);',
      '   float hA=h2(sh),hB=h2(sh+7.);',
      '   pc=cov(q+(vec2(hA,hB)-.5)*.012*smoothstep(0.,.2,a))*(.92+.2*(hA-.4)*smoothstep(0.,.2,a));',
      '   /* the cracks: lines along the edges of the shards, they run out from the point of impact */',
      '   vec2 e1=shard(q+vec2(.004,0.),ic,M),e2=shard(q+vec2(0.,.004),ic,M),e3=shard(q-vec2(.004,0.),ic,M),e4=shard(q-vec2(0.,.004),ic,M);',
      '   float ed=(length(e1-sh)+length(e2-sh)+length(e3-sh)+length(e4-sh))>0.?1.:0.;',
      '   pc=mix(pc,vec3(.95),ed*step(rq,cr)*.8);',
      '   pc+=vec3(1.)*pow(max(0.,sin(l*9.+hA*6.)),8.)*.3*l;',
      '   hit=true;',
      '  }',
      ' }else if(v==5){   /* explosion: the cover bursts into small squares that fly out of the picture, spinning */',
      '  float G=26.;vec2 ec=vec2(.5)+(vec2(h2(vec2(5.,6.)),h2(vec2(7.,8.)))-.5)*.2;',
      '  for(int i=0;i<8;i++){',
      '   float fi=float(i),D=a*a*(1.9+.3*fi),ang=a*(fi-3.5)*.12;',
      '   vec2 w=rot(-ang)*(s-ec);float r=length(w)-D;',
      '   if(r<0.)continue;',
      '   vec2 q=ec+normalize(w)*r;',
      '   vec2 c=floor(q*G);',
      '   if(c.x<0.||c.y<0.||c.x>=G||c.y>=G)continue;',
      '   if(floor(h2(c)*8.)!=fi)continue;',
      '   vec2 cc=(c+.5)/G,dc=cc-ec;',
      '   vec2 pos=ec+rot(ang)*(normalize(dc)*(length(dc)+D));',
      '   float sz=.5/G*(1.-.3*a);',
      '   float sa=a*(h2(c+3.)-.5)*8.;',
      '   vec2 lq=rot(-sa)*(s-pos);',
      '   if(max(abs(lq.x),abs(lq.y))<sz){hit=true;pc=cov(cc+lq/(1.-.3*a))*(1.+.5*a*uA.z*uK.w*step(.9,h2(c+11.)));break;}',
      '  }',
      ' }else if(v==6){   /* shredder: the cover is cut into upright strips that drop out of the picture, swaying, from left to right */',
      '  float N=14.;',
      '  for(int i=0;i<4;i++){',
      '   float fi=float(i),l=clamp((a-fi*.13)/.48,0.,1.);',
      '   float fall=1.9*l*l,dx=.012*sin(l*9.+fi*2.)*l;',
      '   vec2 q=s+vec2(-dx,fall);',
      '   float c=floor(q.x*N);',
      '   if(c<0.||c>=N||q.y<0.||q.y>1.)continue;',
      '   if(floor(h2(vec2(c,1.))*1.6+c/N*2.4)!=fi)continue;',
      '   float f=fract(q.x*N)-.5;',
      '   if(abs(f)<.5-.04*smoothstep(0.,.1,l)){hit=true;pc=cov(q)*(1.-.25*smoothstep(.3,.5,abs(f))*smoothstep(0.,.1,l));}',
      '  }',
      ' }else if(v==7){   /* torn apart: the cover tears from top to bottom along a ragged line, the halves swing out to the sides */',
      '  float l=a;',
      '  for(int k=0;k<2;k++){',
      '   float sg=k==0?-1.:1.;',
      '   vec2 pv=vec2(k==0?0.:1.,0.);',
      '   float m=max(0.,l-.25)/.75;   /* the halves only move once the tear has run all the way down */',
      '   float ang=-sg*.5*m*m;',
      '   vec2 off=vec2(sg*1.6*m*m,-.25*m*m);',
      '   vec2 q=rot(-ang)*(s-pv-off)+pv;',
      '   if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)continue;',
      '   float tx=.5+.14*(noise(vec2(q.y*3.,uSt.w))-.5)+.03*(noise(vec2(q.y*28.,uSt.w+3.))-.5);',
      '   float open=smoothstep(1.-l*4.,1.05-l*4.,q.y)*step(.001,l);   /* the tear runs down from the top */',
      '   float side=(q.x-tx)*sg;',
      '   if(side>=0.||open<.5&&l<.25){',
      '    if(side<0.&&open>.5)continue;',
      '    hit=true;pc=cov(q);',
      '    float fr=.008+.008*noise(vec2(q.y*90.,float(k)));',
      '    pc=mix(pc,vec3(.95,.94,.9),smoothstep(fr,fr*.5,abs(side))*open);',
      '   }',
      '  }',
      ' }else if(v==8){   /* honeycomb: the cover breaks into hexagons that come loose and fall out of the picture */',
      '  float R=.075;',
      '  for(int i=0;i<4;i++){',
      '   float fi=float(i),l=clamp((a-fi*.14)/.46,0.,1.);',
      '   float fall=1.8*l*l;',
      '   vec2 q=s+vec2(0.,fall);',
      '   vec2 hs=vec2(1.,1.7320508)*R*1.7;',
      '   vec2 ga=mod(q,hs)-hs*.5,gb=mod(q-hs*.5,hs)-hs*.5;',
      '   vec2 gl=dot(ga,ga)<dot(gb,gb)?ga:gb;',
      '   vec2 cc=q-gl;',
      '   if(cc.x<-.05||cc.y<-.05||cc.x>1.05||cc.y>1.05)continue;',
      '   if(floor(h2(floor(cc*40.))*4.)!=fi)continue;',
      '   float an=l*(h2(floor(cc*40.)+3.)-.5)*1.2;',
      '   vec2 u=rot(-an)*gl;',
      '   vec2 au=abs(u);float hx=max(dot(au,normalize(vec2(1.,1.7320508))),au.x);',
      '   float hr=hs.x*.5*(1.-.06*smoothstep(0.,.1,l));',
      '   vec2 src=cc+u;',
      '   if(hx<hr&&src.x>0.&&src.y>0.&&src.x<1.&&src.y<1.){hit=true;pc=cov(src)*(1.-.3*smoothstep(hr*.8,hr,hx)*smoothstep(0.,.1,l));}',
      '  }',
      ' }else if(v==9){   /* glitch: the cover is cut into bands that jump off to the sides in jerks, the colours splitting */',
      '  float N=22.,c=floor(s.y*N);',
      '  if(s.y>0.&&s.y<1.){',
      '   float hA=h2(vec2(c,9.)),dl=floor(hA*4.)*.12+h2(vec2(c,3.))*.05;',
      '   float l=clamp((a-dl)/.45,0.,1.);',
      '   float lq=floor(l*10.)/10.+.03*(h2(vec2(c,floor(t*6.)))-.5)*step(.01,l)*step(l,.99);',
      '   float dir=h2(vec2(c,5.))<.5?-1.:1.;',
      '   float sh=dir*2.4*lq*lq,sp=.02*smoothstep(0.,.1,l);',
      '   vec2 q=vec2(s.x-sh,s.y);',
      '   float r=cov(q+vec2(sp,0.)).r,g=cov(q).g,b=cov(q-vec2(sp,0.)).b;',
      '   if(q.x>0.&&q.x<1.){hit=true;pc=vec3(r,g,b)*(1.+.3*step(.95,h2(vec2(c,floor(t*8.))))*step(.01,l));}',
      '  }',
      ' }else if(v==10){   /* melting: the cover runs down in drips, slowly, then faster, out of the picture */',
      '  float dl=.45*noise(vec2(s.x*6.,uSt.w))+.08*noise(vec2(s.x*40.,uSt.w+2.));',
      '  float l=clamp((a-dl)/.55,0.,1.);',
      '  float d=2.*l*l;',
      '  float qy=(s.y+d)/(1.+.6*l);   /* the drip stretches as it runs */',
      '  vec2 q=vec2(s.x,qy);',
      '  if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){',
      '   hit=true;pc=cov(q)*(1.-.35*smoothstep(.05,0.,q.y)*step(.001,l));',
      '   pc+=vec3(.25)*pow(max(0.,1.-abs(q.y-.03)/.03),4.)*step(.001,l)*.4;',
      '  }',
      ' }else if(v==11){   /* blinds: the cover turns into slats that tilt shut and slide out to the sides, row after row */',
      '  float N=16.,c=floor(s.y*N),f=fract(s.y*N)-.5;',
      '  if(s.y>0.&&s.y<1.){',
      '   float dl=(N-1.-c)/N*.45;',
      '   float l=clamp((a-dl)/.5,0.,1.);',
      '   float th=min(l/.3,1.)*1.35,ah=cos(th);',
      '   float dir=mod(c,2.)<.5?-1.:1.;',
      '   float sh=dir*2.3*max(0.,l-.25)*max(0.,l-.25)/.5625;',
      '   vec2 q=vec2(s.x-sh,(c+.5+f/max(ah,.001))/N);',
      '   if(abs(f)<.5*ah&&q.x>0.&&q.x<1.){hit=true;pc=cov(q)*(.5+.5*ah)*(1.+.15*step(0.,f)*(1.-ah));}',
      '  }',
      ' }',
      ' if(hit)col=pc;',
      ' if(a<.0005){float ins=step(max(abs(s.x-.5),abs(s.y-.5)),.5);if(ins>.5)col=cov(s);}',
      ' gl_FragColor=vec4(finish(col,uv),1.);',
      '}'
    ].join('\n'),
    depth: [
      'uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;',
      'vec3 cov(vec2 st){st=clamp(st,.002,.998);return mix(texture2D(uCovA,st).rgb,texture2D(uCovB,st).rgb,uCovMix);}',
      'float lu(vec3 c){return dot(c,vec3(.299,.587,.114));}',
      'float dep(vec2 st){',
      ' float d=0.;',
      ' for(int i=0;i<8;i++){float a=float(i)*.785+.39,r=i<4?.07:.14;d+=lu(cov(st+r*vec2(cos(a),sin(a))));}',
      ' d=mix(d*.125,st.y,.45);',
      ' float n=fbm3(st*3.+uSeed);',
      ' return mix(n,d,uCov);',
      '}',
      'void main(){',
      ' vec2 uv=gl_FragCoord.xy/uRes;',
      ' vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;',
      ' float t=uT,asp=uRes.x/uRes.y;',
      ' float z=1.06+.12*(.5+.5*sin(t*.031+uSeed.x));   /* never wider than the cover: at least 6 % in, else the edge smears into stripes */',
      ' vec2 hw=vec2(.5*asp,.5)/(asp*z);',
      ' vec2 c=.5+(.5-hw)*vec2(sin(t*.023+uSeed.y),sin(t*.017+1.3+uSeed.x));',
      ' vec2 st0=c+p/(asp*z);',
      ' st0.y=1.-st0.y;',
      ' vec2 cam=vec2(sin(t*.05+uSeed.x),cos(t*.041))*(.014+.003*uA.y);',
      ' vec2 st=st0;float d=.5;',
      ' for(int i=0;i<2;i++){d=dep(st);st=st0+cam*(d-.5);}',
      ' vec3 col=cov(st);',
      ' vec3 pc=mix(uC0,mix(uC1,uC2,d),smoothstep(.2,.8,d));',
      ' col=mix(pc,col,uCov);',
      ' col*=.62+.5*d+.12*uA.w;',
      ' vec3 dust=vec3(0.);',
      ' for(int l=0;l<2;l++){',
      '  float fl=float(l),sz=18.+14.*fl;',
      '  vec2 q=(p+cam*(2.5-fl)*3.+vec2(t*.004,t*.006)*(1.+fl))*sz;',
      '  vec2 gi=floor(q),gf=fract(q)-.5;',
      '  vec2 o=(vec2(hash(gi+fl*7.),hash(gi+fl*7.+3.))-.5)*.7;',
      '  float h=hash(gi+11.+fl);',
      '  float b=smoothstep(.12,0.,length(gf-o))*step(.82,h)*(.25+.75*sin(t*(1.+h*2.)+h*30.)*sin(t*(1.+h*2.)+h*30.));',
      '  dust+=mix(uC3,vec3(1.),.5)*b*(.15+.6*uA.z*uK.w);',
      ' }',
      ' col+=dust;',
      ' gl_FragColor=vec4(finish(col,uv),1.);',
      '}'
    ].join('\n')
  };

  /* the sun for the drive on the country road: direction from the clock, the time zone and roughly the latitude
     (as on the Apple TV): x east, y up, z south; w unused. Worked out every 10 s */
  var sunAt = 0, sunVec = [0, 0.5, -0.8, 0];
  function artSunNow() {
    var now = Date.now();
    if (now - sunAt < 10000) return sunVec;
    sunAt = now;
    var off = -new Date().getTimezoneOffset(), jan = -new Date(new Date().getFullYear(), 0, 1).getTimezoneOffset();
    var lon = Math.min(off, jan) / 4, tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* none */ }
    var lat = /^Europe\//.test(tz) ? 51 : 40, r = Math.PI / 180, d = now / 86400000 - 10957.5;
    var g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
    var l = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * d) * r;
    var ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
    var gmst = (18.697374558 + 24.06570982441908 * d) % 24, h = (gmst * 15 + lon) * r - ra, la = lat * r;
    var alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(h));
    var az = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(h));
    sunVec = [-Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt), 0];
    return sunVec;
  }

  /* one program per scene (only landscapes have scenes), built when first needed */
  var SCENES = ['plain', 'mountains', 'city', 'beach', 'camp', 'road'];
  var SMALL = EMBED || /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
  var gl = null, U = {}, progs = {}, progCur = '', progPrev = '', ctx2d = null, kind = '';
  /* Album Art: one program holds only the two styles it needs (a pair: the style held and the next one), not all
     ten: compiling all at once took about 20 s on the HD 3000. The functions of the other styles are left out of the
     source; the next pair is compiled ahead while the cover or a style is held (albumPrefetch) */
  var ALB_FN = ['impr', 'expr', 'cubi', 'poin', 'opar', 'popa', 'aqua', 'warh', 'comi', 'mosa'];
  function albumSource(pa, pb) {
    var src = FS.album;
    ALB_FN.forEach(function(name, k){
      if (k === pa || k === pb) return;
      var a = src.indexOf('vec3 ' + name + '(vec2 st){\n'), b = src.indexOf('\n}\n', a);
      if (a >= 0 && b > a) src = src.slice(0, a) + src.slice(b + 3);
    });
    return '#define PA ' + pa + '\n#define PB ' + pb + '\n' + (pa >= 0 ? '#define SA ' + ALB_FN[pa] + '\n' : '') +
           (pb >= 0 ? '#define SB ' + ALB_FN[pb] + '\n' : '') + src;
  }
  function albumPair(a, b) {                               /* normalized: -1 none; same style once */
    a = a == null ? -1 : a; b = b == null ? -1 : b;
    if (a === b) b = -1;
    if (a < 0) { a = b; b = -1; }
    return b >= 0 && b < a ? [b, a] : [a, b];
  }
  function build(style, scene, pair) {
    function sh(type, src) {
      var x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x));
      return x;
    }
    var pr = gl.createProgram(), u = {};
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
    var body = style === 'album' ? albumSource(pair ? pair[0] : -1, pair ? pair[1] : -1) : FS[style];
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, '#define SCENE ' + Math.max(0, SCENES.indexOf(scene)) + '\n' + FS_HEAD + '\n' + body));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    ['uRes', 'uT', 'uC0', 'uC1', 'uC2', 'uC3', 'uA', 'uK', 'uSeed', 'uFade', 'uG', 'uCov', 'uCovMix', 'uCovA', 'uCovB', 'uDrop', 'uHist', 'uSt', 'uAu', 'uLay', 'uPulse', 'uWind', 'uProg'].forEach(function(n){ u[n] = gl.getUniformLocation(pr, n); });
    return {pr: pr, U: u, loc: gl.getAttribLocation(pr, 'p')};
  }
  function progKey(c, pair) {
    return c.style + '|' + (c.style === 'landscape' ? c.scene : '') + (c.style === 'album' ? '|' + (pair || [-1, -1]).join(',') : '');
  }
  function ensureProgram(c, pair, keep) {                  /* compile ahead without switching (keep: the program in use) */
    var key = progKey(c, pair);
    if (progs[key]) return;
    if (SMALL) Object.keys(progs).forEach(function(k){
      if (k !== keep) { try { gl.deleteProgram(progs[k].pr); } catch (e) { /* gone */ } delete progs[k]; }
    });
    progs[key] = build(c.style, c.scene, pair);
  }
  function useProgram(c, pair) {
    if (!gl) return;
    if (c.style === 'album' && !pair) pair = (typeof alb === 'object' && alb.pair) || [-1, -1];
    var key = progKey(c, pair);
    if (key !== progCur) { progPrev = progCur; progCur = key; }
    if (!progs[key]) {
      /* on a phone or tablet keep at most the program shown and the one before: each compiled style costs memory, and
         many of them (swiping through all worlds) can make iOS reload the page. A computer keeps them all: compiling
         again takes seconds on an old graphics chip (HD 3000), the screen stays dark meanwhile */
      if (SMALL) Object.keys(progs).forEach(function(k){
        if (k !== progPrev) { try { gl.deleteProgram(progs[k].pr); } catch (e) { /* gone with the context */ } delete progs[k]; }
      });
      progs[key] = build(c.style, c.scene, pair);
    }
    var g = progs[key];
    gl.useProgram(g.pr); U = g.U;
    gl.enableVertexAttribArray(g.loc); gl.vertexAttribPointer(g.loc, 2, gl.FLOAT, false, 0, 0);
  }
  function initGl() {
    try { gl = canvas.getContext('webgl', {antialias: false, depth: false, alpha: false, powerPreference: 'low-power'}) ||
               canvas.getContext('experimental-webgl'); } catch (e) { gl = null; }
    if (!gl) return false;
    try {
      progs = {};
      var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      useProgram(S.cur);
      makeTextures(); makeHistTexture();
    } catch (e) { console.log('art: WebGL failed, Canvas 2D instead: ' + e.message); gl = null; return false; }
    return true;
  }
  /* Album Art: two textures, the new cover fades in over the old one (covFrom: the texture shown before) */
  var covTex = [], covFrom = 0;
  function makeTextures() {
    covTex = [0, 1].map(function(){
      var tx = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function(w){ gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); });
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tx;
    });
  }
  /* Sound relief: the spectrum history, 32 bands x 48 rows (row 0 newest) as a luminance texture */
  var histTex = null, hist = {data: new Uint8Array(32 * 48), dirty: true, at: 0};
  function makeHistTexture() {
    histTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, histTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 32, 48, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, hist.data);
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function(w){ gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE); });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }
  /* a new row every 110 ms (about 5 s on screen): the spectrum while music plays, else a slow made-up landscape */
  function histStep(now) {
    if (now - hist.at < 110) return;
    hist.at = now;
    var d = hist.data;
    d.copyWithin(32, 0, 32 * 47);
    for (var b = 0; b < 32; b++) {
      var v = live() && S.bands ? S.bands[b] :
        0.25 + 0.2 * Math.sin(S.t * 0.7 + b * 0.31) * Math.sin(S.t * 0.23 + b * 0.11) + 0.12 * Math.sin(S.t * 1.9 + b * 0.9);
      d[b] = Math.round(artClamp(v, 0, 1) * 255);
    }
    hist.dirty = true;
  }
  /* Ink: up to 6 drops {x, y, born, col}; a new one with a bass beat (not more often than the energy allows), at the
     latest every 9 s; the oldest gives way */
  var ink = {drops: [], last: 0, high: false};
  function inkDrop(now, age) {
    var aspect = (W || 16) / (H || 9);
    ink.drops.push({x: (Math.random() - 0.5) * aspect * 0.8, y: 0.32 + Math.random() * 0.12, born: now - (age || 0) * 1000, col: Math.random()});
    if (ink.drops.length > 6) ink.drops.shift();
    ink.last = now;
  }
  /* Geometric: a ring runs out from the centre with each bass beat and lets the shapes swell as it passes (uPulse) */
  var geoBeat = {at: -1e9, high: false};
  function geoStep(now) {
    var bass = S.a[0];
    if (live() && bass > 0.62 && !geoBeat.high && now - geoBeat.at > 450) geoBeat.at = now;
    if (bass > 0.62) geoBeat.high = true; else if (bass < 0.45) geoBeat.high = false;
  }
  function inkStep(now) {
    if (!ink.drops.length) { inkDrop(now, 12); inkDrop(now, 6); inkDrop(now, 2); }   /* not an empty picture at the start */
    var bass = S.a[0], gap = 2600 - 1400 * S.chr.density;
    if (live() && bass > 0.62 && !ink.high && now - ink.last > gap) inkDrop(now);
    else if (now - ink.last > 9000) inkDrop(now);
    if (bass > 0.62) ink.high = true; else if (bass < 0.45) ink.high = false;
  }
  /* Album Art: which painting styles and how far (artcore.js artAlbumPhase); a new album starts with the plain cover */
  var alb = {key: '', start: 0, cycle: 0, seq: [0, 3, 2], a: 0, b: 0, mix: 0, amt: 0};
  function albumStep(now) {
    var fixed = /^[0-9]$/.test(param('paint')) ? +param('paint') : -1;   /* ?paint=0..9: one style, fully (for trying) */
    if (fixed >= 0) { alb.a = alb.b = fixed; alb.mix = 0; alb.amt = 1; alb.pair = [fixed, -1]; alb.next = null; return; }
    var key = S.albumKey || '';
    if (key !== alb.key) { alb.key = key; alb.start = now; alb.cycle = 0; alb.seq = null; }
    var sec = (now - alb.start) / 1000;
    if (!alb.seq && sec > ART_ALB.plain - 1) alb.seq = artAlbumStyles(S.info, key, alb.cycle);   /* the analysis is known by now */
    var n = alb.seq ? alb.seq.length : 3;
    if (alb.seq && sec >= artAlbumCycle(n)) { alb.start = now; alb.cycle++; alb.seq = null; sec = 0; }
    var r = artAlbumPhase(sec, n), seq = alb.seq || [0, 0, 0];
    /* with the music: when the music clearly takes off while a style is held (a chorus after a quiet verse, a drop),
       the next style starts now instead of when the clock says */
    var lvl = S.a[3] || 0, fd = Math.min(250, now - (alb.t || now)); alb.t = now;
    alb.slow = artFollow(alb.slow || 0, lvl, fd, 8000, 8000); alb.quick = artFollow(alb.quick || 0, lvl, fd, 500, 500);
    var A = ART_ALB, held = sec - A.plain - A.ramp - r.i * (A.hold + A.cross);
    if (live() && alb.seq && r.amt === 1 && r.mix === 0 && held > 6 && now - (alb.jumpAt || 0) > 25000 &&
        alb.quick > 0.45 && alb.quick > alb.slow * 1.3 + 0.08) {
      alb.jumpAt = now;
      alb.start = now - (A.plain + A.ramp + r.i * (A.hold + A.cross) + A.hold) * 1000;
      r = artAlbumPhase((now - alb.start) / 1000, n);
    }
    /* a change of style passes through the cover: in the middle of the change the original shows through again, so the
       new style is seen growing from the cover, not from the painting before */
    alb.a = seq[r.i]; alb.b = seq[r.j]; alb.mix = r.mix; alb.amt = r.amt * (1 - 0.65 * Math.sin(Math.PI * r.mix));
    /* the program needed now and the one to compile ahead. Per cycle two: (1st, 2nd) for the way in, the first style
       and the change to the second; (2nd, 3rd) from then on. The cover alone (before the way in) runs on any */
    alb.pair = null; alb.next = null;
    if (!alb.seq) {
      if (S.infoKnown) { var s0 = artAlbumStyles(S.info, key, alb.cycle); alb.next = albumPair(s0[0], s0[1]); }
      return;
    }
    if (n < 2) { alb.pair = albumPair(seq[0], -1); return; }
    var lo = r.j > r.i ? r.i : Math.min(r.i, n - 2);
    if (r.amt > 0 || sec >= A.plain) alb.pair = albumPair(seq[lo], seq[lo + 1]);
    if (lo + 2 < n) alb.next = albumPair(seq[lo + 1], seq[lo + 2]);
    else if (r.i === n - 1) { var ns = artAlbumStyles(S.info, key, alb.cycle + 1); alb.next = albumPair(ns[0], ns[1]); }
  }
  /* switch to the program the moment needs (compiles it if it is not ready), and compile the next one ahead while a
     style or the cover is held, at most one every 2 s */
  var albCompiledAt = 0;
  function albumPrograms(now) {
    if (!gl) return;
    var want = alb.pair || (progCur.indexOf('album|') === 0 ? null : [-1, -1]);
    if (want && progKey(S.cur, want) !== progCur) useProgram(S.cur, want);
    if (alb.next && !progs[progKey(S.cur, alb.next)] && alb.mix === 0 && S.fade > 0.9 && now - albCompiledAt > 2000) {
      albCompiledAt = now;
      try { ensureProgram(S.cur, alb.next, progCur); } catch (e) { console.log('art: ' + e.message); }
    }
  }
  var inkBuf = new Float32Array(24);
  function inkUniform() {
    var now = performance.now();
    for (var i = 0; i < 6; i++) {
      var d = ink.drops[i];
      inkBuf.set(d ? [d.x, d.y, (now - d.born) / 1000, d.col] : [0, 0, -1, 0], i * 4);
    }
    return inkBuf;
  }
  function coverTexture(img) {
    if (!gl || !covTex.length) return;
    try {
      var N = 512, cv = document.createElement('canvas'); cv.width = cv.height = N;     /* at most 512 pixels: enough when warped */
      cv.getContext('2d').drawImage(img, 0, 0, N, N);
      if (S.covMix > 0.5) covFrom = 1 - covFrom;          /* the cover on screen becomes the starting point */
      gl.bindTexture(gl.TEXTURE_2D, covTex[1 - covFrom]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      S.covMix = S.cov < 0.05 ? 1 : 0;                     /* nothing shown before: no fade from an old cover */
      S.covTo = 1;
    } catch (e) { S.covTo = 0; }
  }
  canvas.addEventListener('webglcontextlost', function(ev){ ev.preventDefault(); S.lost = true; });   /* draw nothing until it is back */
  canvas.addEventListener('webglcontextrestored', function(){          /* everything on the graphics card is new: programs, textures */
    S.lost = false;
    if (initGl()) { W = H = 0; size(); hist.dirty = true; if (S.covImg) coverTexture(S.covImg); }
  });
  if (initGl()) kind = 'webgl';
  else {                                                   /* WebGL broke after the context was made: a fresh canvas for 2D */
    kind = 'canvas'; ctx2d = canvas.getContext('2d');
    if (!ctx2d) { var c2 = canvas.cloneNode(false); canvas.parentNode.replaceChild(c2, canvas); canvas = c2; ctx2d = canvas.getContext('2d'); }
  }

  /* resolution: at most OPT.width pixels wide, times the scale the frame rate allows (adapt) */
  var adapt = 1, adaptCeil = 1, W = 0, H = 0, resizedAt = 0;
  function size() {
    var cw = window.innerWidth || 1920, ch = window.innerHeight || 1080, dpr = window.devicePixelRatio || 1;
    var full = Math.min(OPT.width, cw * dpr) * (kind === 'canvas' ? 0.5 : 1);
    /* at most as many pixels as OPT.width in 16:9: a phone upright would otherwise get a canvas 4 times as large
       (960 x 2080) and the heavier styles overload its graphics (Safari then reloads the page) */
    full = Math.min(full, Math.sqrt(OPT.width * OPT.width * 9 / 16 * cw / ch));
    var w = Math.max(160, Math.round(full * adapt)), h = Math.max(90, Math.round(w * ch / cw));
    if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; if (gl) { gl.viewport(0, 0, w, h); if (U.uRes) drawGl(); } }   /* a resized canvas is empty: fill it at once, no black flash */
  }
  /* turning the phone: Safari reports many sizes during the animation; a WebGL canvas made anew for each of them can
     bring the graphics down. So: draw nothing while it turns, take the size once it has been still for 400 ms */
  var resizeTimer = null;
  window.addEventListener('resize', function(){
    resizedAt = performance.now(); adaptCeil = 1; S.turning = true;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function(){ S.turning = false; size(); }, 400);
  });
  size();

  /* position in the track (0..1) for the beach's sunset; without a known length the sun stays up (0.3) */
  function trackProg(now) {
    var d = S.dur || 0;
    if (!(d > 0) || S.vinyl || OPT.mode !== 'live') return 0.3;
    return Math.max(0, Math.min(1, (S.seekMs + (S.status === 'play' ? now - S.seekAt : 0)) / 1000 / d));
  }
  function drawGl() {
    var c = S.chr, p = S.pal, a = S.a;
    gl.uniform2f(U.uRes, W, H);
    gl.uniform1f(U.uT, S.t);
    gl.uniform3fv(U.uC0, p[0]); gl.uniform3fv(U.uC1, p[1]); gl.uniform3fv(U.uC2, p[2]); gl.uniform3fv(U.uC3, p[3]);
    gl.uniform4f(U.uA, a[0] * c.react, a[1], a[2] * c.react, a[3]);
    gl.uniform4f(U.uK, c.warp + 0.4 * S.slow, c.contrast, c.sat, c.density);
    gl.uniform2f(U.uSeed, S.seed[0], S.seed[1]);
    var dip = 1;
    if (U.uProg) {
      /* the sun follows the track. A jump (a new track, a seek) is not shown as the sun racing up or down: the picture
         dims for a moment, the sun is put in its place, and the picture comes back */
      var pn = performance.now(), want = trackProg(pn);
      if (S.prog == null) S.prog = want;
      if (!S.progDip && Math.abs(want - S.prog) > 0.02) S.progDip = pn;
      if (S.progDip) {
        var k = (pn - S.progDip) / 700;
        if (k >= 1 && !S.progSet) { S.prog = want; S.progSet = true; }
        if (k >= 2) { S.progDip = 0; S.progSet = false; }
        dip = k < 1 ? 1 - k : Math.min(1, k - 1);
        dip = dip * dip * (3 - 2 * dip);
      } else S.prog = want;
      gl.uniform1f(U.uProg, S.prog);
    }
    gl.uniform1f(U.uFade, S.fade * dip);
    if (U.uG) gl.uniform4f(U.uG, S.form.edge, S.form.regular, S.form.fine, S.form.soft);
    if (U.uDrop) gl.uniform4fv(U.uDrop, inkUniform());
    if (U.uSt) { if (S.cur.style === 'landscape') { var sv = artSunNow(); gl.uniform4f(U.uSt, sv[0], sv[1], sv[2], sv[3]); }
                 else if (S.cur.style === 'pieces') { var pv = artPiecesStep(performance.now(), S.a[3] || 0, S.covMix, live(), S.info, S.albumKey || ''); gl.uniform4f(U.uSt, pv[0], pv[1], pv[2], pv[3]); }
                 else gl.uniform4f(U.uSt, alb.a, alb.b, alb.mix, alb.amt); }
    if (U.uAu) gl.uniform3fv(U.uAu, [].concat(S.au[0], S.au[1], S.au[2]));
    if (U.uWind) gl.uniform1f(U.uWind, S.wind);
    if (U.uLay) gl.uniform1f(U.uLay, OPT.layout >= 0 ? OPT.layout : S.geoLay);
    if (U.uPulse) gl.uniform1f(U.uPulse, Math.min(20, (performance.now() - geoBeat.at) / 1000));
    if (U.uHist) {
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, histTex);
      if (hist.dirty) { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 48, gl.LUMINANCE, gl.UNSIGNED_BYTE, hist.data); hist.dirty = false; }
      gl.uniform1i(U.uHist, 2);
    }
    if (U.uCovA) {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, covTex[covFrom]);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, covTex[1 - covFrom]);
      gl.uniform1i(U.uCovA, 0); gl.uniform1i(U.uCovB, 1);
      gl.uniform1f(U.uCovMix, S.covMix); gl.uniform1f(U.uCov, S.cov);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  /* fallback: a few large soft spots wandering over the ground color */
  function css(c, al) { return 'rgba(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ',' + al + ')'; }
  function draw2d() {
    var p = S.pal, t = S.t, a = S.a, c = S.chr;
    ctx2d.fillStyle = css(p[0], 1); ctx2d.fillRect(0, 0, W, H);
    for (var i = 0; i < 5; i++) {
      var x = W * (0.5 + 0.38 * Math.sin(t * 0.13 * (1 + i * 0.21) + i * 1.7 + S.seed[0]));
      var y = H * (0.5 + 0.34 * Math.cos(t * 0.11 * (1 + i * 0.17) + i * 2.3 + S.seed[1]));
      var r = H * (0.35 + 0.12 * Math.sin(t * 0.2 + i)) * (1 + 0.25 * a[0] * c.react);
      var g = ctx2d.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, css(p[1 + i % 3], 0.55)); g.addColorStop(1, css(p[1 + i % 3], 0));
      ctx2d.fillStyle = g; ctx2d.fillRect(0, 0, W, H);
    }
  }

  /* ---------- Loop ---------- */
  var lastFrame = 0, lastTick = 0, win = {at: 0, n: 0, js: 0}, fpsShown = 0, goodWins = 0;
  function lerp(x, y, k) { return x + (y - x) * k; }
  function step(now) {
    requestAnimationFrame(step);
    if (now - lastFrame < 1000 / OPT.fps - 3) return;
    var dt = lastFrame ? Math.min(100, now - lastFrame) : 16;
    var fdt = lastFrame ? Math.min(400, now - lastFrame) : 16;   /* fades in real time, also when a heavy world draws only a few frames */
    lastFrame = now;
    var t0 = performance.now();

    /* without music: a new calm palette every 3 minutes */
    if (!(OPT.mode === 'live' && S.key && S.status !== 'stop')) {
      calmSince += dt;
      if (calmSince > 180000) { calmSince = 0; calmAt = (calmAt + 1) % ART_CALM.length; setPalette(); }
    } else calmSince = 0;

    vuTake(now, dt);
    S.a[0] = artFollow(S.a[0], S.aTo[0], dt, 60, 260);      /* bass */
    S.a[1] = artFollow(S.a[1], S.aTo[1], dt, 120, 400);     /* mids */
    S.a[2] = artFollow(S.a[2], S.aTo[2], dt, 50, 180);      /* highs */
    S.a[3] = artFollow(S.a[3], S.aTo[3], dt, 80, 500);      /* level */
    S.slow = artFollow(S.slow, S.aTo[3], dt, 8000, 15000);  /* the last half minute or so: composition */

    var kp = 1 - Math.exp(-dt / S.palTau), kc = 1 - Math.exp(-dt / 3000);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 3; j++) S.pal[i][j] = lerp(S.pal[i][j], S.palTo[i][j], kp);
    for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) S.au[i][j] = lerp(S.au[i][j], S.auTo[i][j], kp);   /* aurora colors, as slowly */
    ['warp', 'speed', 'react', 'contrast', 'sat', 'density'].forEach(function(k){ S.chr[k] = lerp(S.chr[k], S.chrTo[k], kc); });
    ['edge', 'regular', 'fine', 'soft'].forEach(function(k){ S.form[k] = lerp(S.form[k], S.formTo[k], kc * 0.6); });
    /* start: stay dark until the settings, the track and its analysis are known (at most 2.5 s), so the picture does not
       first show defaults and then switch style, scene and colors one after the other */
    if (!S.ready && ((S.artKnown && S.infoKnown) || now - S.startAt > 2500)) S.ready = true;
    lyrStep(now, S.cur.style);
    if (S.cur.style === 'ink') inkStep(now);
    if (S.cur.style === 'album') { albumStep(now); albumPrograms(now); }
    if (S.cur.style === 'topo') histStep(now);
    if (S.cur.style === 'geometric') geoStep(now);
    var w = wanted(), seedNew = S.seedTo && (S.seed[0] !== S.seedTo[0] || S.seed[1] !== S.seedTo[1]);
    var other = w.style !== S.cur.style || (w.style === 'landscape' && w.scene !== S.cur.scene);
    /* a new track: keep the picture until its analysis is known (at most 2.5 s), then change place and world in one
       fade instead of two (first the place, then the world chosen from the analysis) */
    var wait = S.ready && !S.infoKnown && now - S.trackAt < 2500;
    /* Album Art stays on: the cover itself falls apart into tiles and builds up anew, so no fade */
    if (seedNew && !other && S.cur.style === 'album' && visible() && S.ready) {
      S.seed = S.seedTo.slice(); S.pal = copyPal(S.palTo);
      ['warp', 'speed', 'react', 'contrast', 'sat', 'density'].forEach(function(k){ S.chr[k] = S.chrTo[k]; });
      seedNew = false;
    }
    if ((!wait && (other || seedNew)) || !visible() || !S.ready) {   /* other style, scene or album place, off, or not ready: fade out */
      S.fade = artFollow(S.fade, 0, fdt, 700, 700);
      if (S.fade < 0.02) {                                   /* dark now: switch, then fade in again */
        if (other) { S.cur = {style: w.style, scene: w.scene || 'plain'}; useProgram(S.cur); }
        if (seedNew) S.seed = S.seedTo.slice();
        if (seedNew || !S.ready) { S.pal = copyPal(S.palTo); ['warp', 'speed', 'react', 'contrast', 'sat', 'density'].forEach(function(k){ S.chr[k] = S.chrTo[k]; }); }
      }
    } else S.fade = artFollow(S.fade, 1, fdt, 1500, 1500);
    S.covMix = artFollow(S.covMix, 1, dt, 2500, 2500);
    S.cov = artFollow(S.cov, S.covTo, dt, 2000, 2000);

    var flow = live() ? S.chr.speed * (1 + 0.6 * S.a[1] * S.chr.react) : 0.35;
    /* the beach: the music may change the pace only gently, else palms and surf rock with every beat */
    S.flowS = artFollow(S.flowS || flow, flow, dt, 4000, 4000);
    if (S.cur.style === 'landscape' && (S.cur.scene === 'beach' || S.cur.scene === 'road')) flow = S.flowS;
    if (S.cur.style === 'landscape' && S.cur.scene === 'road') flow = artRoadFlow(S.info, flow, S.chr.speed);
    S.t += dt / 1000 * flow;
    /* Particles: a light wind. Mostly they drift up and to the left; gusts that grow with the mids turn them up and
       to the right for a while. g follows slowly (about 3 s), so the turn is a soft curve, never a jerk */
    var gust = (0.5 + 0.5 * Math.sin(S.t * 0.07 + 1.3)) * (0.25 + 0.75 * (live() ? S.a[1] : 0.3));
    S.gust = artFollow(S.gust, gust, dt, 3000, 3000);
    S.wind += dt / 1000 * flow * (1 - 1.7 * S.gust);
    if (S.wind > 10000 || S.wind < -10000) S.wind = 0;
    if (S.t > 10000) S.t -= 10000;

    if (!visible() && S.fade < 0.02) {                       /* switched off: one black picture, then rest */
      if (!S.dark) { if (gl) drawGl(); else { ctx2d.fillStyle = '#000'; ctx2d.fillRect(0, 0, W, H); } S.dark = true; }
      win = {at: now, n: 0, js: 0};
      return;
    }
    S.dark = false;
    if (S.turning || S.lost) return;
    if (gl) drawGl(); else draw2d();
    lyrMeasure(now);
    win.n++; win.js += performance.now() - t0;

    /* every 2 s: measured frame rate; too few frames -> smaller picture, long enough fine -> a little larger again */
    if (!win.at) win.at = now;
    if (now - win.at >= 2000) {
      fpsShown = win.n * 1000 / (now - win.at);
      if (now - S.startAt < 6000 || now - resizedAt < 4000 || S.fade < 0.9) { /* start (shaders, loading) and fades: not a fair measurement */ }
      else if (fpsShown < OPT.fps * 0.8 && adapt > 0.35) { adaptCeil = adapt * 0.95; adapt = Math.max(0.35, adapt * 0.85); goodWins = 0; size(); }
      else if (fpsShown >= OPT.fps * 0.95 && adapt < adaptCeil && ++goodWins >= 5) { adapt = Math.min(adaptCeil, adapt * 1.08); goodWins = 0; size(); }
      if (OPT.stats) stats(win.js / win.n);
      win = {at: now, n: 0, js: 0};
    }
    lastTick = now;
  }
  function stats(jsMs) {
    var a = S.a;
    statsEl.textContent = S.cur.style + (S.cur.style === 'landscape' ? ' (' + S.cur.scene + ')' : '') + ' · ' + kind + ' · ' + W + '×' + H + ' (' + Math.round(adapt * 100) + ' %) · ' +
      fpsShown.toFixed(1) + '/' + OPT.fps + ' fps · JS ' + jsMs.toFixed(1) + ' ms\n' +
      (S.vinyl ? 'Vinyl' : OPT.mode === 'live' ? 'Live' : 'Independent') + ' · ' + S.status + ' · VU ' + S.vu +
      (S.info ? ' · Energy ' + (S.info.energy == null ? '–' : S.info.energy) + ' · ' + (S.info.bpm || '–') + ' BPM' : '') +
      ' · Cover ' + (S.coverPal ? 'ja' : 'nein') + '\nBass ' + a[0].toFixed(2) + ' · Mitten ' + a[1].toFixed(2) + ' · Höhen ' + a[2].toFixed(2) + ' · Pegel ' + a[3].toFixed(2);
  }
  requestAnimationFrame(step);

  /* ---------- Full screen, mouse pointer, keys ---------- */
  function fullscreen() {
    var d = document, el = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) { (d.exitFullscreen || d.webkitExitFullscreen).call(d); return; }
    var f = el.requestFullscreen || el.webkitRequestFullscreen;
    if (f) f.call(el);
  }
  document.addEventListener('dblclick', fullscreen);
  document.addEventListener('keydown', function(e){
    if (e.key === 'f' || e.key === 'F') fullscreen();
    if (e.key === 's' || e.key === 'S') { OPT.stats = !OPT.stats; statsEl.style.display = OPT.stats ? '' : 'none'; }
    if (e.key === 'Escape' && OPT.target && S.artOn) {     /* TV window: Esc switches Art off (Xplorio.app closes it) */
      fetch(TAGS + '/art', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({on: false})}).catch(function(){});
    }
  });
  /* swipe left/right (or arrow keys): the next or previous art world, the landscapes once per scene. It is saved
     like a choice on the page "Art", so the TV follows when it shows Art; "auto" becomes that fixed world */
  var SWIPE_SEQ = [['fluid'], ['geometric'], ['particles'], ['landscape', 'plain'], ['landscape', 'mountains'], ['landscape', 'city'], ['landscape', 'beach'], ['landscape', 'camp'], ['landscape', 'road'],
                   ['album'], ['pieces'], ['depth'], ['ink'], ['aurora'], ['topo'], ['glass'], ['brush'], ['fire'], ['fractal']];
  var swipeEl = document.getElementById('swipe'), swipeTimer = null, names = {};
  window.addEventListener('message', function(e){
    if (e.origin === location.origin && e.data && e.data.type === 'xplorio-art-names') names = e.data.names || {};
  });
  function swipe(dir) {
    var w = wanted(), i = 0;
    SWIPE_SEQ.forEach(function(it, k){ if (it[0] === w.style && (!it[1] || it[1] === (w.scene || 'plain'))) i = k; });
    var it = SWIPE_SEQ[(i + dir + SWIPE_SEQ.length) % SWIPE_SEQ.length], body = {world: it[0]};
    OPT.style = it[0];
    if (it[1]) { OPT.scene = body.scene = it[1]; }
    if (EMBED) window.parent.postMessage({type: 'xplorio-art-set', body: body}, location.origin);
    else fetch(TAGS + '/art', {method: 'POST', headers: {'Content-Type': 'text/plain;charset=UTF-8'}, body: JSON.stringify(body)}).catch(function(){});
    swipeEl.textContent = (names[it[0]] || it[0]) + (it[1] ? ' · ' + (names['sc.' + it[1]] || it[1]) : '');
    swipeEl.classList.add('on');
    clearTimeout(swipeTimer);
    swipeTimer = setTimeout(function(){ swipeEl.classList.remove('on'); }, 1800);
  }
  var touch = null;
  document.addEventListener('touchstart', function(e){
    var p = e.touches[0]; touch = e.touches.length === 1 ? {x: p.clientX, y: p.clientY, at: Date.now()} : null;
  }, {passive: true});
  document.addEventListener('touchend', function(e){
    if (!touch) return;
    var p = e.changedTouches[0], dx = p.clientX - touch.x, dy = p.clientY - touch.y, quick = Date.now() - touch.at < 900;
    touch = null;
    if (quick && Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) swipe(dx < 0 ? 1 : -1);   /* to the left: next */
  }, {passive: true});
  document.addEventListener('keydown', function(e){
    if (e.key === 'ArrowRight') swipe(1);
    if (e.key === 'ArrowLeft') swipe(-1);
  });

  /* back to Xplorio (not in the TV window): a tap or a mouse movement shows a close button for a few seconds.
     iPhone and the home-screen app have no full screen for pages, so a double tap alone would leave no way out */
  var closeEl = document.getElementById('close'), hideTimer = null;
  function leave() {
    if (window.parent && window.parent !== window) { window.parent.postMessage('xplorio-art-close', location.origin); return; }   /* layer in Xplorio */
    if (window.opener && !window.opener.closed) { window.close(); return; }
    if (history.length > 1) { history.back(); return; }
    location.href = '../';
  }
  function wake() {
    document.body.classList.remove('nocursor');
    if (!OPT.target) closeEl.classList.add('on');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function(){ document.body.classList.add('nocursor'); closeEl.classList.remove('on'); }, 3500);
  }
  closeEl.addEventListener('click', function(e){ e.stopPropagation(); leave(); });
  document.addEventListener('mousemove', wake);
  document.addEventListener('touchstart', wake, {passive: true});
  document.addEventListener('click', wake);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !OPT.target && !(document.fullscreenElement || document.webkitFullscreenElement)) leave(); });
  document.body.classList.add('nocursor');
})();
