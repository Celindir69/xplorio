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

module.exports = {AUDIO_RE: AUDIO_RE, plan: plan, mime: mime, ffArgs: ffArgs, fileRange: fileRange};
