/* Streaming services without Volumio (only with PLAYER 'mpd'): TIDAL (tags/tidal/), Qobuz (tags/qobuz/) and
   HIGHRESAUDIO (tags/hra/), each with the user's own sign-in. Moved here from tag-service.js as it was.
   create({dataDir, mpd(cmds, cb), enabled() -> bool}). Node 8 loads this file; the services themselves need Node 18. */
var STREAM_LIBS = {qobuz: './qobuz/service.js', hra: './hra/service.js'};
var STREAM_CLASSES = {qobuz: 'QobuzService', hra: 'HraService'};
var IDS = ['tidal'].concat(Object.keys(STREAM_LIBS));

function create(o) {
  var enabled = o.enabled || function(){ return true; };
  /* TIDAL without Volumio (tags/tidal/: the user's own TIDAL login, proxy for MPD on 127.0.0.1:7780). Only with PLAYER 'mpd'
     and a Node with fetch (18 or newer); loaded on first use, so Volumio's tag service never touches it */
  var tidal = null;
  function tidalGet() {
    if (tidal !== null) return tidal || null;
    if (!enabled()) return null;
    tidal = false;
    if (typeof fetch !== 'function') { console.error('TIDAL: needs Node 18 or newer'); return null; }
    try {
      var tidalLib = require('./tidal/service.js');
      tidal = new tidalLib.TidalService({
        dataDir: o.dataDir, mpd: o.mpd,
        port: parseInt(process.env.TIDAL_PORT, 10) || 7780, cacheMb: parseInt(process.env.TIDAL_CACHE_MB, 10) || 1024,
        cacheDir: process.env.TIDAL_CACHE || '', ffmpeg: process.env.FFMPEG || 'ffmpeg',
        logger: {info: function(t){ console.error(t); }, warn: function(t){ console.error(t); }, error: function(t){ console.error(t); }}
      });
      tidal.start();
    } catch (e) { console.error('TIDAL: ' + e.message); tidal = false; }
    return tidal || null;
  }
  /* Qobuz and HIGHRESAUDIO without Volumio (tags/qobuz/, tags/hra/): the user's own sign-in; MPD gets addresses of a small
     redirector on 127.0.0.1:7781 (tags/streamkit.js) that sends it on to the service's file. Loaded like TIDAL */
  var streamSvcs = {}, streamRedirector = null;
  function streamSvcGet(id) {
    if (streamSvcs[id] !== undefined) return streamSvcs[id] || null;
    if (!enabled() || !STREAM_LIBS[id]) return null;
    streamSvcs[id] = false;
    if (typeof fetch !== 'function') return null;
    var log = {info: function(t){ console.error(t); }, warn: function(t){ console.error(t); }, error: function(t){ console.error(t); }};
    try {
      if (!streamRedirector) streamRedirector = new (require('./streamkit.js').Redirector)({port: parseInt(process.env.STREAMS_PORT, 10) || 7781, logger: log});
      var lib = require(STREAM_LIBS[id]);
      streamSvcs[id] = new lib[STREAM_CLASSES[id]]({dataDir: o.dataDir, redirector: streamRedirector, logger: log});
      streamSvcs[id].start();
    } catch (e) { console.error(id + ': ' + e.message); streamSvcs[id] = false; }
    return streamSvcs[id] || null;
  }
  /* all services of this kind that are loaded, TIDAL first (the order of the search lists) */
  function streamAll() {
    var l = [];
    var t = tidalGet(); if (t) l.push(t);
    Object.keys(STREAM_LIBS).forEach(function(id){ var s = streamSvcGet(id); if (s) l.push(s); });
    return l;
  }
  function streamFor(item) { return streamAll().filter(function(s){ return s.handles(item); })[0] || null; }
  /* the service if it is loaded already, without loading it (TIDAL seek) */
  function loaded(id) { return (id === 'tidal' ? tidal : streamSvcs[id]) || null; }
  /* radio-like extras of a playing stream address (title, cover) from the service it belongs to */
  function decorate(file, info) {
    var l = [tidal || null].concat(Object.keys(streamSvcs).map(function(k){ return streamSvcs[k] || null; }));
    l.some(function(t){ return t && t.decorate(file, info); });
  }
  return {tidal: tidalGet, get: streamSvcGet, all: streamAll, forItem: streamFor, loaded: loaded, decorate: decorate, IDS: IDS};
}

module.exports = {create: create, IDS: IDS};
