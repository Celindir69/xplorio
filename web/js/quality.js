/* Quality display: classifies the track from getState (Hi-Res, Lossless, DSD, Lossy, Radio)
   and returns the tech line. Pure function without page access, so it can be tested with
   tests/quality.test.js.
   Classic script, shared global scope; load order see xplorio.html. */

/* file types (trackType or fileFormat), lowercase */
var Q_LOSSLESS = ['flac', 'wav', 'aiff', 'aif', 'alac', 'ape', 'wv', 'tta', 'tak'];
var Q_DSD      = ['dsf', 'dff', 'dsd'];
var Q_LOSSY    = ['mp3', 'mp2', 'aac', 'ogg', 'oga', 'opus', 'wma'];
var Q_SERVICES = ['tidal', 'qobuz', 'hra'];       /* streaming with quality tiers: classified by rate, bit depth, bitrate */

/* "44.1 kHz" -> 44100, "2.82 MHz" -> 2820000, else 0 */
function qParseRate(s) {
  var m = /([\d.,]+)\s*(khz|mhz|hz)/i.exec(String(s || ''));
  if (!m) return 0;
  var n = parseFloat(m[1].replace(',', '.')), u = m[2].toLowerCase();
  return Math.round(u === 'mhz' ? n * 1e6 : (u === 'khz' ? n * 1e3 : n));
}
function qParseBits(s) { var m = /(\d+)\s*bit/i.exec(String(s || '')); return m ? parseInt(m[1], 10) : 0; }
function qParseKbps(s) { var m = /(\d+)\s*kbps/i.exec(String(s || '')); return m ? parseInt(m[1], 10) : 0; }

/* DSD64 = 2.8224 MHz, DSD128 = 5.6448 MHz, ... */
function qDsdName(hz) {
  var steps = [64, 128, 256, 512, 1024], best = 64, bestDiff = 1e12;
  steps.forEach(function(n){ var d = Math.abs(hz - n * 44100); if (d < bestDiff) { bestDiff = d; best = n; } });
  return 'DSD' + best;
}

/* cfg: { M4A_LOSSLESS: true } – m4a can be ALAC (lossless) or AAC (lossy), getState does not tell.
   If st.fileCodec is set (mp4probe.js), the info from the file applies: {codec:'alac'|'aac', bits}; false = not
   determinable (then M4A_LOSSLESS); undefined = probe still running (then no badge, only the tech line). */
/* 192000 -> "192 kHz", 88200 -> "88.2 kHz" */
function qRateText(hz) { return (Math.round(hz / 100) / 10) + ' kHz'; }
function classifyQuality(st, cfg) {
  cfg = cfg || {};
  st = st || {};
  var type = String(st.fileFormat || st.trackType || '').toLowerCase();
  var service = String(st.service || '').toLowerCase();
  var rate = qParseRate(st.samplerate), bits = qParseBits(st.bitdepth), kbps = qParseKbps(st.bitrate);
  var fmt = (st.fileFormat || (type !== 'webradio' ? st.trackType : '') || '').toString().toUpperCase();
  var kind = '', label = '', tech = [];

  if (type === 'webradio' || service === 'webradio') {
    kind = 'radio'; label = 'Radio';
    if (kbps) tech.push(kbps + ' kbps');
    return { kind: kind, label: label, tech: tech, info: {kbps: kbps} };
  }

  var lossless = null;                      /* true, false or null = unknown */
  var unsure = false;                       /* m4a without probe result: bit depth not from the file */
  if (Q_DSD.indexOf(type) > -1 || rate >= 2.8e6) { kind = 'dsd'; label = qDsdName(rate || 2822400); }
  else if (Q_LOSSLESS.indexOf(type) > -1) lossless = true;
  else if (Q_LOSSY.indexOf(type) > -1 || service === 'spotify' || service === 'spop') lossless = false;
  else if (type === 'm4a' || type === 'mp4') {
    var fc = st.fileCodec;
    unsure = !(fc && fc.codec === 'alac');  /* without the probe's ALAC result MPD's bit depth says nothing (AAC decodes to 32 bit float) */
    if (fc && fc.codec === 'alac') { lossless = true; if (fc.bits) bits = fc.bits; }
    else if (fc && fc.codec === 'aac') { lossless = false; fmt = 'AAC'; }
    else if (fc === undefined && st.hasOwnProperty('fileCodec')) lossless = null;       /* probe still running */
    else lossless = (cfg.M4A_LOSSLESS === false) ? null : true;
  }
  else if (Q_SERVICES.indexOf(service) > -1 || Q_SERVICES.indexOf(type) > -1) {
    lossless = (kbps && kbps < 400) ? false : true;     /* e.g. AAC 96/320 kbps = lossy */
  }

  if (!kind && lossless === true && st.fileMqa) { kind = 'mqa'; label = 'MQA'; }   /* FLAC with MQA tags (poll.js mqaFetch) */
  /* CD with HDCD codes (tag service /hdcd, poll.js hdcdAttach; st.fileHdcd {r, dec}): only in CD format */
  if (!kind && lossless === true && st.fileHdcd && (!rate || rate === 44100) && (!bits || bits === 16)) { kind = 'hdcd'; label = 'HDCD'; }
  if (!kind) {
    if (lossless === true)  { kind = ((bits > 16 && !unsure) || rate > 48000) ? 'hires' : 'lossless'; label = (kind === 'hires') ? 'Hi-Res' : 'Lossless'; }
    else if (lossless === false) { kind = 'lossy'; label = 'Lossy'; }
  }

  /* tech line: channels first (2.0, 5.1 …), no bit depth for lossy tracks (MPD reports the decoder depth there, e.g. 24 bit for MP3) */
  var chText = qChannels(st.channels);
  if (chText) tech.push(chText);
  if (st.samplerate) tech.push(st.samplerate);
  if (bits && kind !== 'lossy' && kind !== 'dsd' && bits !== qParseBits(st.bitdepth)) tech.push(bits + ' bit');
  else if (st.bitdepth && kind !== 'lossy' && !(unsure && bits > 16)) tech.push(st.bitdepth);
  if (fmt) tech.push(fmt);
  /* lossy: bitrate from the file (st.fileKbps, poll.js bitrateAttach: average, VBR marked), else what the player reports */
  /* the same, one value each (quality panel, qualityinfo.js) */
  var info = {ch: parseInt(st.channels, 10) || 0, rate: rate, rateText: st.samplerate || '', codec: fmt,
              bits: kind === 'lossy' || kind === 'dsd' || (unsure && bits > 16) ? 0 : bits};
  if (kind === 'lossy') {
    var fk = st.fileKbps;
    if (fk && fk.kbps) { tech.push((fk.vbr ? 'VBR ' : '') + fk.kbps + ' kbps'); info.kbps = fk.kbps; info.vbr = !!fk.vbr; }
    else if (kbps) { tech.push(kbps + ' kbps'); info.kbps = kbps; }
  }
  if (kind === 'hdcd') {
    info.hdcd = {r: st.fileHdcd.r || 1, dec: !!st.fileHdcd.dec};
    if (info.hdcd.dec) tech.push('HDCD 20 bit');           /* MPD decodes it (Mac): what reaches the DAC */
  }
  if (kind === 'mqa' && st.fileMqa.orig) { tech.push('Original ' + qRateText(st.fileMqa.orig)); info.orig = st.fileMqa.orig; }
  return { kind: kind, label: label, tech: tech, info: info };
}

/* channel count -> layout as files carry it without a channel mask (FLAC, WAV): 1 Mono, 2 2.0, 3 3.0, 4 4.0, 5 5.0,
   6 5.1, 7 6.1, 8 7.1; '' when unknown */
function qChannels(n) {
  n = parseInt(n, 10);
  if (!(n > 0)) return '';
  return {1: 'Mono', 2: '2.0', 3: '3.0', 4: '4.0', 5: '5.0', 6: '5.1', 7: '6.1', 8: '7.1'}[n] || n + 'ch';
}

/* Album of the own collection in a lossy format? uris: the addresses of its local tracks.
   -> {fmt: 'MP3', probe: ''} if every file is lossy by its extension; m4a/mp4 among them: {fmt: 'AAC', probe: <uri of the
   first one>}, lossy only if the probe (mp4probe.js) finds AAC there; null = not lossy (or a lossless/unknown file among them) */
function qAlbumLossy(uris) {
  if (!uris || !uris.length) return null;
  var fmt = '', probe = '';
  for (var i = 0; i < uris.length; i++) {
    var m = /\.([a-z0-9]+)$/i.exec(String(uris[i] || '')), ext = m ? m[1].toLowerCase() : '';
    if (Q_LOSSY.indexOf(ext) > -1) { if (!fmt) fmt = ext.toUpperCase(); }
    else if (ext === 'm4a' || ext === 'mp4' || ext === 'm4b') { if (!probe) probe = uris[i]; }
    else return null;
  }
  return { fmt: fmt || 'AAC', probe: probe };
}

/* ReplayGain in the tech line: -6.53 -> "−6.5 dB", 1.2 -> "+1.2 dB", 0 -> "0.0 dB" */
function qGainText(db) {
  var v = Math.round(db * 10) / 10;
  return (v > 0 ? '+' : v < 0 ? '\u2212' : '') + Math.abs(v).toFixed(1) + ' dB';
}
