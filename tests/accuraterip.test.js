/* Check against CD (tags/accuraterip.js, tags/cdcheck.js): disc IDs, AccurateRip v1/v2 checksums, the database's answer.
   The expected checksums come from the reference loop of the open-source verifier arver (C, run separately on the
   same samples), the disc IDs from arver's Python functions and the FreeDB rule by hand. */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var EventEmitter = require('events');
var ar = require('../tags/accuraterip.js');
var cdcheck = require('../tags/cdcheck.js');
var n = 0, pending = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function ta(name, fn) { pending++; fn(function(){ n++; console.log('ok   ' + name); if (!--pending) console.log(n + ' tests passed'); }); }

/* deterministic "music": a linear congruential generator, one 32 bit stereo sample each */
function pcm(seed, frames) {
  var b = Buffer.alloc(frames * 4), x = seed >>> 0;
  for (var i = 0; i < b.length; i += 4) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b.writeUInt32LE(x, i); }
  return b;
}
function sums(buf, track, total, chunk) {
  var c = new ar.Checksum(track, total);
  for (var i = 0; i < buf.length; i += chunk) c.push(buf.slice(i, i + chunk));
  return c.end();
}
var D1 = pcm(1, 588 * 20), D2 = pcm(2, 588 * 13), D3 = pcm(3, 588 * 25);

t('checksums v1/v2 as the reference: first track skips 5 sectors at the start, last one at the end, any chunk size', function(){
  [4096, 7777, 3].forEach(function(chunk){
    var a = sums(D1, 1, 3, chunk), b = sums(D2, 2, 3, chunk), c = sums(D3, 3, 3, chunk);
    assert.deepStrictEqual([a.v1, a.v2, a.frames], [681607916, 713917534, 588 * 20]);
    assert.deepStrictEqual([b.v1, b.v2], [255314142, 269823685]);
    assert.deepStrictEqual([c.v1, c.v2], [2657952976, 2692377802]);
  });
});

t('64 bit product exact', function(){
  var p = ar.mul64(0xffffffff, 33554431);                        /* (2^32-1) * (2^25-1) */
  assert.deepStrictEqual(p, [4261412865, 33554430]);             /* = 33554430 * 2^32 + 4261412865 */
});

t('disc IDs from the track lengths (AccurateRip id1/id2, FreeDB) and the database path', function(){
  var id = ar.discId([17543, 20012, 15000, 22222, 9999]);
  assert.strictEqual(id.id1, '000413c6');
  assert.strictEqual(id.id2, '0012edc1');
  assert.strictEqual(id.cddb, '37046a05');
  assert.strictEqual(id.url, 'http://www.accuraterip.com/accuraterip/6/c/3/dBAR-005-000413c6-0012edc1-37046a05.bin');
});

/* an answer of the database: header (tracks, id1, id2, cddb), then per track confidence, checksum, checksum of frame 450 */
function answer(id, list) {
  var b = Buffer.alloc(13 + list.length * 9);
  b[0] = list.length; b.writeUInt32LE(parseInt(id.id1, 16), 1); b.writeUInt32LE(parseInt(id.id2, 16), 5); b.writeUInt32LE(parseInt(id.cddb, 16), 9);
  list.forEach(function(x, i){ b[13 + i * 9] = x[0]; b.writeUInt32LE(x[1] >>> 0, 14 + i * 9); });
  return b;
}

t('answer read and compared: v1 or v2, best confidence of several pressings, 0 confidence does not count', function(){
  var id = ar.discId([20, 13, 25]);
  var s = [sums(D1, 1, 3, 4096), sums(D2, 2, 3, 4096), sums(D3, 3, 3, 4096)];
  var buf = Buffer.concat([answer(id, [[5, s[0].v1], [5, 1], [0, s[2].v2]]), answer(id, [[9, s[0].v2], [2, s[1].v2], [3, 7]])]);
  var p = ar.parse(buf);
  assert.strictEqual(p.length, 2);
  var c = ar.compare(s, p);
  assert.deepStrictEqual(c, {matched: 2, total: 3, conf: 2, tracks: [9, 2, 0]});
});

/* fake ffmpeg: the samples of the file named by its last-but-one argument after -i */
function fakeSpawn(files) {
  return function(bin, args){
    var ch = new EventEmitter();
    ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter();
    var f = args[args.indexOf('-i') + 1].replace(/^.*\//, '');
    setImmediate(function(){
      if (bin === 'none') { var e = new Error('x'); e.code = 'ENOENT'; return ch.emit('error', e); }
      var b = files[f];
      for (var i = 0; i < b.length; i += 65536) ch.stdout.emit('data', b.slice(i, i + 65536));
      ch.emit('close', 0);
    });
    return ch;
  };
}

ta('run: decodes the disc, asks the database once, keeps a match for the same tracks only', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-')), file = path.join(dir, 'cdcheck.json');
  var id = ar.discId([20, 13, 25]), asked = [];
  var s = [sums(D1, 1, 3, 4096), sums(D2, 2, 3, 4096), sums(D3, 3, 3, 4096)];
  var cc = new cdcheck.CdCheck({root: '/m', file: file, ffmpeg: 'ffmpeg', spawn: fakeSpawn({'1.flac': D1, '2.flac': D2, '3.flac': D3}),
    get: function(u, cb){ asked.push(u); setImmediate(function(){ cb(null, 200, answer(id, [[12, s[0].v2], [11, s[1].v1], [30, s[2].v2]])); }); }});
  var discs = [['A/1.flac', 'A/2.flac', 'A/3.flac']];
  var st = cc.start('A', discs);
  assert.strictEqual(st.status, 'queued');
  (function wait() {
    var r = cc.state('A', discs);
    if (r.status === 'queued' || r.status === 'running') return setTimeout(wait, 5);
    assert.strictEqual(r.status, 'match');
    assert.strictEqual(r.conf, 11);
    assert.deepStrictEqual([r.matched, r.total], [3, 3]);
    assert.deepStrictEqual(asked, [id.url]);
    assert.strictEqual(cc.state('A', [['A/1.flac', 'A/2.flac']]), null);      /* other tracks: not this result */
    var again = new cdcheck.CdCheck({root: '/m', file: file, ffmpeg: 'ffmpeg', get: function(){}});
    assert.strictEqual(again.state('A', discs).status, 'match');               /* kept in the file */
    done();
  })();
});

ta('run: not found, not cut at CD sectors, no ffmpeg', function(done){
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-'));
  var odd = pcm(4, 588 * 10 + 7);
  var cc = new cdcheck.CdCheck({root: '/m', file: path.join(dir, 'c.json'), ffmpeg: 'ffmpeg', spawn: fakeSpawn({'1.flac': D1, '2.flac': D2, 'x.flac': odd}),
    get: function(u, cb){ setImmediate(function(){ cb(null, 404); }); }});
  cc.start('A', [['A/1.flac', 'A/2.flac']]);
  cc.start('B', [['B/x.flac']]);
  var none = new cdcheck.CdCheck({root: '/m', file: path.join(dir, 'd.json'), ffmpeg: 'none', spawn: fakeSpawn({}), get: function(){}});
  none.start('C', [['C/1.flac']]);
  (function wait() {
    var a = cc.state('A'), b = cc.state('B');
    if (!a || !b || /queued|running/.test(a.status + b.status) || !none.last) return setTimeout(wait, 5);
    assert.strictEqual(a.status, 'notfound');
    assert.strictEqual(b.status, 'notcd');
    assert.deepStrictEqual([none.last.res.status, none.last.res.error], ['error', 'ffmpeg']);
    assert.strictEqual(none.state('C'), null);                                  /* errors are not kept */
    done();
  })();
});

t('ffmpeg found where Homebrew, MacPorts or Debian put it', function(){
  assert.strictEqual(cdcheck.findFfmpeg('/x/ff', function(){ return false; }), '/x/ff');
  assert.strictEqual(cdcheck.findFfmpeg('', function(f){ return f === '/opt/local/bin/ffmpeg'; }), '/opt/local/bin/ffmpeg');
  assert.strictEqual(cdcheck.findFfmpeg('', function(){ return false; }), 'ffmpeg');
});
