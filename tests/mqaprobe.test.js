/* MQA in the library: FLAC tags read on the player (tags/mqaprobe.js), passed on to versions and album lists and shown
   as the MQA badge (browse.js versionQuality) */
var assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
var mqa = require('../tags/mqaprobe.js'), duplicates = require('../tags/duplicates.js'), albums = require('../tags/albums.js');
var versions = require('../tags/versions.js'), n = 0, pending = 0;
function t(name, fn) { fn(); n++; console.log('ok   ' + name); }
function ta(name, fn) { pending++; fn(function(){ n++; pending--; console.log('ok   ' + name); }); }

function block(type, body, last) {
  var h = Buffer.alloc(4);
  h[0] = type | (last ? 0x80 : 0); h.writeUIntBE(body.length, 1, 3);
  return Buffer.concat([h, body]);
}
function vorbis(list) {
  var parts = [], vendor = Buffer.from('reference libFLAC 1.3.2', 'utf8'), l = Buffer.alloc(4);
  l.writeUInt32LE(vendor.length, 0); parts.push(l, vendor);
  var c = Buffer.alloc(4); c.writeUInt32LE(list.length, 0); parts.push(c);
  list.forEach(function(s){ var b = Buffer.from(s, 'utf8'), x = Buffer.alloc(4); x.writeUInt32LE(b.length, 0); parts.push(x, b); });
  return Buffer.concat(parts);
}
function flac(tags, id3) {
  var parts = [];
  if (id3) { var h = Buffer.alloc(10 + 20); h.write('ID3', 0, 'latin1'); h[3] = 4; h[9] = 20; parts.push(h); }
  parts.push(Buffer.from('fLaC', 'latin1'), block(0, Buffer.alloc(34)), block(6, Buffer.alloc(20000)),      /* stream info, picture */
             block(4, vorbis(tags), true), Buffer.alloc(64));
  return Buffer.concat(parts);
}

t('tag rule as in tags.py: MQAENCODER or ENCODER with MQA; original rate', function(){
  assert.deepStrictEqual(mqa.mqaOf({mqaencoder: 'MQAEncode v1.1', originalsamplerate: '192000'}), {orig: 192000});
  assert.deepStrictEqual(mqa.mqaOf({encoder: 'MQAEncode v1.1, 2.4.0', mqaoriginalsamplerate: '96000.0'}), {orig: 96000});
  assert.deepStrictEqual(mqa.mqaOf({mqaencoder: 'x'}), {orig: null});
  assert.strictEqual(mqa.mqaOf({encoder: 'reference libFLAC'}), null);
  assert.strictEqual(mqa.mqaOf({}), null);
});

t('Vorbis comment: keys in lower case, first value counts', function(){
  assert.deepStrictEqual(mqa.comments(vorbis(['ARTIST=A', 'artist=B', 'MQAEncoder=x', 'junk'])), {artist: 'A', mqaencoder: 'x'});
  assert.deepStrictEqual(mqa.comments(Buffer.alloc(2)), {});
});

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mqa-'));
fs.writeFileSync(path.join(dir, 'mqa.flac'), flac(['TITLE=x', 'MQAENCODER=MQAEncode v1.1', 'ORIGINALSAMPLERATE=192000']));
fs.writeFileSync(path.join(dir, 'id3.flac'), flac(['ENCODER=MQAEncode v1.1'], true));
fs.writeFileSync(path.join(dir, 'plain.flac'), flac(['TITLE=x']));
fs.writeFileSync(path.join(dir, 'other.flac'), Buffer.from('not a flac file at all'));

ta('file: past the picture to the comment, with ID3 in front; plain FLAC and junk null', function(done){
  mqa.probe(path.join(dir, 'mqa.flac'), function(a){
    assert.deepStrictEqual(a, {orig: 192000});
    mqa.probe(path.join(dir, 'id3.flac'), function(b){
      assert.deepStrictEqual(b, {orig: null});
      mqa.probe(path.join(dir, 'plain.flac'), function(c){
        assert.strictEqual(c, null);
        mqa.probe(path.join(dir, 'other.flac'), function(d){
          assert.strictEqual(d, null);
          mqa.probe(path.join(dir, 'missing.flac'), function(e){ assert.strictEqual(e, null); done(); });
        });
      });
    });
  });
});

function song(file, lm, fmt) { return {file: file, 'last-modified': lm || '2026-01-01T00:00:00Z', format: fmt || '44100:24:2', album: 'Kind of Blue', albumartist: 'Miles Davis', artist: 'Miles Davis', time: '300'}; }

ta('songs: one file per folder, MQA for its FLAC songs; unchanged folders from the cache', function(done){
  var songs = [song('A/MQA/01.flac'), song('A/MQA/02.flac'), song('A/CD/01.flac', '', '44100:16:2'), song('A/MP3/01.mp3', '', '44100:24:2')];
  var asked = [];
  function fake(f, cb) { asked.push(f); setImmediate(function(){ cb(/MQA/.test(f) ? {orig: 192000} : null); }); }
  mqa.fixMqa(songs, '/m', null, function(cache){
    assert.deepStrictEqual(asked, ['/m/A/MQA/01.flac', '/m/A/CD/01.flac']);
    assert.deepStrictEqual(songs[1].mqa, {orig: 192000});
    assert.strictEqual(songs[2].mqa, undefined);
    assert.deepStrictEqual(cache['A/MQA'], ['A/MQA/01.flac', '2026-01-01T00:00:00Z', 192000]);
    assert.strictEqual(cache['A/CD'][2], -1);
    var again = [song('A/MQA/01.flac'), song('A/CD/01.flac', '2026-02-01T00:00:00Z')];
    asked = [];
    mqa.fixMqa(again, '/m', cache, function(c2){
      assert.deepStrictEqual(asked, ['/m/A/CD/01.flac']);          /* changed file: read again */
      assert.deepStrictEqual(again[0].mqa, {orig: 192000});
      assert.strictEqual(Object.keys(c2).length, 2);
      done();
    }, fake);
  }, fake);
});

t('quality, versions, album list and record page carry mqa; format names it', function(){
  var songs = [song('A/MQA/01.flac'), song('A/MQA/02.flac'), song('A/CD/01.flac', '', '44100:16:2'), song('A/CD/02.flac', '', '44100:16:2')];
  songs[0].mqa = songs[1].mqa = {orig: 192000};
  var q = duplicates.quality(songs.slice(0, 2));
  assert.strictEqual(q.mqa, 192000);
  assert.strictEqual(q.format, 'FLAC 24/44.1 MQA');
  assert.strictEqual(duplicates.quality(songs.slice(2)).mqa, undefined);
  var unknown = [song('x/01.flac')]; unknown[0].mqa = {orig: null};
  assert.strictEqual(duplicates.quality(unknown).mqa, true);
  var half = [song('x/01.flac'), song('x/02.flac'), song('x/03.flac')]; half[0].mqa = {orig: 96000};
  assert.strictEqual(duplicates.quality(half).mqa, undefined);       /* most files without MQA tags: not an MQA release */
  var g = versions.build(songs, function(a){ return a.toLowerCase(); });
  assert.strictEqual(g.length, 1);
  var mq = g[0].v.filter(function(v){ return v.dir === 'A/MQA'; })[0], cd = g[0].v.filter(function(v){ return v.dir === 'A/CD'; })[0];
  assert.strictEqual(mq.mqa, 192000);
  assert.strictEqual(cd.hasOwnProperty('mqa'), false);
  assert.strictEqual(versions.answer(g[0]).versions.filter(function(v){ return v.dir === 'A/MQA'; })[0].mqa, 192000);
  assert.strictEqual(albums.fileInfo(songs.slice(0, 2), 2, 600).mqa, 192000);
  assert.strictEqual(albums.fileInfo(songs.slice(2), 2, 600).hasOwnProperty('mqa'), false);
});

t('badge in versions and album lists: MQA with the original rate', function(){
  var ctx = {window: {APP_CONFIG: {}}};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'quality.js'), 'utf8'), ctx);
  var src = fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'browse.js'), 'utf8');
  vm.runInContext(/function versionQuality\(v\) \{[\s\S]*?\n\}/.exec(src)[0], ctx);
  var q = ctx.versionQuality({ext: 'flac', bits: 24, rate: 44100, mqa: 192000});
  assert.strictEqual(q.kind, 'mqa'); assert.strictEqual(q.label, 'MQA');
  assert.deepStrictEqual(Array.prototype.slice.call(q.tech), ['44.1 kHz', '24 bit', 'FLAC', 'Original 192 kHz']);
  var u = ctx.versionQuality({ext: 'flac', bits: 24, rate: 48000, mqa: true});
  assert.strictEqual(u.label, 'MQA'); assert.deepStrictEqual(Array.prototype.slice.call(u.tech), ['48 kHz', '24 bit', 'FLAC']);
  assert.strictEqual(ctx.versionQuality({ext: 'flac', bits: 24, rate: 96000}).label, 'Hi-Res');
});

process.on('exit', function(code){
  try { fs.readdirSync(dir).forEach(function(f){ fs.unlinkSync(path.join(dir, f)); }); fs.rmdirSync(dir); } catch (e) { /* tmp */ }
  if (!code && pending) { console.log('FAIL ' + pending + ' test(s) did not finish'); process.exitCode = 1; }
});
