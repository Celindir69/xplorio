/* Xplorio Art (web/art.html, page "Art" in the menu): the wished state, kept in art.json, and who shows it.
   The interface only sets a state ({on, world, scene, dyn, mode, title, lyrics, lyrMove, autoSkip, autoPer, fps, width}); the pictures follow it live over
   GET /art/events (server-sent events "state"). A screen that draws for the TV (Xplorio.app on the Mac) reports itself
   with POST /art/seen {renderer, status, detail} every few seconds; seen within RENDERER_TTL_MS = connected.
   No commands are carried out: nothing here starts programs or touches files other than art.json.
   Pure parts (clean, apply, renderers) tested in tests/artstate.test.js. Node 8, ES5 only. */
var fs = require('fs');

var WORLDS = ['auto', 'fluid', 'geometric', 'particles', 'landscape', 'album', 'pieces', 'depth', 'ink', 'aurora', 'topo', 'glass', 'brush', 'fire', 'fractal'];   /* auto: chosen per album (web/js/artcore.js artWorld) */
var SCENES = ['auto', 'plain', 'mountains', 'city', 'beach', 'camp', 'road'];
var DYNS = ['calm', 'balanced', 'intense'];
var MODES = ['live', 'independent'];
var LYRMOVES = ['line', 'verse'];
var FPSS = [20, 24, 30];                                 /* frames per second of the picture */
var WIDTHS = [640, 800, 960, 1280];                      /* drawn width in pixels (16:9: 360p, 450p, 540p, 720p); less = lighter for the graphics */
var AUTOPERS = ['album', 'track'];                       /* auto: a new world per album or per track */                         /* lyrics: every line or every verse at another place */
var STATUSES = ['running', 'idle', 'nodisplay', 'error'];
var DEFAULTS = {on: false, world: 'fluid', scene: 'auto', dyn: 'calm', mode: 'live', title: true, lyrics: false, lyrMove: 'line', autoSkip: [], autoPer: 'album', fps: 24, width: 800};

/* worlds left out of "auto": a list of known worlds (not auto), sorted, at least one world must remain -> list or null */
function skipList(v) {
  if (!Array.isArray(v)) return null;
  var all = WORLDS.filter(function(w){ return w !== 'auto'; }), out = [];
  for (var i = 0; i < v.length; i++) { if (all.indexOf(v[i]) < 0) return null; if (out.indexOf(v[i]) < 0) out.push(v[i]); }
  if (out.length >= all.length) return null;
  return out.sort();
}
var RENDERER_TTL_MS = 8000;

/* Mood mixes that were started (web/js/moodmix.js, POST /art/mix): their criteria and tracks, so "auto" can choose one
   world for the whole mix (GET /art/mix?artist=&title= from the picture). Only in memory, the last MIX_KEEP mixes.
   body {moods, emin, emax, styles, tracks: [{ar, ti}]} -> {moods, emin, emax, styles, keys: {key: 1}} or null */
var MIX_KEEP = 3, MIX_TRACKS = 1000;
function trackKey(artist, title) {                         /* the same as web/js/artcore.js artTrackKey */
  return (String(artist || '') + '|' + String(title || '')).toLowerCase().replace(/\s+/g, ' ').trim();
}
function mixClean(b) {
  if (!b || !Array.isArray(b.tracks) || !b.tracks.length) return null;
  function words(v) {
    return (Array.isArray(v) ? v : []).filter(function(x){ return typeof x === 'string' && /^[\w &'-]{1,40}$/.test(x); }).slice(0, 20);
  }
  function en(v, d) { v = Math.round(+v); return v >= 1 && v <= 5 ? v : d; }
  var keys = {}, n = 0;
  b.tracks.slice(0, MIX_TRACKS).forEach(function(t){
    if (t && (t.ar || t.ti)) { keys[trackKey(t.ar, t.ti)] = 1; n++; }
  });
  if (!n) return null;
  var lo = en(b.emin, 1), hi = en(b.emax, 5);
  return {moods: words(b.moods), emin: Math.min(lo, hi), emax: Math.max(lo, hi), styles: words(b.styles), keys: keys};
}

/* anything read from the file or sent -> a valid state (unknown keys dropped, wrong values: default) */
function clean(o) {
  o = o && typeof o === 'object' ? o : {};
  return {
    on: o.on === true,
    world: WORLDS.indexOf(o.world) >= 0 ? o.world : DEFAULTS.world,
    scene: SCENES.indexOf(o.scene) >= 0 ? o.scene : DEFAULTS.scene,
    dyn: DYNS.indexOf(o.dyn) >= 0 ? o.dyn : DEFAULTS.dyn,
    mode: MODES.indexOf(o.mode) >= 0 ? o.mode : DEFAULTS.mode,
    title: o.title !== false,
    lyrics: o.lyrics === true,
    lyrMove: LYRMOVES.indexOf(o.lyrMove) >= 0 ? o.lyrMove : DEFAULTS.lyrMove,
    autoSkip: skipList(o.autoSkip) || [],
    autoPer: AUTOPERS.indexOf(o.autoPer) >= 0 ? o.autoPer : DEFAULTS.autoPer,
    fps: FPSS.indexOf(o.fps) >= 0 ? o.fps : DEFAULTS.fps,
    width: WIDTHS.indexOf(o.width) >= 0 ? o.width : DEFAULTS.width
  };
}

/* state + changes from a request -> {state, changed, error}. Only known keys, only allowed values; one wrong value
   rejects the whole request (nothing half applied) */
function apply(state, body) {
  var next = clean(state), changed = false, keys = ['on', 'world', 'scene', 'dyn', 'mode', 'title', 'lyrics', 'lyrMove', 'autoSkip', 'autoPer', 'fps', 'width'];
  var allowed = {world: WORLDS, scene: SCENES, dyn: DYNS, mode: MODES, lyrMove: LYRMOVES, autoPer: AUTOPERS, fps: FPSS, width: WIDTHS};
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (!body || body[k] === undefined) continue;
    var v = body[k];
    if (k === 'autoSkip') {
      var sk = skipList(v);
      if (!sk) return {state: clean(state), changed: false, error: k};
      if (sk.join() !== next.autoSkip.join()) { next.autoSkip = sk; changed = true; }
      continue;
    }
    if (k === 'on' || k === 'title' || k === 'lyrics') { if (typeof v !== 'boolean') return {state: clean(state), changed: false, error: k}; }
    else if (allowed[k].indexOf(v) < 0) return {state: clean(state), changed: false, error: k};
    if (next[k] !== v) { next[k] = v; changed = true; }
  }
  return {state: next, changed: changed, error: null};
}

/* renderer ids: short, lower case (e.g. "mac", "ipad-wohnzimmer") */
function rendererId(s) { s = String(s || ''); return /^[a-z0-9][a-z0-9-]{0,31}$/.test(s) ? s : null; }

/* {id: {status, detail, at}} -> list of the connected ones (seen within the TTL), sorted */
function renderers(map, now) {
  return Object.keys(map).filter(function(id){ return now - map[id].at < RENDERER_TTL_MS; }).sort().map(function(id){
    var r = map[id];
    return {id: id, status: r.status, detail: r.detail};
  });
}

/* store(file, write, tvApp): write(file, text) writes atomically; tvApp: a TV window can exist here (the Mac program,
   Xplorio.app; Windows, Linux and the Volumio plugin have none: there a browser at the TV shows web/art.html).
   info().tv tells the page. store(file, write): -> {get, set(body) -> {ok, error?}, seen(body), info(), listen(res)} */
function store(file, write, tvApp) {
  var state = clean(null), seenMap = {}, clients = [], mixes = [], mixSeq = 0;
  try { state = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { /* first start: defaults */ }
  function info() {
    var r = renderers(seenMap, Date.now());
    return {ok: true, state: clean(state), renderers: r, tv: !!tvApp || r.length > 0};
  }
  function push() {
    var line = 'event: state\ndata: ' + JSON.stringify(info()) + '\n\n';
    clients.forEach(function(r){ try { r.write(line); } catch (e) { /* gone, removed on close */ } });
  }
  var lastList = '';
  setInterval(function(){                                  /* a renderer that stopped reporting: tell the pages */
    var l = JSON.stringify(renderers(seenMap, Date.now()));
    if (l !== lastList) { lastList = l; push(); }
  }, 2000).unref();
  return {
    get: function(){ return clean(state); },
    info: info,
    set: function(body) {
      var r = apply(state, body);
      if (r.error) return {ok: false, error: 'invalid ' + r.error};
      if (r.changed) {
        state = r.state;
        try { write(file, JSON.stringify(state)); } catch (e) { console.log('art: saving failed: ' + e.message); }
        push();
      }
      return info();
    },
    seen: function(body) {
      var id = rendererId(body && body.renderer);
      if (!id) return {ok: false, error: 'invalid renderer'};
      var st = STATUSES.indexOf(body.status) >= 0 ? body.status : 'idle';
      var before = seenMap[id], detail = String(body.detail || '').slice(0, 80);
      seenMap[id] = {status: st, detail: detail, at: Date.now()};
      if (!before || before.status !== st || before.detail !== detail || Date.now() - before.at >= RENDERER_TTL_MS) { lastList = ''; push(); }
      return info();
    },
    mixSet: function(body) {
      var m = mixClean(body);
      if (!m) return {ok: false, error: 'invalid mix'};
      m.id = ++mixSeq;
      mixes.unshift(m); mixes.length = Math.min(mixes.length, MIX_KEEP);
      return {ok: true, id: m.id};
    },
    mixFind: function(artist, title) {                     /* newest mix that holds this track */
      var k = trackKey(artist, title);
      for (var i = 0; i < mixes.length; i++) {
        var m = mixes[i];
        if (m.keys[k]) return {ok: true, mix: {id: m.id, moods: m.moods, emin: m.emin, emax: m.emax, styles: m.styles}};
      }
      return {ok: true, mix: null};
    },
    listen: function(res) {
      clients.push(res);
      try { res.write('event: state\ndata: ' + JSON.stringify(info()) + '\n\n'); } catch (e) { /* gone */ }
      return function(){ var i = clients.indexOf(res); if (i >= 0) clients.splice(i, 1); };
    }
  };
}

module.exports = {clean: clean, apply: apply, mixClean: mixClean, trackKey: trackKey, rendererId: rendererId, renderers: renderers, store: store,
  WORLDS: WORLDS, SCENES: SCENES, DEFAULTS: DEFAULTS, RENDERER_TTL_MS: RENDERER_TTL_MS};
