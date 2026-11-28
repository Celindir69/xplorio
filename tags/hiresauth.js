/* Library check "Real quality": lossless files whose quality is only on the label, from the audio analysis on the Mac
   (tools/essentia/analyse.py, field "hr" of essentia.jsonl):
   - padded: 24 bit, but only 16 of them in use (exact: the lowest 8 bits are zero in every sample)
   - upsampled: 88.2 kHz and more, but the music stops behind a filter at CD or 48 kHz height (estimate)
   - lossy: the music stops behind a filter at 19.6 kHz or below, as MP3 and AAC encoders cut it (estimate)
   The analysis matches tracks by artist and title, so it may have heard another version of the track: only when sample
   rate and bit depth are the same as in this file does the result count. Node 8, ES5 only. */
var duplicates = require('./duplicates.js');

var UPSAMPLED_MAX = 24500;       /* Hz: cut-off up to here in a file of 88.2 kHz and more = from 44.1 or 48 kHz */
var LOSSY_MAX = 19600;           /* Hz: cut-off up to here = from MP3/AAC (LAME: 128 kbps 17 kHz, 256 kbps 19.5 kHz);
                                    CD masters often roll off at 20 to 21.5 kHz, those are left alone */

/* hr from essentia.jsonl -> {b, eb, sr, cut} or null (not checked, error, lossy m4a) */
function fromLine(hr) {
  if (!hr || typeof hr !== 'object' || hr.err || hr.na) return null;
  function n(x) { return typeof x === 'number' && isFinite(x) ? x : 0; }
  return {b: n(hr.b), eb: n(hr.eb), sr: n(hr.sr), cut: n(hr.cut)};
}

/* song (MPD: file, format "96000:24:2"), hr -> {why: 'padded' | 'upsampled' | 'lossy', ...} or null */
function verdict(s, hr) {
  if (!hr) return null;
  var q = duplicates.quality([s]);
  if (q.rank !== 2 || q.bits === 1) return null;                     /* lossless PCM only (not DSD, not lossy) */
  if ((q.rate && hr.sr && q.rate !== hr.sr) || (q.bits && hr.b && q.bits !== hr.b)) return null;   /* another version */
  if (hr.b > 16 && hr.eb > 0 && hr.eb <= 16) return {why: 'padded', bits: hr.b, used: hr.eb, rate: hr.sr};
  if (hr.sr >= 88200 && hr.cut > 0 && hr.cut <= UPSAMPLED_MAX) return {why: 'upsampled', rate: hr.sr, cut: hr.cut};
  if (hr.cut > 0 && hr.cut <= LOSSY_MAX) return {why: 'lossy', rate: hr.sr, cut: hr.cut};
  return null;
}

/* songs of one album, hrOf(song) -> hr ({b, eb, sr, cut}) or null -> {files: [{uri, name, track, disc, seconds, why, bits, used, rate, cut}],
   checked: n, why: {padded: n, upsampled: n, lossy: n}} or null if nothing suspicious */
function album(list, hrOf) {
  var out = [], checked = 0, why = {};
  function num(v) { var m = /^\s*(\d+)/.exec(v || ''); return m ? +m[1] : 0; }
  var discs = {};
  list.forEach(function(s){ discs[num(s.disc)] = 1; });
  var multi = Object.keys(discs).length > 1;
  list.forEach(function(s){
    var hr = hrOf ? hrOf(s) : null;
    if (!hr) return;
    checked++;
    var v = verdict(s, hr);
    if (!v) return;
    why[v.why] = (why[v.why] || 0) + 1;
    var o = {uri: s.file, name: s.title || s.file.replace(/^.*\//, ''), track: num(s.track), disc: multi ? num(s.disc) : 0,
             seconds: Math.round(parseFloat(s.time) || 0), format: duplicates.quality([s]).format};
    for (var k in v) o[k] = v[k];
    out.push(o);
  });
  if (!out.length) return null;
  out.sort(function(a, b){ return a.disc - b.disc || a.track - b.track || (a.uri < b.uri ? -1 : 1); });
  return {bad: out.slice(0, 50), suspect: out.length, checked: checked, why: why};
}

module.exports = {fromLine: fromLine, verdict: verdict, album: album, UPSAMPLED_MAX: UPSAMPLED_MAX, LOSSY_MAX: LOSSY_MAX};
