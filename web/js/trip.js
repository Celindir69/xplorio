/* "On the go" (docs: "Unterwegs: ganze Titel"): with the headphones button on "only this device" (remote.js) this device
   plays whole tracks of the library instead of MPD's live stream. The live stream only ever holds a few seconds, so a
   dead spot or a change between Wi-Fi and mobile network stops the sound; a whole track on the device plays on.
   - The current track comes from the tag service (GET /track: the file, or MP3 converted by ffmpeg at the chosen
     bitrate), at the same time it is fetched whole into memory; the next one in the queue is fetched ahead as well.
   - MPD keeps running (only its stream output is on, nobody hears it), so search, queue, mixes and the time in Xplorio
     stay as they are. This device follows the player's track, play and pause; when it starts a track late (loading,
     dead spot) it moves MPD's time to its own, when its track ends it goes on to the next one by itself.
   - Tracks from streaming services and radio are no files: for them the live stream stays (remote.js).
   Chosen per device on the "Playback" page (localStorage TRIP_KEY: '' = live stream, 'orig' or kbit/s).
   Classic script, shared global scope; loaded after remote.js. */
var TRIP_KEY = 'xplorioTrip';
var TRIP_Q = ['', 'orig', '320', '192', '128'];
var TRIP_DIRECT_RE = /\.(m4a|mp4|m4b|aac|flac|mp3|wav)$/i, TRIP_AUDIO_RE = /\.(m4a|mp4|m4b|aac|flac|mp3|dsf|dff|wav|aiff?|ogg|oga|opus|wv|ape)$/i;
var TRIP_DRIFT_S = 3, TRIP_AHEAD_S = 90, TRIP_STALL_MS = 8000, TRIP_PING_MS = 30000;
var tripAudio = null, tripCur = null, tripNext = null, tripMpd = null, tripQueue = [], tripQueueAt = 0;
var tripSelf = 0, tripSeekAt = 0, tripProg = {t: -1, at: 0}, tripRetryN = 0, tripPingAt = 0;
/* back from the lock screen (or another app): for a few seconds this device leads. The page slept, the player's state
   it knows is old, and the player ran on by its own clock (it may already be one track further); following it here
   jumped into the middle of the next track. So the player is set to this device's track and time instead */
var TRIP_WAKE_MS = 8000, tripWakeAt = 0;
/* diagnosis: what this device does, to the tag service (GET /trip/log there shows it). Client time and whether the
   page is hidden go along; a gap in the times shows where iOS let the page sleep */
function tripName(u) { var k = tripKey(u); return k.slice(k.lastIndexOf('/') + 1).slice(0, 40); }
/* off unless switched on for a diagnosis: open Xplorio once with ?triplog=1 (?triplog=0 switches it off again) */
var TRIP_LOG_KEY = 'xplorioTripLog';
(function(){
  try {
    var m = /[?&]triplog=([01])/.exec(String(typeof location !== 'undefined' && location.search || ''));
    if (m) { if (m[1] === '1') localStorage.setItem(TRIP_LOG_KEY, '1'); else localStorage.removeItem(TRIP_LOG_KEY); }
  } catch (e) { /* private mode */ }
})();
function tripLogOn() { try { return localStorage.getItem(TRIP_LOG_KEY) === '1'; } catch (e) { return false; } }
function tripLog(m) {
  if (typeof TAGS === 'undefined' || !TAGS || typeof fetch !== 'function' || !tripLogOn()) return;
  var d = new Date(), t = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  var a = tripAudio, st = a ? ' [t=' + Math.round(tripPos()) + ' p=' + (a.paused ? 1 : 0) + ' e=' + (a.ended ? 1 : 0) + ' rs=' + a.readyState + ']' : '';
  try { fetch(TAGS + '/trip/log?m=' + encodeURIComponent(t + (document.hidden ? ' H ' : ' V ') + m + st)).catch(function(){}); } catch (e) { /* no matter */ }
}
function tripWaking() { return Date.now() - tripWakeAt < TRIP_WAKE_MS; }
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) tripWakeAt = Date.now(); if (tripCur) tripLog('visible=' + !document.hidden); });
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pageshow', function(){ tripWakeAt = Date.now(); });
  document.addEventListener('click', function(){ tripWakeAt = 0; }, true);   /* a tap here (other track, slider): it counts */
}

function tripQ() { try { var v = localStorage.getItem(TRIP_KEY) || ''; return TRIP_Q.indexOf(v) >= 0 ? v : ''; } catch (e) { return ''; } }
function tripSetQ(v) { try { if (v) localStorage.setItem(TRIP_KEY, v); else localStorage.removeItem(TRIP_KEY); } catch (e) { /* private mode */ } tripStop(); }
function tripKey(u) { return String(u || '').replace(/^\/+/, '').replace(/^(music-library\/|mnt\/)/, ''); }
function tripFile(u) { var k = tripKey(u); return /^(INTERNAL|USB|NAS)\//.test(k) && TRIP_AUDIO_RE.test(k); }
function tripOn() {
  return typeof TAGS !== 'undefined' && !!TAGS && !!tripQ() && typeof remoteMode !== 'undefined' && remoteMode === 'remote' && remoteListen;
}
/* the live stream should keep away: whole tracks for the current one (remote.js asks before it connects) */
var tripLastUri = '';                                           /* track of the last player state (curUri is set after remoteSync) */
function tripWants() { return tripOn() && tripFile(tripLastUri || (typeof curUri !== 'undefined' ? curUri : '')); }
var tripFf = true;                                              /* ffmpeg on the player (GET /remote, remote.js); without it only originals */
function tripDirect(u) { return (tripQ() === 'orig' || !tripFf) && TRIP_DIRECT_RE.test(tripKey(u)); }
function tripUrl(u, t) {
  var q = tripFf ? tripQ() : 'orig';
  return TAGS + '/track?uri=' + encodeURIComponent(tripKey(u)) + '&q=' + encodeURIComponent(q) + (t > 0 && !tripDirect(u) ? '&t=' + Math.floor(t) : '');
}
function tripPos() { return tripCur ? tripCur.base + (tripAudio ? tripAudio.currentTime || 0 : 0) : 0; }
/* what is known of the track rec plays: the player's state for it, else its queue entry (matched by the file, a
   position alone may belong to an older queue) */
function tripInfo(rec) {
  if (!rec) return {};
  if (rec.info) return rec.info;
  var k = tripKey(rec.uri), it = tripQueueItems[rec.pos];
  if (it && tripKey(it.uri) === k) return it;
  for (var i = 0; i < tripQueueItems.length; i++) if (tripKey((tripQueueItems[i] || {}).uri) === k) return tripQueueItems[i];
  return {};
}
/* the track's real length: a converted stream (MP3 by ffmpeg) has no length, Safari guesses one (hours) */
function tripDur() { return Number(tripInfo(tripCur).duration) || 0; }
function tripLeft() {
  if (!tripCur) return Infinity;
  var real = tripDur();
  if (real > 0) return real - tripPos();
  var d = tripAudio && tripAudio.duration;
  return isFinite(d) && d > 0 ? d - tripAudio.currentTime : Infinity;
}
function tripMpdNow() { return tripMpd ? tripMpd.seek + (tripMpd.status === 'play' ? (Date.now() - tripMpd.at) / 1000 : 0) : 0; }

function tripEl() {
  if (tripAudio) return tripAudio;
  tripAudio = new Audio();
  tripAudio.preload = 'auto';
  tripAudio.addEventListener('ended', tripEnded);
  tripAudio.addEventListener('error', function(){ if (tripCur && tripAudio.src) tripRescue(); });
  tripAudio.addEventListener('playing', tripPlaying);
  tripAudio.addEventListener('timeupdate', tripAhead);
  ['ended', 'pause', 'play', 'stalled', 'waiting', 'emptied', 'error'].forEach(function(e){
    tripAudio.addEventListener(e, function(){ tripLog('ev ' + e + (e === 'error' && tripAudio.error ? ' code=' + tripAudio.error.code : '')); });
  });
  ['pause', 'seeked', 'durationchange', 'loadedmetadata'].forEach(function(e){ tripAudio.addEventListener(e, tripPosState); });
  tripAudio.addEventListener('pause', function(){                 /* paused on the lock screen or by a call: the player pauses too */
    if (Date.now() < tripSelf || !tripCur || tripAudio.ended || !tripMpd || tripMpd.status !== 'play') return;
    remoteHold = Date.now() + 4000;
    if (typeof cmd === 'function') cmd('pause');
  });
  return tripAudio;
}
function tripQuiet(fn) { tripSelf = Date.now() + 800; fn(); }    /* own pause/src changes are no user's pause */
function tripRevoke(x) { if (x && x.blob) try { URL.revokeObjectURL(x.blob); } catch (e) { /* gone */ } }

/* whole track into memory -> Promise of an object URL; tries again a few times (dead spot) */
function tripFetch(rec) {
  var tries = 0;
  rec.loading = true;
  (function go() {
    if (rec.dead) return;
    fetch(tripUrl(rec.uri, 0)).then(function(r){ if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(function(b){
      if (rec.dead) return;
      rec.blob = URL.createObjectURL(b); rec.loading = false;
      if (rec === tripCur) tripPrefetch();                        /* current one safe: now the next */
    }).catch(function(){
      if (rec.dead) return;
      if (++tries > 6) { rec.loading = false; if (rec === tripCur) tripPrefetch(); return; }
      setTimeout(go, Math.min(30000, 2000 * tries));
    });
  })();
}
function tripPrefetch() {
  if (!tripCur || tripCur.pos < 0) return;
  var i = tripCur.pos + 1, u = tripQueue[i];
  if (!u || !tripFile(u)) return;
  if (tripNext && tripNext.pos === i && tripKey(tripNext.uri) === tripKey(u)) return;
  if (tripNext) { tripNext.dead = true; tripRevoke(tripNext); }
  tripNext = {uri: u, pos: i, blob: null, base: 0};
  tripFetch(tripNext);
}
/* while a track plays: know the next one before it ends. On the lock screen iOS keeps the page running only while
   sound plays; at the end of a track there is no time to ask the player first (the page sleeps, the next track never
   starts, and iOS plays the ended track again by itself from its own controls: the first track ran in a loop).
   With AutoDJ the next track is added only while this one plays, so the queue is asked again near the end.
   timeupdate also comes while the page is in the background, timers there hardly do */
var tripAheadAt = 0;
function tripAhead() {
  if (!tripCur || tripCur.pos < 0 || !tripAudio || tripAudio.paused) return;
  var now = Date.now(), left = tripLeft();
  if (now - tripAheadAt < 15000) return;
  if (left > TRIP_AHEAD_S && now - tripQueueAt < 120000 && tripQueueOk() && tripQueue[tripCur.pos + 1]) return;
  tripAheadAt = now;
  var rec = tripCur;
  tripQueueLoad(true).then(function(){ tripLog('ahead queue=' + tripQueue.length + ' ok=' + tripQueueOk() + ' next=' + tripName(tripQueue[rec.pos + 1])); if (tripCur === rec && tripQueueOk()) tripPrefetch(); });
}
function tripQueueLoad(force) {
  if (!force && Date.now() - tripQueueAt < 20000) return Promise.resolve(tripQueue);
  tripQueueAt = Date.now();
  return withTimeout(player.queue(), 6000).then(function(j){
    var q = (j && j.queue) || [];
    tripQueue = q.map(function(it){ return it.uri || ''; });
    tripQueueItems = q;
    return tripQueue;
  }, function(){ return tripQueue; });
}
var tripQueueItems = [];

/* play track uri (queue position pos, -1 unknown) from second at */
function tripLoad(uri, pos, at) {
  var el = tripEl(), old = tripCur;
  if (old) old.dead = true;
  var rec;
  if (tripNext && tripKey(tripNext.uri) === tripKey(uri) && (pos < 0 || tripNext.pos === pos)) { rec = tripNext; tripNext = null; rec.dead = false; }
  else rec = {uri: uri, pos: pos, blob: null, base: 0};
  if (old && old !== rec) tripRevoke(old);
  rec.pos = pos;
  tripLog('load ' + pos + ' ' + tripName(uri) + ' at=' + Math.round(at || 0) + (rec.blob ? ' mem' : ' net'));
  rec.info = tripMpd && tripMpd.info && tripKey(tripMpd.uri) === tripKey(uri) ? tripMpd.info : null;
  tripCur = rec;
  tripMeta();                                                    /* lock screen at once, not only once the queue is in */
  tripRetryN = 0; tripProg = {t: -1, at: Date.now()};
  var seekable = !!rec.blob || tripDirect(uri);
  rec.base = seekable ? 0 : Math.max(0, at || 0);
  tripQuiet(function(){ el.src = rec.blob || tripUrl(uri, rec.base); });
  tripSeekWhenReady(seekable && at > 0 ? at : -1, rec);
  tripPlay();
  if (!rec.blob && !rec.loading) tripFetch(rec);                 /* the current one into memory too: plays on in a dead spot */
  /* the queue as known may be older than the track (another album started): then fetch it anew */
  var stale = pos >= 0 && tripKey(tripQueue[pos]) !== tripKey(uri);
  tripQueueLoad(stale).then(function(){
    if (tripCur !== rec) return;
    if (rec.pos < 0 && tripMpd && tripKey(tripMpd.uri) === tripKey(uri)) rec.pos = tripMpd.pos;
    tripMeta();
    if (rec.blob) tripPrefetch();
  });
}
/* seek once the track is loaded; a seek still waiting for an earlier track is dropped (else it hit the next track,
   which then started at the time of the one before); at < 0: only drop it */
var tripSeekWait = null;
function tripSeekWhenReady(at, rec) {
  var el = tripAudio;
  if (tripSeekWait) { el.removeEventListener('loadedmetadata', tripSeekWait); tripSeekWait = null; }
  if (at < 0) return;
  rec = rec || tripCur;
  var src = el.src;
  function go() {
    if (tripSeekWait === go) { el.removeEventListener('loadedmetadata', go); tripSeekWait = null; }
    if (tripCur !== rec || el.src !== src) return;
    try { el.currentTime = at; } catch (e) { /* not yet */ }
  }
  if (el.readyState >= 1) go(); else { tripSeekWait = go; el.addEventListener('loadedmetadata', go); }
}
function tripPlay() {
  if (tripAudio.ended && tripCur) return tripEnded();           /* play() on an ended track starts it again from 0 */
  var p = tripAudio.play();
  if (p && p.catch) p.catch(function(e){
    if (e && e.name === 'NotAllowedError') {                       /* iOS: sound only after a tap -> pause, Play continues */
      if (document.hidden) return;
      remoteHold = Date.now() + 4000;
      if (typeof cmd === 'function') cmd('pause');
      showToast(T('remote.tap'));
    } else if (e && e.name !== 'AbortError') tripRescue();
    tripLog('play failed ' + (e && e.name));
  });
}
function tripPause() { if (tripAudio && !tripAudio.paused) tripQuiet(function(){ tripAudio.pause(); }); }

/* sound again: if this device started late, the player's time follows it (the display and synced lyrics stay right) */
function tripPlaying() {
  tripRetryN = 0; tripProg = {t: tripAudio.currentTime, at: Date.now()};
  tripPosState();
  if (!tripCur || !tripMpd) return;
  var here = tripPos();
  if (tripKey(tripMpd.uri) === tripKey(tripCur.uri)) {
    if (Math.abs(tripMpdNow() - here) > TRIP_DRIFT_S) tripMpdSeek(here);
  } else if (tripCur.pos >= 0 && (tripMpd.pos === tripCur.pos - 1 || tripWaking())) {   /* the player elsewhere: to ours */
    tripMpdTo(tripCur.pos, here);
  }
}
function tripMpdSeek(s) { tripSeekAt = Date.now(); tripMpd.seek = s; tripMpd.at = Date.now(); player.seek(s); }
/* the player to this device's track and time, by position ("next" twice on an old state skipped a track) */
function tripMpdTo(pos, s) {
  tripSeekAt = Date.now();
  tripMpd = {uri: tripCur.uri, pos: pos, seek: s, status: 'play', at: Date.now()};
  player.playAt(pos, Math.max(0, Math.floor(s)));
}

/* track over: straight on with the next one (fetched ahead), the player follows */
function tripQueueOk() { return !!tripCur && tripCur.pos >= 0 && tripKey(tripQueue[tripCur.pos]) === tripKey(tripCur.uri); }
function tripEnded(again) {
  if (!tripCur) return;
  tripLog('ended pos=' + tripCur.pos + ' dur=' + Math.round(tripDur()) + ' queue=' + tripQueue.length + ' ok=' + tripQueueOk() + ' next=' + tripName(tripQueue[tripCur.pos + 1]) + (again === true ? ' again' : ''));
  var dur = tripDur();
  if (!tripCur.blob && dur > 30 && tripPos() < dur - 10) return tripRescue();   /* the connection ended the track early */
  /* the queue as known is older (another album, AutoDJ added one): fetch it first, a position of the old one
     started a wrong track here, which then played on beside the player */
  if (again !== true && tripCur.pos >= 0 && (!tripQueueOk() || !tripQueue[tripCur.pos + 1])) {
    var rec = tripCur;
    if (rec.ending) return;                                      /* already asking */
    rec.ending = true;
    return tripQueueLoad(true).then(function(){ rec.ending = false; if (tripCur === rec) tripEnded(true); });
  }
  if (!tripQueueOk() && tripCur.pos >= 0) return;               /* still unclear: the player's next state decides */
  var i = tripCur.pos + 1, u = tripQueue[i];
  if (tripCur.pos < 0 || !u) return;                             /* end of the queue: the player stops too */
  if (!tripFile(u)) { tripStop(); return; }                      /* streaming track: the live stream takes over (next state) */
  tripLoad(u, i, 0);
}

/* the connection broke while the track was still loading: from memory if it is there, else ask again from where it stood */
function tripRescue() {
  if (!tripCur || !tripOn()) return;
  tripLog('rescue' + (tripCur.blob ? ' mem' : ''));
  var at = tripPos(), rec = tripCur;
  if (rec.blob && tripAudio.src !== rec.blob) {
    rec.base = 0;
    tripQuiet(function(){ tripAudio.src = rec.blob; });
    tripSeekWhenReady(at);
    return tripPlay();
  }
  var ms = [1000, 2000, 4000, 8000, 15000][Math.min(tripRetryN++, 4)];
  if (tripRetryN === 2 && !document.hidden) showToast(T('remote.reconnect'));
  setTimeout(function(){
    if (tripCur !== rec || !tripOn() || !tripMpd || tripMpd.status !== 'play') return;
    if (rec.blob) return tripRescue();
    var seekable = tripDirect(rec.uri);
    rec.base = seekable ? 0 : at;
    tripQuiet(function(){ tripAudio.src = tripUrl(rec.uri, rec.base); });
    if (seekable) tripSeekWhenReady(at);
    tripPlay();
  }, ms);
}

/* watchdog: playing wanted, the time stands still (a stalled connection reports no error); ping: still listening */
setInterval(function(){
  if (!tripCur || !tripAudio || tripAudio.paused || !tripOn()) return;
  var now = Date.now(), t = tripAudio.currentTime;
  if (now - tripPingAt > TRIP_PING_MS) { tripPingAt = now; fetch(TAGS + '/remote?trip=1').catch(function(){}); }
  if (now - tripPosAt > 10000) tripPosState();
  if (t !== tripProg.t) { tripProg = {t: t, at: now}; return; }
  if (now - tripProg.at > TRIP_STALL_MS) { tripProg.at = now; tripRescue(); }
}, 1000);

/* every player state (remote.js remoteSync): true if this device plays it as a whole track */
function tripSync(st) {
  tripLastUri = st.uri || '';
  if (tripCur && tripOn()) tripLog('state ' + st.status + ' ' + st.position + ' ' + tripName(st.uri) + ' seek=' + Math.round((Number(st.seek) || 0) / 1000) + ' cur=' + tripCur.pos + ' ' + tripName(tripCur.uri));
  if (!tripOn() || !tripFile(st.uri)) { tripStop(); return false; }
  var fresh = {uri: st.uri, pos: typeof st.position === 'number' ? st.position : -1, seek: (Number(st.seek) || 0) / 1000,
               status: st.status, at: Date.now(),
               info: {uri: st.uri, title: st.title, artist: st.artist, album: st.album, albumart: st.albumart, duration: st.duration}};
  var moved = !tripMpd || tripKey(tripMpd.uri) !== tripKey(fresh.uri);
  tripMpd = fresh;
  if (st.status !== 'play' || Date.now() < remoteHold) { tripPause(); return true; }
  if (tripCur && tripKey(tripCur.uri) === tripKey(st.uri)) {
    if (tripCur.pos < 0) tripCur.pos = fresh.pos;
    if (tripCur.info !== fresh.info) { tripCur.info = fresh.info; tripMeta(); }
    if (tripAudio.ended) tripEnded();                            /* over here, the player a little behind: on to the next,
                                                                   not the same track from the start again (that one then
                                                                   set the player back to 0: it ran in a loop) */
    else if (tripAudio.paused) { tripRetryN = 0; tripPlay(); }
    else if (Date.now() - tripSeekAt > 3000 && !moved && Math.abs(fresh.seek - tripPos()) > TRIP_DRIFT_S + 2) {
      /* just woken: the player follows this device; else someone moved the time (slider, other device): follow it.
         Right after an own seek the answer may still be old */
      if (tripWaking()) tripMpdSeek(tripPos()); else tripSeekHere(fresh.seek);
    }
    return true;
  }
  /* just woken and this device plays on: the player goes back to its track instead of this device jumping */
  if (tripCur && !tripAudio.paused && tripCur.pos >= 0 && tripWaking()) {
    if (Date.now() - tripSeekAt > 3000) tripMpdTo(tripCur.pos, tripPos());
    return true;
  }
  /* the player went on to the next track while this device still plays the end of the one before: finish it first */
  if (tripCur && !tripAudio.paused && tripCur.pos >= 0 && fresh.pos === tripCur.pos + 1 && tripLeft() < TRIP_AHEAD_S) return true;
  tripLoad(st.uri, fresh.pos, fresh.seek);
  return true;
}
function tripSeekHere(s) {
  if (!tripCur) return;
  if (tripCur.blob || tripDirect(tripCur.uri)) { tripCur.base = 0; try { tripAudio.currentTime = s; } catch (e) { /* not yet */ } return; }
  tripLoad(tripCur.uri, tripCur.pos, s);
}

function tripStop() {
  if (tripCur) { tripCur.dead = true; tripRevoke(tripCur); }
  if (tripNext) { tripNext.dead = true; tripRevoke(tripNext); }
  tripCur = tripNext = null; tripMpd = null;
  if (tripAudio && tripAudio.src) tripQuiet(function(){ tripAudio.pause(); tripAudio.removeAttribute('src'); tripAudio.load(); });
}

/* lock screen: title, artist, cover; buttons go to the player (and at once to the track here) */
var tripMetaKey = '', tripPosAt = 0;
function tripMeta() {
  if (!tripCur || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  var it = tripInfo(tripCur);
  var m = {title: it.title || it.name || '', artist: it.artist || '', album: it.album || '', art: it.albumart || ''};
  var key = tripKey(tripCur.uri) + '|' + m.title + '|' + m.artist + '|' + m.album + '|' + m.art;
  if (key !== tripMetaKey) {                                     /* the same again: no new picture (it flickered) */
    tripMetaKey = key;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({title: m.title, artist: m.artist, album: m.album,
        artwork: m.art ? [{src: artUrl(m.art)}] : []});
    } catch (e) { /* older browser */ }
  }
  tripPosState();
}
/* time on the lock screen: the track's real length and the time within it (a converted stream starts at base, and
   its own length is Safari's guess; without this the lock screen showed e.g. 4:51 / -14:49:57) */
function tripPosState() {
  if (!tripCur || !tripAudio || typeof navigator === 'undefined' || !navigator.mediaSession) return;
  var ms = navigator.mediaSession;
  tripPosAt = Date.now();
  try { ms.playbackState = tripAudio.paused ? 'paused' : 'playing'; } catch (e) { /* older browser */ }
  if (typeof ms.setPositionState !== 'function') return;
  var dur = tripDur();
  try {
    if (dur > 0) ms.setPositionState({duration: dur, playbackRate: 1, position: Math.max(0, Math.min(tripPos(), dur))});
    else ms.setPositionState();                                  /* unknown: none rather than a wrong one */
  } catch (e) { /* not supported */ }
}
/* a time chosen on the lock screen: here and on the player (before, only this device moved and the two parted) */
function tripSeekBoth(s) {
  if (!tripCur) return;
  var dur = tripDur();
  s = Math.max(0, dur > 0 ? Math.min(s, dur - 1) : s);
  tripSeekAt = Date.now();
  tripSeekHere(s);
  if (tripMpd && tripKey(tripMpd.uri) === tripKey(tripCur.uri)) tripMpdSeek(s);
  tripPosState();
}
/* previous/next on the lock screen: both go to the same queue position (with "next" the player went on from its own
   track, this device from its own; when the two stood apart they stayed apart) */
function tripSkip(d) {
  if (!tripCur || tripCur.pos < 0 || !tripQueueOk()) { tripSeekAt = Date.now(); return player.cmd(d > 0 ? 'next' : 'prev'); }
  var i = tripCur.pos + d, u = tripQueue[i];
  if (i < 0 || !u) return player.cmd(d > 0 ? 'next' : 'prev');
  tripSeekAt = Date.now();
  if (!tripFile(u)) { player.playAt(i, 0); return; }            /* streaming track: the live stream takes over */
  tripMpd = {uri: u, pos: i, seek: 0, status: 'play', at: Date.now(), info: null};
  player.playAt(i, 0);
  tripLoad(u, i, 0);
}
(function(){
  if (!('mediaSession' in navigator)) return;
  var on = function(a, fn){ try { navigator.mediaSession.setActionHandler(a, function(d){ tripLog('lock screen ' + a); if (tripCur && tripOn()) fn(d); }); } catch (e) { /* not supported */ } };
  on('play', function(){ remoteHold = 0; if (typeof cmd === 'function') cmd('play'); tripPlay(); });
  on('pause', function(){ remoteHold = Date.now() + 4000; tripPause(); if (typeof cmd === 'function') cmd('pause'); });
  on('nexttrack', function(){ tripSkip(1); });
  on('previoustrack', function(){ tripSkip(-1); });
  on('seekto', function(d){ if (d && isFinite(d.seekTime)) tripSeekBoth(d.seekTime); });
  /* none: iOS then shows previous/next instead of -10/+10 s, which moved only this device's sound, not the player */
  ['seekbackward', 'seekforward'].forEach(function(a){ try { navigator.mediaSession.setActionHandler(a, null); } catch (e) { /* not supported */ } });
})();

/* Play: start the sound here within the tap, iOS allows it only then */
document.addEventListener('click', function(ev){
  if (!tripWants() || !ev.target || !ev.target.closest || !ev.target.closest('#cPlay')) return;
  if (typeof remoteWant !== 'undefined' && remoteWant) return;     /* playing: this tap pauses */
  remoteHold = 0;
  if (tripCur && tripAudio && tripAudio.src && tripKey(tripCur.uri) === tripKey(curUri)) tripPlay();
  else tripLoad(curUri, tripMpd && tripKey(tripMpd.uri) === tripKey(curUri) ? tripMpd.pos : -1, tripMpd ? tripMpdNow() : 0);
}, true);

/* quality display while playing here */
function tripQuality() {
  if (!tripCur || !tripOn()) return null;
  var q = tripQ(), m = /\.([a-z0-9]+)$/i.exec(tripKey(tripCur.uri));
  var direct = tripDirect(tripCur.uri);
  return {kind: 'stream', label: T('trip.label'), tech: direct ? [(m ? m[1] : '').toUpperCase(), T('trip.orig')] : ['MP3', (q === 'orig' ? 320 : q) + ' kbps']};
}
