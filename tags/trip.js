/* "On the go" playback on a device (web/js/trip.js): instead of MPD's live stream the device fetches whole tracks
   (GET /track in the tag service), as files or, with a smaller bitrate, converted to MP3 by ffmpeg. A whole track on
   the device survives dead spots; the live stream only ever holds a few seconds. Node 8, ES5 only. */

var AUDIO_RE  = /\.(m4a|mp4|m4b|aac|flac|mp3|dsf|dff|wav|aiff?|ogg|oga|opus|wv|ape)$/i;
var DIRECT_RE = /\.(m4a|mp4|m4b|aac|flac|mp3|wav)$/i;   /* browsers (Safari, Chrome) play these themselves */
var KBPS      = [128, 192, 256, 320];
var MIME      = {mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav'};

/* what to send for a file and the wanted quality q ('orig' or kbit/s) -> {direct: true} or {kbps} or null (not audio).
   Start time t (s) or a format the browser cannot play: converted, with q=orig at 320 kbit/s */
function plan(file, q, t) {
  if (!AUDIO_RE.test(String(file || ''))) return null;
  var k = parseInt(q, 10);
  if (KBPS.indexOf(k) < 0) k = 0;
  if (!k && !(t > 0) && DIRECT_RE.test(file)) return {direct: true};
  return {kbps: k || 320};
}

function mime(file) {
  var m = /\.([a-z0-9]+)$/i.exec(String(file || ''));
  return (m && MIME[m[1].toLowerCase()]) || 'application/octet-stream';
}

/* ffmpeg arguments: audio only (no cover), 44.1 kHz (MP3 allows at most 48 kHz; hi-res and DSD are converted), MP3 to stdout */
function ffArgs(full, kbps, t) {
  var a = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (t > 0) a.push('-ss', String(Math.floor(t)));
  return a.concat(['-i', full, '-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-b:a', kbps + 'k', '-ar', '44100', '-f', 'mp3', 'pipe:1']);
}

/* Range header for a file of size bytes -> {status, start, end, headers}; 416 for a range beyond the end */
function fileRange(size, range, type) {
  var head = {'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store'};
  var m = /^bytes=(\d*)-(\d*)$/.exec(String(range || '').trim());
  if (!m || (!m[1] && !m[2])) { head['Content-Length'] = String(size); return {status: 200, start: 0, end: size - 1, headers: head}; }
  var start, end;
  if (!m[1]) { start = Math.max(0, size - +m[2]); end = size - 1; }      /* "bytes=-500": the last 500 */
  else { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; }
  if (start >= size || end < start) {
    head['Content-Range'] = 'bytes */' + size;
    return {status: 416, start: 0, end: -1, headers: head};
  }
  head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  head['Content-Length'] = String(end - start + 1);
  return {status: 206, start: start, end: end, headers: head};
}

/* Converted tracks, kept a while in memory. Safari plays <audio> by byte ranges and asks again from where it stands
   (after a stall, every few seconds). A conversion has no size before it is done; answering each range with a new
   conversion from the start (and a made-up size of hours) handed Safari the track's beginning again at its current
   place: the track played on and on (lock screen 3:40 / -0:00, time 400 s and more). So one conversion per track,
   ranges from its bytes, with the real size once it is done (ffmpeg is much faster than playback).
   opts: spawn(file, kbps, t) -> child process with stdout, max (entries kept), keepMs, now() */
function Conversions(opts) {
  this.o = opts || {};
  this.list = [];
}
Conversions.prototype.running = function() {
  return this.list.filter(function(c){ return !c.done; }).length;
};
/* the conversion of file at kbps from second t (started if not there) -> conv, or null if spawn failed */
Conversions.prototype.get = function(file, kbps, t) {
  var o = this.o, now = (o.now || Date.now)(), key = file + '|' + kbps + '|' + (Math.floor(t) || 0), keep = o.keepMs || 600000;
  this.list = this.list.filter(function(c){ return !c.done || now - c.used < keep; });
  for (var i = 0; i < this.list.length; i++) if (this.list[i].key === key && !this.list[i].failed) { this.list[i].used = now; return this.list[i]; }
  var ch;
  try { ch = o.spawn(file, kbps, t); } catch (e) { return null; }
  var c = {key: key, chunks: [], size: 0, done: false, failed: false, used: now, subs: []};
  function tell() { c.subs.slice().forEach(function(f){ f(); }); }
  function finish(failed) { if (c.done) return; c.done = true; c.failed = failed || !c.size; tell(); }
  ch.on('error', function(e){ c.error = e; finish(true); });
  ch.on('exit', function(code){ if (code) c.exitCode = code; });
  ch.stdout.on('data', function(d){ c.chunks.push(d); c.size += d.length; tell(); });
  ch.stdout.on('end', function(){ finish(false); });
  ch.stdout.on('error', function(){ finish(true); });
  this.list.push(c);
  var max = o.max || 4;
  while (this.list.length > max) {                      /* the oldest finished ones go first */
    var j = -1, k;
    for (k = 0; k < this.list.length; k++) if (this.list[k].done && (j < 0 || this.list[k].used < this.list[j].used)) j = k;
    if (j < 0) break;
    this.list.splice(j, 1);
  }
  return c;
};
/* follow conv: fn() at every new piece and at the end; -> function that stops following */
function convFollow(c, fn) {
  c.subs.push(fn);
  return function(){ var i = c.subs.indexOf(fn); if (i >= 0) c.subs.splice(i, 1); };
}
function convBytes(c, start, end) {
  if (!c.joined || c.joined.length !== c.size) c.joined = Buffer.concat(c.chunks, c.size);   /* once done, joined once */
  return c.joined.slice(start, end + 1);
}

module.exports = {AUDIO_RE: AUDIO_RE, plan: plan, mime: mime, ffArgs: ffArgs, fileRange: fileRange,
                  Conversions: Conversions, convFollow: convFollow, convBytes: convBytes};
