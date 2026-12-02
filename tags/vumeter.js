/* VU meter (web/js/vumeter.js): MPD's "fifo" output (the plugin hands it to Volumio, which adds it to mpd.conf, or added by hand) carries the
   same music as the amplifier output as raw PCM. The tag service reads it while someone looks at the meters and sends
   level and peak per channel 40 times a second (GET /vu, Server-Sent Events), with ?spec=1 also the spectrum. Pure helpers here, the service is in
   tag-service.js. Node 8, ES5 only. */

var WINDOW_MS = 25;

/* the meter's fifo output: type fifo (MPD's "outputs" reports the plugin in newer versions, else mpd.conf) and "vu" in
   its name, so another fifo (e.g. Snapcast's multiroom feed) is never read and robbed of its data
   -> {id, enabled, name, path, format} or null */
function find(outs, conf) {
  var byName = {};
  conf.forEach(function(c){ byName[c.name] = c; });
  for (var i = 0; i < outs.length; i++) {
    var o = outs[i], c = byName[o.name] || {};
    var type = o.plugin || c.type;
    if (type === 'fifo' && /vu/i.test(o.name)) return {id: o.id, enabled: o.enabled, name: o.name, path: c.path || '', format: c.format || ''};
    /* Windows has no fifo: an httpd output with the "wave" encoder on 127.0.0.1 carries the same PCM, read over HTTP */
    if (type === 'httpd' && /vu/i.test(o.name) && /^wave$/i.test(c.encoder || '')) return {id: o.id, enabled: o.enabled, name: o.name, path: '', http: c.port || 0, format: c.format || ''};
  }
  return null;
}

/* "44100:16:2" -> {rate, bits, channels, bytes (per sample)} or null. Without a fixed format MPD passes each track's own
   (e.g. DSD), which the meter cannot read, so the format is required */
function parseFormat(s) {
  var m = /^\s*(\d+):(16|24|32):([12])\s*$/.exec(String(s || ''));
  if (!m) return null;
  var bits = +m[2];
  return {rate: +m[1], bits: bits, channels: +m[3], bytes: bits === 16 ? 2 : 4};   /* MPD writes 24 bit in 32 bit words */
}

/* the PCM inside MPD's WAV stream (httpd output, encoder "wave"): the header ends after "data" and its length.
   -> {skip: bytes to drop} once found, null while the header is still incomplete (at most 4 KB are looked at) */
function wavData(buf) {
  var i = buf.indexOf('data');
  if (i >= 0 && buf.length >= i + 8) return {skip: i + 8};
  return buf.length > 4096 ? {skip: 0} : null;
}

function db(x) { return x > 0 ? Math.round(200 * Math.log(x) / Math.LN10) / 10 : -99; }   /* 20·log10, 0.1 dB steps */

/* analyzer(fmt) -> {push(buf) -> [[rmsL, peakL, rmsR, peakR], ...]} in dBFS per 25 ms window; a frame split across two
   chunks is carried over. Mono: the same values for both sides.
   RMS as studio meters and the "0 VU = -18 dBFS" alignment count it (AES17): a sine reads the same as its peak, so a
   full-scale sine is 0 dBFS RMS, not -3. Without this the needles stood 3 dB too low for the chosen reference */
function analyzer(fmt) {
  var frame = fmt.bytes * fmt.channels, per = Math.max(1, Math.round(fmt.rate * WINDOW_MS / 1000));
  var full = fmt.bits === 16 ? 32768 : 2147483648;
  var rest = null, n = 0, sum = [0, 0], peak = [0, 0];
  var sp = spectrum(fmt.rate), mono = 0, mk = 0;
  function sample(b, o) {
    return fmt.bytes === 2 ? b.readInt16LE(o) : b.readInt32LE(o) * (fmt.bits === 24 ? 256 : 1);   /* 24 bit: low 3 bytes, sign-extended by MPD */
  }
  var an = {spectrum: false, push: function(buf){
    if (rest && rest.length) buf = Buffer.concat([rest, buf]);
    var out = [], end = buf.length - buf.length % frame, spec = an.spectrum;
    for (var o = 0; o < end; o += frame) {
      var m = 0;
      for (var ch = 0; ch < 2; ch++) {
        var v = ch < fmt.channels ? sample(buf, o + ch * fmt.bytes) / full : (fmt.channels === 1 ? sample(buf, o) / full : 0);
        m += ch < fmt.channels ? v : 0;
        sum[ch] += v * v;
        if (v < 0) v = -v;
        if (v > peak[ch]) peak[ch] = v;
      }
      if (spec) {                                        /* both channels as one, high rates averaged down to about 48 kHz */
        mono += m / fmt.channels;
        if (++mk >= sp.step) { sp.add(mono / mk); mono = 0; mk = 0; }
      }
      if (++n >= per) {
        var w = [db(Math.sqrt(2 * sum[0] / n)), db(peak[0]), db(Math.sqrt(2 * sum[1] / n)), db(peak[1])];   /* × 2 = +3.01 dB, AES17 */
        out.push(spec ? w.concat(sp.bands()) : w);
        n = 0; sum = [0, 0]; peak = [0, 0];
      }
    }
    rest = end < buf.length ? buf.slice(end) : null;
    return out;
  }};
  return an;
}

/* ---------- Spectrum (web/js/vumeter.js, style "spectrum") ----------
   The last SPEC_N samples (mono, about 48 kHz) through a Hann window and an FFT, the power summed into SPEC_BANDS bands
   spaced evenly on a log scale from SPEC_LO to SPEC_HI Hz, in dB (a full-scale sine in a band: about 0 dB). A band narrower
   than one FFT bin (the lowest ones) takes the bin at its middle */
var SPEC_N = 4096, SPEC_BANDS = 32, SPEC_LO = 40, SPEC_HI = 16000;
var specTables = {};
function specTable(n) {
  if (specTables[n]) return specTables[n];
  var bits = Math.round(Math.log(n) / Math.LN2), rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), hann = new Float64Array(n);
  for (var i = 0; i < n; i++) {
    var r = 0;
    for (var b = 0; b < bits; b++) r = r << 1 | (i >> b & 1);
    rev[i] = r;
    hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
  }
  for (var k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = -Math.sin(2 * Math.PI * k / n); }
  return (specTables[n] = {rev: rev, cos: cos, sin: sin, hann: hann});
}
/* in place, radix 2 */
function fft(re, im, tb) {
  var n = re.length, i, j, t;
  for (i = 0; i < n; i++) { j = tb.rev[i]; if (j > i) { t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (var size = 2; size <= n; size <<= 1) {
    var half = size >> 1, stride = n / size;
    for (i = 0; i < n; i += size) {
      for (j = 0; j < half; j++) {
        var c = tb.cos[j * stride], s = tb.sin[j * stride], a = i + j, b = a + half;
        var xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}
/* spectrum(rate) -> {step (samples averaged into one), add(sample), bands() -> [dB, ...]} */
function spectrum(rate) {
  var step = Math.max(1, Math.floor(rate / 40000)), sr = rate / step, n = SPEC_N, tb = specTable(n);
  var ring = new Float64Array(n), at = 0, re = new Float64Array(n), im = new Float64Array(n), df = sr / n;
  var edges = [];
  for (var i = 0; i <= SPEC_BANDS; i++) edges.push(SPEC_LO * Math.pow(SPEC_HI / SPEC_LO, i / SPEC_BANDS));
  var bins = [];
  for (i = 0; i < SPEC_BANDS; i++) {
    var a = Math.ceil(edges[i] / df), b = Math.min(n / 2 - 1, Math.floor(edges[i + 1] / df) - (edges[i + 1] % df === 0 ? 1 : 0));
    if (b < a) a = b = Math.min(n / 2 - 1, Math.round(Math.sqrt(edges[i] * edges[i + 1]) / df));
    bins.push([a, b]);
  }
  return {step: step, add: function(v){ ring[at] = v; at = (at + 1) % n; }, bands: function(){
    for (var k = 0; k < n; k++) { re[k] = ring[(at + k) % n] * tb.hann[k]; im[k] = 0; }
    fft(re, im, tb);
    var norm = 16 / (n * n);                             /* Hann: a sine of amplitude A reads 4 |X| / N = A at its bin */
    return bins.map(function(r){
      var p = 0;
      for (var k = r[0]; k <= r[1]; k++) p += (re[k] * re[k] + im[k] * im[k]) * norm;
      return p > 1e-10 ? Math.max(-99, Math.round(10 * Math.log(p) / Math.LN10)) : -99;
    });
  }};
}

/* MPD writes in chunks ahead of time; the windows go out one per tick, evenly. The tick is never exactly 25 ms and MPD
   sends a little in bursts, so without care the queue would fill up and the meter would lag behind for good (up to
   max windows). So while more than keep windows wait, two go out as one (the louder of each value): the queue drains
   at double speed and no peak is lost. A queue that grows too long anyway (the browser was busy, MPD sent a large
   block) is shortened from the front */
function pacer(max, keep) {
  var q = [];
  if (keep == null) keep = 2;
  return {
    add: function(list){ for (var i = 0; i < list.length; i++) q.push(list[i]); if (q.length > max) q.splice(0, q.length - max); },
    next: function(){
      if (!q.length) return null;
      var w = q.shift();
      if (q.length > keep) { var x = q.shift(); w = w.map(function(v, i){ return x[i] == null ? v : Math.max(v, x[i]); }); }
      return w;
    },
    size: function(){ return q.length; },
    clear: function(){ q = []; }
  };
}

module.exports = {wavData: wavData, WINDOW_MS: WINDOW_MS, find: find, parseFormat: parseFormat, analyzer: analyzer, pacer: pacer, db: db,
  spectrum: spectrum, SPEC_BANDS: SPEC_BANDS, SPEC_LO: SPEC_LO, SPEC_HI: SPEC_HI};
