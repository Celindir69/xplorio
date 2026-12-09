/* Library check "Real quality": lossless files whose quality is only on the label, from the audio analysis on the Mac
   (tools/essentia/analyse.py, field "hr" of essentia.jsonl):
   - padded: 24 bit, but only 16 of them in use (exact: the lowest 8 bits are zero in every sample)
   - upsampled: 88.2 kHz and more, but the music stops behind a filter at CD or 48 kHz height (estimate)
   - lossy: the music stops behind a filter at 19.6 kHz or below, as MP3 and AAC encoders cut it (estimate)
   - transcoded (MP3, AAC, Ogg files): high bitrate, but the music stops where a weak encode cuts it (e.g. 320 kbps that ends
     at 16 kHz like a 128 kbps MP3): probably re-encoded from a weaker file (estimate)
   The analysis matches tracks by artist and title, so it may have heard another version of the track: only when sample
   rate and bit depth are the same as in this file does the result count. Node 8, ES5 only. */
var duplicates = require('./duplicates.js');

var CD_RATE = 44100;           /* Hz: lossless below this = less than a CD (lowRate) */
var UPSAMPLED_MAX = 24500;       /* Hz: cut-off up to here in a file of 88.2 kHz and more = from 44.1 or 48 kHz */
var LOSSY_MAX = 19600;           /* Hz: cut-off up to here = from MP3/AAC (LAME: 128 kbps 17 kHz, 256 kbps 19.5 kHz);
                                    CD masters often roll off at 20 to 21.5 kHz, those are left alone */
/* lossy files: [from kbps, cut-off up to Hz] = sounds like a weaker encode. Measured (LAME, pink noise): 128 kbps 16.25 kHz,
   192 kbps 18.25 kHz, 320 kbps 19.75 kHz; a 128 kbps MP3 re-encoded at 320 kbps (or as AAC 256) keeps 16.25 kHz */
var TRANSCODED = [[224, 17000], [192, 16500]];
/* LAME writes its lowpass into the file: the music stops about 0.75 kHz below it (measured: 20.5 kHz -> 19.75, 17 kHz ->
   16.25). Stopping this far or more below it, the source had less: re-encoded (almost certain, at any bitrate) */
var LP_GAP = 2500;
/* lp: the encoder's own lowpass (Hz, "en" of the analysis), 0 = unknown; at or above half the rate = none */
function transcoded(kbps, cut, lp, sr) {
  if (!(cut > 0)) return false;
  if (lp > 0 && (!sr || lp < sr / 2)) return cut < lp - LP_GAP;
  if (!(kbps > 0)) return false;
  for (var i = 0; i < TRANSCODED.length; i++) if (kbps >= TRANSCODED[i][0]) return cut <= TRANSCODED[i][1];
  return false;
}

/* hr from essentia.jsonl -> {b, eb, sr, cut}, lossy file {lossy: true, sr, kbps, cut}, or null (not checked, error,
   lossy m4a of an older analysis) */
function fromLine(hr, en) {
  if (!hr || typeof hr !== 'object' || hr.err || hr.na) return null;
  function n(x) { return typeof x === 'number' && isFinite(x) ? x : 0; }
  var r = hr.lossy ? {lossy: true, sr: n(hr.sr), kbps: n(hr.kbps), cut: n(hr.cut)} : {b: n(hr.b), eb: n(hr.eb), sr: n(hr.sr), cut: n(hr.cut)};
  if (en && typeof en === 'object' && !en.err) {             /* encoder from the file's header (analyse.py encoder_check) */
    if (en.n) r.enc = String(en.n).slice(0, 60);
    if (en.s) r.encs = String(en.s).slice(0, 60);
    if (n(en.lp)) r.lp = n(en.lp);
  }
  return r;
}
/* MP3, AAC, Ogg (or m4a not known to be ALAC)? (duplicates.quality rank 1 or 1.5) */
function lossyFile(q) { return q.rank === 1 || q.rank === 1.5; }

/* song (MPD: file, format "96000:24:2"), hr -> {why: 'padded' | 'upsampled' | 'lossy', ...} or null */
function verdict(s, hr) {
  if (!hr) return null;
  var q = duplicates.quality([s]);
  if (hr.lossy) {                                                    /* the analysis heard a lossy file */
    if (!lossyFile(q) || (q.rate && hr.sr && q.rate !== hr.sr)) return null;
    if (!transcoded(hr.kbps, hr.cut, hr.lp, hr.sr)) return null;
    var t = {why: 'transcoded', kbps: hr.kbps, cut: hr.cut, rate: hr.sr};
    if (hr.lp && hr.lp < hr.sr / 2) t.lp = hr.lp;
    return t;
  }
  if (q.rank !== 2 || q.bits === 1) return null;                     /* lossless PCM only (not DSD, not lossy) */
  if ((q.rate && hr.sr && q.rate !== hr.sr) || (q.bits && hr.b && q.bits !== hr.b)) return null;   /* another version */
  if (hr.b > 16 && hr.eb > 0 && hr.eb <= 16) return {why: 'padded', bits: hr.b, used: hr.eb, rate: hr.sr};
  if (hr.sr >= 88200 && hr.cut > 0 && hr.cut <= UPSAMPLED_MAX) return {why: 'upsampled', rate: hr.sr, cut: hr.cut};
  if (hr.cut > 0 && hr.cut <= LOSSY_MAX) return {why: 'lossy', rate: hr.sr, cut: hr.cut};
  return null;
}

/* the playing track (player view, tap on the quality badge): song {file, format: MPD's "96000:24:2"}, raw hr from
   essentia.jsonl (essentia.js hrFor) -> {sr, b, eb, cut, padded, upsampled, lossy} with the same limits as the library check,
   for MP3/AAC/Ogg {lossyFile: true, sr, kbps, cut, transcoded, lp}; enc, encs: encoder name and settings if known;
   {err: 1} if the analysis could not read the file; null = not analysed, another version, or not lossless PCM */
function now(s, raw) {
  if (!raw || raw.na) return null;
  var q = duplicates.quality([s]);
  function withEnc(o, h) { if (h.enc) o.enc = h.enc; if (h.encs) o.encs = h.encs; return o; }
  if (raw.lossy && !raw.err) {
    var l = fromLine(raw);
    if (!l.lp && raw.lp > 0) l.lp = raw.lp;                   /* raw as essentia.js hrFor gives it: encoder already in */
    if (!lossyFile(q) || (q.rate && l.sr && q.rate !== l.sr)) return null;
    var o = {lossyFile: true, sr: l.sr, kbps: l.kbps, cut: l.cut, transcoded: transcoded(l.kbps, l.cut, l.lp, l.sr)};
    if (l.lp && l.lp < l.sr / 2) o.lp = l.lp;                 /* LAME's own filter: the cut is judged against it */
    return withEnc(o, raw);
  }
  if (raw.err) return lossyFile(q) || (q.rank === 2 && q.bits !== 1) ? {err: 1} : null;
  if (q.rank !== 2 || q.bits === 1) return null;
  var hr = fromLine(raw);
  if (!hr || !hr.sr) return null;
  if ((q.rate && q.rate !== hr.sr) || (q.bits && hr.b && q.bits !== hr.b)) return null;    /* another version */
  return withEnc({sr: hr.sr, b: hr.b, eb: hr.eb, cut: hr.cut,
          padded: hr.b > 16 && hr.eb > 0 && hr.eb <= 16,
          upsampled: hr.sr >= 88200 && hr.cut > 0 && hr.cut <= UPSAMPLED_MAX,
          lossy: hr.cut > 0 && hr.cut <= LOSSY_MAX}, raw);
}

/* the playing track from MPD's currentsong as libcheck.mpdCommand gives it (field names in lower case: file, artist, title,
   format), st its status (audio = the decoder's format, if currentsong has no format); store: essentia.Store
   -> now(…) for the quality panel */
function forSong(store, song, st) {
  var s = {file: song.file || '', format: song.format || (st && st.audio) || ''};
  return now(s, store.hrFor(song.artist, song.title, s.format, s.file));
}
/* why forSong gives null: essentia.Store hrWhy */
function whyForSong(store, song) { return store.hrWhy(song.artist, song.title); }

/* lossless PCM below CD rate (e.g. 16 or 22.05 kHz), from MPD's format, exact without any analysis: the file holds music
   up to half its rate only. A CD rip has 44.1 kHz -> {why: 'lowrate', rate} or null */
function lowRate(s) {
  var q = duplicates.quality([s]);
  return q.rank === 2 && q.bits !== 1 && q.rate > 0 && q.rate < CD_RATE ? {why: 'lowrate', rate: q.rate} : null;
}

/* songs of one album, hrOf(song) -> hr ({b, eb, sr, cut}) or null -> {files: [{uri, name, track, disc, seconds, why, bits, used, rate, cut}],
   checked: n, why: {padded: n, upsampled: n, lossy: n, lowrate: n}} or null if nothing suspicious */
function album(list, hrOf) {
  var out = [], checked = 0, why = {};
  function num(v) { var m = /^\s*(\d+)/.exec(v || ''); return m ? +m[1] : 0; }
  var discs = {};
  list.forEach(function(s){ discs[num(s.disc)] = 1; });
  var multi = Object.keys(discs).length > 1;
  list.forEach(function(s){
    var v = lowRate(s), hr = v ? null : hrOf ? hrOf(s) : null;
    if (!v && !hr) return;
    checked++;
    if (!v) v = verdict(s, hr);
    if (!v) return;
    why[v.why] = (why[v.why] || 0) + 1;
    var o = {uri: s.file, name: s.title || s.file.replace(/^.*\//, ''), track: num(s.track), disc: multi ? num(s.disc) : 0,
             seconds: Math.round(parseFloat(s.time) || 0), format: duplicates.quality([s]).format};
    for (var k in v) o[k] = v[k];
    out.push(o);
  });
  if (!out.length) return null;
  out.sort(function(a, b){ return a.disc - b.disc || a.track - b.track || (a.uri < b.uri ? -1 : 1); });
  var res = {bad: out.slice(0, 50), suspect: out.length, checked: checked, why: why};
  if (why.lossy) { var cd = cdDiscs(list); if (cd.discs) res.cd = cd.discs; else res.cdWhy = cd.why; }
  return res;
}

/* can the album be looked up as CD rips (AccurateRip, cdcheck.js)? Every file lossless 44.1 kHz/16 bit stereo, per disc the
   tracks 1..n without gaps or doubles -> {discs: [[uri in track order] per disc]} or {why: 'format' | 'tracks'} */
function cdDiscs(list) {
  function num(v) { var m = /^\s*(\d+)/.exec(v || ''); return m ? +m[1] : 0; }
  if (!list.length || list.some(function(s){ var q = duplicates.quality([s]); return q.rank !== 2 || q.bits === 1 || s.format !== '44100:16:2'; })) return {why: 'format'};
  var by = {};
  list.forEach(function(s){ var d = num(s.disc) || 1; (by[d] = by[d] || []).push(s); });
  var discs = [];
  for (var d in by) {
    var t = by[d].slice().sort(function(a, b){ return num(a.track) - num(b.track); });
    if (t.length > 99 || t.some(function(s, i){ return num(s.track) !== i + 1; })) return {why: 'tracks'};
    discs.push({d: +d, files: t.map(function(s){ return s.file; })});
  }
  discs.sort(function(a, b){ return a.d - b.d; });
  return {discs: discs.map(function(x){ return x.files; })};
}

module.exports = {lowRate: lowRate, LP_GAP: LP_GAP, transcoded: transcoded, TRANSCODED: TRANSCODED, cdDiscs: cdDiscs, fromLine: fromLine, verdict: verdict, now: now, forSong: forSong, whyForSong: whyForSong, album: album, UPSAMPLED_MAX: UPSAMPLED_MAX, LOSSY_MAX: LOSSY_MAX};
