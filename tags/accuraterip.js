/* CD rips against the AccurateRip database (library check "Real quality": an album suspected to come from MP3/AAC that
   matches is an unchanged copy of a CD). Pure helpers here: disc IDs from the track lengths, the track checksums
   (AccurateRip v1 and v2) from the decoded 16 bit stereo samples, reading the database's answer, comparing.
   The run itself (ffmpeg, HTTP) is in cdcheck.js. Node 8, ES5 only, no packages.

   Track lengths are in CD sectors (588 stereo samples). A rip as separate tracks has no information about a hidden track
   before track 1 or a data track at the end (Enhanced CD): both are taken as absent; such CDs are not found. */

var SECTOR = 588;                /* stereo samples per CD sector */
var LEAD_IN = 150;               /* sectors before track 1 (2 seconds) */
var SKIP = 5 * SECTOR;           /* the first 5 sectors of track 1 and the last 5 of the last track do not count */
var URL_BASE = 'http://www.accuraterip.com/accuraterip/';

function hex8(n) { var s = (n >>> 0).toString(16); return '00000000'.slice(s.length) + s; }
function digitSum(n) { var s = 0; while (n > 0) { s += n % 10; n = Math.floor(n / 10); } return s; }

/* track lengths in sectors -> {tracks, id1, id2, cddb, name, url} */
function discId(lengths) {
  var offsets = [], pos = 0;                         /* LSN: from the start of track 1 */
  lengths.forEach(function(l){ offsets.push(pos); pos += l; });
  var leadout = pos, id1 = 0, id2 = 0, n = 0;
  offsets.forEach(function(o, i){
    id1 = (id1 + o) >>> 0;
    id2 = (id2 + Math.max(o, 1) * (i + 1)) >>> 0;
    n += digitSum(Math.floor((o + LEAD_IN) / 75));   /* FreeDB: from the LBA offsets in seconds */
  });
  id1 = (id1 + leadout) >>> 0;
  id2 = (id2 + leadout * (lengths.length + 1)) >>> 0;
  var t = Math.floor((leadout + LEAD_IN) / 75) - Math.floor((offsets[0] + LEAD_IN) / 75);
  var cddb = (((n % 255) << 24) | (t << 8) | lengths.length) >>> 0;
  var a = hex8(id1), num = String(1000 + lengths.length).slice(1);
  var name = 'dBAR-' + num + '-' + a + '-' + hex8(id2) + '-' + hex8(cddb) + '.bin';
  return {tracks: lengths.length, id1: a, id2: hex8(id2), cddb: hex8(cddb), name: name,
          url: URL_BASE + a.charAt(7) + '/' + a.charAt(6) + '/' + a.charAt(5) + '/' + name};
}

/* checksums of one track, fed with the raw 16 bit little-endian stereo samples as they come (any chunk size).
   track: 1-based number on the disc, total: tracks on the disc. end() -> {v1, v2, frames} (frames: stereo samples) */
function Checksum(track, total) {
  this.first = track === 1; this.last = track === total;
  this.pos = 0;                                       /* multiplier of the next stereo sample (1-based) */
  this.lo = 0; this.hi = 0;
  this.tail = this.last ? new Float64Array(2 * SKIP) : null;   /* last track: ring of the last SKIP products, taken off at the end */
  this.tailN = 0;
  this.rest = null;                                   /* bytes of an incomplete sample from the previous chunk */
}
/* 32 bit sample * multiplier as 64 bit: [lo32, hi32] without losing precision (both factors below 2^32 and 2^26) */
function mul64(x, m) {
  var pl = (x & 0xffff) * m, ph = (x >>> 16) * m;     /* each below 2^42 */
  var low = pl + (ph % 65536) * 65536;                /* below 2^43 */
  var lo = low % 4294967296;
  var hi = Math.floor(ph / 65536) + Math.floor(low / 4294967296);
  return [lo, hi % 4294967296];
}
Checksum.prototype.push = function(buf) {
  if (this.rest) { buf = Buffer.concat([this.rest, buf]); this.rest = null; }
  var n = buf.length - buf.length % 4;
  if (n < buf.length) this.rest = buf.slice(n);
  for (var i = 0; i < n; i += 4) {
    var m = ++this.pos;
    if (this.first && m < SKIP) continue;
    var p = mul64(buf.readUInt32LE(i), m);
    this.lo = (this.lo + p[0]) % 4294967296;
    this.hi = (this.hi + p[1]) % 4294967296;
    if (this.tail) { var r = (this.tailN++ % SKIP) * 2; this.tail[r] = p[0]; this.tail[r + 1] = p[1]; }
  }
};
Checksum.prototype.end = function() {
  var lo = this.lo, hi = this.hi;
  if (this.tail) {
    for (var k = 0; k < Math.min(this.tailN, SKIP); k++) {
      lo = (lo - this.tail[2 * k] + 4294967296) % 4294967296; hi = (hi - this.tail[2 * k + 1] + 4294967296) % 4294967296;
    }
  }
  return {v1: lo >>> 0, v2: (lo + hi) % 4294967296 >>> 0, frames: this.pos};
};

/* the database's .bin file -> [[{conf, crc}] per track] per stored pressing/offset (several answers one after another) */
function parse(buf) {
  var out = [], i = 0;
  while (i + 13 <= buf.length) {
    var n = buf[i], tracks = [];
    i += 13;
    if (!n || i + n * 9 > buf.length) break;
    for (var t = 0; t < n; t++, i += 9) tracks.push({conf: buf[i], crc: buf.readUInt32LE(i + 1)});
    out.push(tracks);
  }
  return out;
}

/* sums [{v1, v2}] of the disc's tracks, answers from parse -> {matched, total, conf (lowest of the matched tracks), tracks: [conf|0]} */
function compare(sums, answers) {
  var per = sums.map(function(s, k){
    var best = 0;
    answers.forEach(function(a){
      var t = a[k];
      if (t && t.conf > 0 && (t.crc === s.v1 || t.crc === s.v2) && t.conf > best) best = t.conf;
    });
    return best;
  });
  var hit = per.filter(function(c){ return c > 0; });
  return {matched: hit.length, total: sums.length, conf: hit.length ? Math.min.apply(null, hit) : 0, tracks: per};
}

module.exports = {discId: discId, Checksum: Checksum, parse: parse, compare: compare, mul64: mul64, SECTOR: SECTOR, SKIP: SKIP};
